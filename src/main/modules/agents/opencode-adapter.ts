// Адаптер OpenCode CLI (ST-103): opencode run -m <model> --format json, события NDJSON.
// Особенности из ST-006: модель передавать всегда (дефолта нет), stdin — ignore,
// на Windows запуск через shell (opencode.cmd).
import { spawn, type ChildProcess } from 'node:child_process';
import {
  AGENT_CONTRACT_VERSION,
  noCapabilities,
  type AgentAdapter,
  type AgentCapabilities,
  type AgentError,
  type AgentErrorCode,
  type AgentEvent,
  type AgentMetadata,
  type AgentModelInfo,
  type AgentSessionConfig,
  type AgentUsageInfo,
  type ConnectionCheckResult,
  type SendMessageParams
} from '../../../shared/agent-contract';

interface OpenCodeAdapterOptions {
  /** Команда запуска; по умолчанию 'opencode' из PATH. */
  command?: string;
  timeoutMs?: number;
}

interface SessionState {
  config: AgentSessionConfig;
  externalSessionId: string | null;
}

// Вывод инструментов режем: через IPC не гоняем мегабайты логов
const MAX_TOOL_OUTPUT = 4000;

export class OpenCodeAdapter implements AgentAdapter {
  private readonly command: string;
  private readonly timeoutMs: number;
  private readonly sessions = new Map<string, SessionState>();
  private readonly running = new Map<string, ChildProcess>();
  private readonly cancelRequested = new Set<string>();

  constructor(options: OpenCodeAdapterOptions = {}) {
    this.command = options.command ?? 'opencode';
    this.timeoutMs = options.timeoutMs ?? 600_000;
  }

  metadata(): AgentMetadata {
    return {
      id: 'opencode',
      name: 'OpenCode',
      version: '1.19.3',
      contractVersion: AGENT_CONTRACT_VERSION
    };
  }

  capabilities(): AgentCapabilities {
    // usageInfo=true: событие step_finish отдаёт токены и стоимость (подтверждено ST-006).
    return {
      ...noCapabilities(),
      streaming: true,
      modelSelection: true,
      cancellation: true,
      sessionResume: true,
      usageInfo: true,
      workingDirectory: true
    };
  }

  async checkConnection(): Promise<ConnectionCheckResult> {
    try {
      const { code, stderr } = await this.runOnce(['--version'], 15_000);
      return code === 0
        ? { ok: true }
        : {
            ok: false,
            message: `opencode --version завершился с кодом ${code}: ${stderr.slice(0, 200)}`
          };
    } catch (e) {
      return { ok: false, message: `opencode CLI не найден: ${(e as Error).message}` };
    }
  }

