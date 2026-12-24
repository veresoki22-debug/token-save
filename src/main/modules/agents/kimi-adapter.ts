// Адаптер Kimi CLI (ST-102): запуск kimi.exe через spawn, события из --output-format stream-json.
// Возможности подтверждены spike ST-006 (docs/integrations-matrix.md).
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
  type ConnectionCheckResult,
  type SendMessageParams
} from '../../../shared/agent-contract';

interface KimiAdapterOptions {
  /** Путь к kimi.exe; по умолчанию — из окружения пользователя. */
  executablePath?: string;
  /** Тайм-аут одного запроса, мс. По умолчанию 10 минут. */
  timeoutMs?: number;
}

interface SessionState {
  config: AgentSessionConfig;
  /** Внешний session id CLI (появляется после первого ответа). */
  externalSessionId: string | null;
}

const KIMI_DEFAULT_PATH = `${process.env.USERPROFILE}/.kimi-code/bin/kimi.exe`;
// Вывод инструментов режем: через IPC не гоняем мегабайты логов
const MAX_TOOL_OUTPUT = 4000;

export class KimiAdapter implements AgentAdapter {
  private readonly exe: string;
  private readonly timeoutMs: number;
  private readonly sessions = new Map<string, SessionState>();
  private readonly running = new Map<string, ChildProcess>();
  private readonly cancelRequested = new Set<string>();

  constructor(options: KimiAdapterOptions = {}) {
    this.exe = options.executablePath ?? KIMI_DEFAULT_PATH;
    this.timeoutMs = options.timeoutMs ?? 600_000;
  }

  metadata(): AgentMetadata {
    return { id: 'kimi', name: 'Kimi', version: '2.10.2', contractVersion: AGENT_CONTRACT_VERSION };
  }

  capabilities(): AgentCapabilities {
    // Только подтверждённое spike'ами. MCP/файлы/команды адаптером не управляются.
    return {
      ...noCapabilities(),
      streaming: true,
      modelSelection: true,
      cancellation: true,
      sessionResume: true,
      workingDirectory: true
    };
  }

  async checkConnection(): Promise<ConnectionCheckResult> {
    try {
      const { code, stderr } = await this.runOnce([this.exe, '--version'], 15_000);
      if (code === 0) {
        return { ok: true };
      }
      return {
        ok: false,
        message: `kimi --version завершился с кодом ${code}: ${stderr.slice(0, 200)}`
      };
    } catch (e) {
      return {
        ok: false,
        message: `kimi CLI не найден или не запускается: ${(e as Error).message}`
      };
    }
  }

  async listModels(): Promise<AgentModelInfo[]> {
    const { code, stdout, stderr } = await this.runOnce(
      [this.exe, 'provider', 'list', '--json'],
      30_000
    );
    if (code !== 0) {
      throw this.normalizeError(`listModels exit ${code}: ${stderr.slice(0, 300)}`);
    }
    const parsed = JSON.parse(stdout) as {
      models?: Record<
        string,
        { displayName?: string; maxContextSize?: number; capabilities?: string[] }
      >;
    };
    return Object.entries(parsed.models ?? {}).map(([id, m]) => ({
      id,
      displayName: m.displayName ?? null,
      contextWindow: m.maxContextSize ?? null,
      capabilities: m.capabilities ?? [],
      source: 'provider' as const
    }));
  }

  async startSession(config: AgentSessionConfig): Promise<{ sessionId: string }> {
    const sessionId = `kimi-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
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
    const args = ['-p', params.text, '--output-format', 'stream-json'];
    if (modelId) {
      args.push('-m', modelId);
    }
    if (state?.externalSessionId) {
      args.push('-r', state.externalSessionId);
    }

    const child = spawn(this.exe, args, {
      env: process.env,
      cwd: state?.config.workingDirectory,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    this.running.set(params.requestId, child);

    let stderr = '';
    child.stderr.on('data', (c) => (stderr += c.toString()));

    const timeout = setTimeout(() => {
      child.kill('SIGTERM');
    }, this.timeoutMs);

    // Потоковая очередь: события отдаются наружу сразу по приходу, а не после exit.
    const queue: AgentEvent[] = [];
    const toolNames = new Map<string, string>();
    let wake: (() => void) | null = null;
    let exited = false;
    let exitCode: number | null = null;
    let killedByCancel = false;

    const push = (event: AgentEvent) => {
      queue.push(event);
      wake?.();
    };

    try {
      let buffer = '';
      child.stdout.on('data', (chunk) => {
        buffer += chunk.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          for (const event of this.parseLine(line.trim(), base, state, toolNames)) {
            push(event);
          }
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

      // остаток буфера после закрытия потока
      if (buffer.trim()) {
        for (const event of this.parseLine(buffer.trim(), base, state, toolNames)) {
          yield event;
        }
      }

      if (killedByCancel || this.running.get(params.requestId) === undefined) {
        yield { ...base, type: 'cancelled' };
      } else if (exitCode === 0) {
        yield { ...base, type: 'completed', finishReason: 'stop' };
      } else {
        yield {
          ...base,
          type: 'error',
          error: this.normalizeError(`kimi exit ${exitCode}: ${stderr.slice(0, 500)}`)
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
      this.running.delete(requestId); // помечаем как отменённый до kill
      child.kill('SIGTERM');
    } else {
      // запрос ещё не запущен (гонка) — запоминаем отмену
      this.cancelRequested.add(requestId);
    }
  }

  private parseLine(
    line: string,
    base: Omit<AgentEvent & { type: 'delta' }, 'type' | 'text'>,
    state: SessionState | undefined,
    toolNames: Map<string, string>
  ): AgentEvent[] {
    if (!line.startsWith('{')) {
      return [];
    }
    try {
      const obj = JSON.parse(line) as {
        role?: string;
        type?: string;
        content?: string;
        session_id?: string;
        tool_call_id?: string;
        tool_calls?: {
          id: string;
          function?: { name?: string; arguments?: string };
        }[];
      };
      if (obj.role === 'meta' && obj.type === 'session.resume_hint' && obj.session_id && state) {
        state.externalSessionId = obj.session_id;
        return [];
      }
      if (obj.role === 'assistant' && obj.tool_calls?.length) {
        // Старт вызовов инструментов (Bash/Read/Write/Edit/…)
        return obj.tool_calls.map((call) => {
          const name = call.function?.name ?? 'tool';
          toolNames.set(call.id, name);
          return {
            ...base,
            type: 'tool_started' as const,
            toolName: name,
            toolCallId: call.id,
            inputJson: call.function?.arguments ?? null
          };
        });
      }
      if (obj.role === 'tool' && obj.tool_call_id) {
        return [
          {
            ...base,
            type: 'tool_finished',
            toolName: toolNames.get(obj.tool_call_id) ?? 'tool',
            toolCallId: obj.tool_call_id,
            outputJson: (obj.content ?? '').slice(0, MAX_TOOL_OUTPUT),
            isError: /^(error|failed|traceback)/i.test((obj.content ?? '').trim())
          }
        ];
      }
      if (obj.role === 'assistant' && obj.content) {
        return [{ ...base, type: 'delta', text: obj.content }];
      }
      return [];
    } catch {
      return [];
    }
  }

  private normalizeError(raw: string): AgentError {
    const lower = raw.toLowerCase();
    let code: AgentErrorCode = 'unknown';
    let message = 'Ошибка Kimi';
    let retryable = false;

    if (/401|unauthorized|invalid api key|authentication/.test(lower)) {
      code = 'auth';
      message = 'Ошибка авторизации Kimi: проверьте вход в аккаунт (kimi CLI)';
    } else if (/429|rate limit|quota/.test(lower)) {
      code = 'rate_limit';
      message = 'Превышен лимит запросов Kimi';
      retryable = true;
    } else if (/model.*not found|unknown model|invalid model/.test(lower)) {
      code = 'model_unavailable';
      message = 'Выбранная модель Kimi недоступна';
    } else if (/econnrefused|enotfound|etimedout|network|fetch failed/.test(lower)) {
      code = 'network';
      message = 'Сетевая ошибка при обращении к Kimi';
      retryable = true;
    } else if (/timed? ?out/.test(lower)) {
      code = 'timeout';
      message = 'Тайм-аут запроса к Kimi';
      retryable = true;
    }

    return { code, message, retryable, details: raw.slice(0, 500) };
  }

  private runOnce(
    args: string[],
    timeoutMs: number
  ): Promise<{ code: number | null; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const child = spawn(args[0], args.slice(1), {
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        child.kill('SIGTERM');
        reject(new Error(`команда ${args[0]} не завершилась за ${timeoutMs} мс`));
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