  async listModels(): Promise<AgentModelInfo[]> {
    const { code, stdout, stderr } = await this.runOnce(['models'], 30_000);
    if (code !== 0) {
      throw this.normalizeError(`listModels exit ${code}: ${stderr.slice(0, 300)}`);
    }
    return stdout
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.includes('/') && !line.startsWith(' '))
      .map((id) => ({
        id,
        displayName: null,
        contextWindow: null, // CLI не отдаёт — не выдумываем
        capabilities: [],
        source: 'provider' as const
      }));
  }

  async startSession(config: AgentSessionConfig): Promise<{ sessionId: string }> {
    const sessionId = `opencode-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    this.sessions.set(sessionId, { config, externalSessionId: null });
    return { sessionId };
  }

  async endSession(sessionId: string): Promise<void> {
    this.sessions.delete(sessionId);
  }

  async *sendMessage(params: SendMessageParams): AsyncIterable<AgentEvent> {
    const base = {
      requestId: params.requestId,
      conversationId: params.conversationId,
      sessionId: params.sessionId,
      messageId: params.messageId
    };
    yield { ...base, type: 'started' };

    if (this.cancelRequested.delete(params.requestId)) {
      yield { ...base, type: 'cancelled' };
      return;
    }

    const state = this.sessions.get(params.sessionId);
    const modelId = state?.config.modelId;
    if (!modelId) {
      // у OpenCode нет дефолтной модели — без -m процесс зависает (ST-006)
      yield {
        ...base,
        type: 'error',
        error: {
          code: 'model_unavailable',
          message: 'Для OpenCode нужно явно выбрать модель',
          retryable: false
        }
      };
      return;
    }

    const args = ['run', '-m', modelId, '--format', 'json'];
    // Без --dir OpenCode прикрепляется к «последнему проекту» из своего глобального
    // состояния, а не к cwd процесса (подтверждено спайком) — папку задаём явно.
    if (state?.config.workingDirectory) {
      args.push('--dir', state.config.workingDirectory);
    }
    if (state?.externalSessionId) {
      args.push('-s', state.externalSessionId);
    }

    const child = spawn(this.command, args, {
      env: process.env,
      cwd: state?.config.workingDirectory,
      stdio: ['pipe', 'pipe', 'pipe'], // stdin — промпт (ниже)
      shell: true // opencode.cmd на Windows
    });
    // Промпт идёт через stdin: через shell:true (cmd.exe) многострочный текст
    // в аргументе обрывается на первом \n (найдено при прогоне P1).
    child.stdin.write(params.text);
    child.stdin.end();
    this.running.set(params.requestId, child);

    let stderr = '';
    child.stderr.on('data', (c) => (stderr += c.toString()));

    const timeout = setTimeout(() => child.kill('SIGTERM'), this.timeoutMs);

    // Потоковая очередь: события отдаются наружу сразу по приходу (как в Kimi-адаптере).
    const queue: AgentEvent[] = [];
    let wake: (() => void) | null = null;
    let exited = false;
    let exitCode: number | null = null;
    let killedByCancel = false;

    const push = (events: AgentEvent[]) => {
      if (events.length > 0) {
        queue.push(...events);
        wake?.();
      }
    };

    try {
      let buffer = '';

      child.stdout.on('data', (chunk) => {
        buffer += chunk.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          push(this.parseLine(line.trim(), base, state));
        }
      });

      child.on('exit', (code, signal) => {
        exitCode = code;
        killedByCancel = signal === 'SIGTERM';
        exited = true;
        wake?.();
      });

      while (true) {
        while (queue.length > 0) {
          yield queue.shift()!;
        }
        if (exited) break;
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        wake = null;
      }
      clearTimeout(timeout);

      if (buffer.trim()) {
        for (const event of this.parseLine(buffer.trim(), base, state)) {
          yield event;
        }
      }

      if (killedByCancel) {
        yield { ...base, type: 'cancelled' };
      } else if (exitCode === 0) {
        yield { ...base, type: 'completed', finishReason: 'stop' };
      } else {
        yield {
          ...base,
          type: 'error',
          error: this.normalizeError(`opencode exit ${exitCode}: ${stderr.slice(0, 500)}`)
        };
      }
    } finally {
      clearTimeout(timeout);
      this.running.delete(params.requestId);
    }
  }

  async cancel(requestId: string): Promise<void> {
    const child = this.running.get(requestId);
    if (child) {
      child.kill('SIGTERM');
    } else {
      this.cancelRequested.add(requestId);
    }
  }

  async getUsageInfo(): Promise<AgentUsageInfo | null> {
    // Точных лимитов аккаунта CLI не отдаёт — доступен только расход в событиях запроса.
    return {
      source: 'unavailable',
      tokensUsed: null,
      tokensRemaining: null,
      requestsLimit: null,
      requestsRemaining: null,
      resetsAt: null
    };
  }

  private parseLine(
    line: string,
    base: Omit<AgentEvent & { type: 'delta' }, 'type' | 'text'>,
    state: SessionState | undefined
  ): AgentEvent[] {
    if (!line.startsWith('{')) {
      return [];
    }
    try {
      const obj = JSON.parse(line) as {
        type?: string;
        sessionID?: string;
        part?: {
          type?: string;
          text?: string;
          tokens?: { input?: number; output?: number };
          cost?: number;
          tool?: string;
          callID?: string;
          state?: {
            status?: string;
            input?: unknown;
            output?: string;
            time?: { start?: number; end?: number };
          };
        };
      };
      if (obj.sessionID && state && !state.externalSessionId) {
        state.externalSessionId = obj.sessionID;
      }
      if (obj.type === 'tool_use' && obj.part?.tool) {
        // OpenCode шлёт tool_use одним событием с уже заполненным state (подтверждено спайком)
        const toolName = obj.part.tool;
        const toolCallId = obj.part.callID ?? `oc-${Date.now()}`;
        const stateInfo = obj.part.state;
        const events: AgentEvent[] = [
          {
            ...base,
            type: 'tool_started',
            toolName,
            toolCallId,
            inputJson: stateInfo?.input !== undefined ? JSON.stringify(stateInfo.input) : null
          }
        ];
        if (stateInfo?.status === 'completed' || stateInfo?.status === 'error') {
          const { start, end } = stateInfo.time ?? {};
          events.push({
            ...base,
            type: 'tool_finished',
            toolName,
            toolCallId,
            outputJson: (stateInfo.output ?? '').slice(0, MAX_TOOL_OUTPUT),
            isError: stateInfo.status === 'error',
            durationMs:
              typeof start === 'number' && typeof end === 'number' && end >= start
                ? end - start
                : undefined
          });
        }
        return events;
      }
      if (obj.type === 'text' && obj.part?.text) {
        return [{ ...base, type: 'delta', text: obj.part.text }];
      }
      if (obj.type === 'step_finish') {
        return [
          {
            ...base,
            type: 'usage',
            tokensInput: obj.part?.tokens?.input ?? null,
            tokensOutput: obj.part?.tokens?.output ?? null,
            costMicros:
              typeof obj.part?.cost === 'number' ? Math.round(obj.part.cost * 1_000_000) : null
          }
        ];
      }
      return [];
    } catch {
      return [];
    }
  }

  private normalizeError(raw: string): AgentError {
    const lower = raw.toLowerCase();
    let code: AgentErrorCode = 'unknown';
    let message = 'Ошибка OpenCode';
    let retryable = false;

    if (/401|unauthorized|invalid api key|authentication/.test(lower)) {
      code = 'auth';
      message = 'Ошибка авторизации OpenCode: проверьте учётные данные провайдера';
    } else if (/429|rate limit|quota/.test(lower)) {
      code = 'rate_limit';
      message = 'Превышен лимит запросов провайдера OpenCode';
      retryable = true;
    } else if (/model.*not found|unknown model|invalid model|no model/.test(lower)) {
      code = 'model_unavailable';
      message = 'Выбранная модель OpenCode недоступна';
    } else if (/econnrefused|enotfound|etimedout|network|fetch failed/.test(lower)) {
      code = 'network';
      message = 'Сетевая ошибка при обращении к провайдеру OpenCode';
      retryable = true;
    }

    return { code, message, retryable, details: raw.slice(0, 500) };
  }

  private runOnce(
    args: string[],
    timeoutMs: number
  ): Promise<{ code: number | null; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.command, args, {
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: true
      });
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        child.kill('SIGTERM');
        reject(new Error(`opencode ${args.join(' ')} не завершился за ${timeoutMs} мс`));
      }, timeoutMs);
      child.stdout.on('data', (c) => (stdout += c.toString()));
      child.stderr.on('data', (c) => (stderr += c.toString()));
      child.on('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        resolve({ code, stdout, stderr });
      });
    });
  }
}
