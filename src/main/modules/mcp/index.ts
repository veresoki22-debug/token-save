// Модуль MCP (ST-301/302): конфигурация серверов, проверка подключения (MCP handshake
// по stdio), применение выбранных серверов в конфиги CLI-агентов перед запросом.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Storage } from '../storage';
import type {
  McpApplyResult,
  McpCheckResult,
  McpServerInput,
  McpServerStatus,
  McpServerView,
  McpToolInfo
} from '../../../shared/mcp';
import type { MCPServer } from '../../../shared/entities';
import { decryptSecret, encryptSecret } from './secrets';

// Пути конфигов CLI; в спайках переопределяются через переменные окружения.
const KIMI_MCP_CONFIG = () =>
  process.env.UAC_KIMI_MCP_CONFIG ?? join(homedir(), '.kimi-code', 'mcp.json');
const OPENCODE_CONFIG = () =>
  process.env.UAC_OPENCODE_CONFIG ?? join(homedir(), '.config', 'opencode', 'opencode.jsonc');

const PROBE_TIMEOUT_MS = 25_000;

function parseArgs(json: string): string[] {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

function parseEnvRefs(json: string): Record<string, string> {
  try {
    const v = JSON.parse(json);
    return v && typeof v === 'object' ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** Толерантный разбор JSONC (комментарии и висячие запятые) для конфига OpenCode. */
export function parseJsonc(text: string): Record<string, unknown> {
  let out = '';
  let i = 0;
  let inString = false;
  while (i < text.length) {
    const c = text[i];
    if (inString) {
      out += c;
      if (c === '\\') {
        out += text[i + 1] ?? '';
        i += 2;
        continue;
      }
      if (c === '"') inString = false;
      i++;
      continue;
    }
    if (c === '"') {
      inString = true;
      out += c;
      i++;
      continue;
    }
    if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    out += c;
    i++;
  }
  out = out.replace(/,(\s*[}\]])/g, '$1');
  return JSON.parse(out) as Record<string, unknown>;
}

export class McpModule {
  private readonly statusCache = new Map<
    string,
    { status: McpServerStatus; tools: McpToolInfo[] }
  >();

  constructor(private readonly storage: Storage) {}

  private toView(server: MCPServer): McpServerView {
    const cached = this.statusCache.get(server.id);
    const status: McpServerStatus = !server.enabled
      ? 'disabled'
      : (cached?.status ?? (server.lastError ? 'error' : 'unknown'));
    return {
      id: server.id,
      name: server.name,
      command: server.command,
      args: parseArgs(server.argsJson),
      envKeys: Object.keys(parseEnvRefs(server.envSecretRefsJson)),
      enabled: server.enabled,
      status,
      lastError: server.lastError,
      tools: cached?.tools ?? []
    };
  }

  list(): McpServerView[] {
    return this.storage.listMcpServers().map((s) => this.toView(s));
  }

  upsert(input: McpServerInput): { ok: boolean; id?: string; message?: string } {
    const name = input.name.trim();
    const command = input.command.trim();
    if (!name) return { ok: false, message: 'Укажите имя сервера' };
    if (!command) return { ok: false, message: 'Укажите команду запуска' };
    if (/\s/.test(command) && !/\.exe$/i.test(command) && command.includes(' ')) {
      // Команда с пробелами внутри пути — допустимо (Windows), не валидируем жёстко.
    }
    const id = input.id ?? randomUUID();
    const existing = input.id ? this.storage.getMcpServer(input.id) : null;
    const refs = parseEnvRefs(existing?.envSecretRefsJson ?? '{}');

    // Обновление env: непустое значение — зашифровать и сохранить; пустое — удалить.
    for (const [envName, value] of Object.entries(input.env)) {
      const key = refs[envName] ?? `mcp:${id}:${envName}`;
      if (value === '') {
        this.storage.deleteSecret(key);
        delete refs[envName];
      } else {
        this.storage.setSecret(key, encryptSecret(value));
        refs[envName] = key;
      }
    }

    this.storage.upsertMcpServer({
      id,
      name,
      command,
      argsJson: JSON.stringify(input.args.map(String)),
      envSecretRefsJson: JSON.stringify(refs),
      enabled: existing?.enabled ?? true,
      lastError: null
    });
    this.statusCache.delete(id);
    return { ok: true, id };
  }

  remove(id: string): void {
    const server = this.storage.getMcpServer(id);
    if (server) {
      for (const key of Object.values(parseEnvRefs(server.envSecretRefsJson))) {
        this.storage.deleteSecret(key);
      }
    }
    this.storage.deleteMcpServer(id);
    this.statusCache.delete(id);
  }

  setEnabled(id: string, enabled: boolean): void {
    const server = this.storage.getMcpServer(id);
    if (!server) return;
    this.storage.upsertMcpServer({ ...server, enabled });
  }

  private resolveEnv(server: MCPServer): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [envName, key] of Object.entries(parseEnvRefs(server.envSecretRefsJson))) {
      const encrypted = this.storage.getSecret(key);
      if (encrypted) {
        try {
          env[envName] = decryptSecret(encrypted);
        } catch {
          // Секрет не расшифровался (сменился ключ ОС) — переменную пропускаем.
        }
      }
    }
    return env;
  }

  private sanitize(text: string, server: MCPServer): string {
    let out = text;
    for (const value of Object.values(this.resolveEnv(server))) {
      if (value.length >= 4) {
        out = out.split(value).join('***');
      }
    }
    return out.slice(0, 500);
  }

  private setError(id: string, error: string | null): void {
    const server = this.storage.getMcpServer(id);
    if (server) {
      this.storage.upsertMcpServer({ ...server, lastError: error });
    }
  }

  /** Проверка подключения: запуск процесса и MCP-рукопожатие (initialize + tools/list). */
  async check(id: string): Promise<McpCheckResult> {
    const server = this.storage.getMcpServer(id);
    if (!server) return { ok: false, status: 'error', tools: [], message: 'Сервер не найден' };
    try {
      const tools = await this.probe(server);
      this.statusCache.set(id, { status: 'connected', tools });
      this.setError(id, null);
      return { ok: true, status: 'connected', tools };
    } catch (e) {
      const message = this.sanitize((e as Error).message, server);
      this.statusCache.set(id, { status: 'error', tools: [] });
      this.setError(id, message);
      return { ok: false, status: 'error', tools: [], message };
    }
  }

  private probe(server: MCPServer): Promise<McpToolInfo[]> {
    return new Promise((resolve, reject) => {
      const args = parseArgs(server.argsJson);
      let child;
      try {
        child = spawn(server.command, args, {
          env: { ...process.env, ...this.resolveEnv(server) },
          stdio: ['pipe', 'pipe', 'pipe'],
          shell: process.platform === 'win32'
        });
      } catch (e) {
        reject(e);
        return;
      }

      let stderr = '';
      let buffer = '';
      let settled = false;
      const timer = setTimeout(() => {
        fail(new Error(`тайм-аут ${PROBE_TIMEOUT_MS / 1000} с (возможно, идёт установка пакета)`));
      }, PROBE_TIMEOUT_MS);

      const fail = (e: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        child.kill();
        reject(e);
      };
      const done = (tools: McpToolInfo[]) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        child.kill();
        resolve(tools);
      };

      const sendRpc = (msg: Record<string, unknown>) => {
        child.stdin.write(JSON.stringify(msg) + '\n');
      };

      child.stderr.on('data', (c) => (stderr += c.toString()));
      child.on('error', () => fail(new Error(`команда не запускается: ${server.command}`)));
      child.on('exit', (code) => {
        if (!settled) {
          fail(new Error(`процесс завершился с кодом ${code}: ${stderr.slice(-300)}`));
        }
      });

      child.stdout.on('data', (chunk) => {
        buffer += chunk.toString();
        let idx: number;
        while ((idx = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (!line) continue;
          let msg: { id?: number; result?: { tools?: { name: string; description?: string }[] } };
          try {
            msg = JSON.parse(line);
          } catch {
            continue; // не-JSON строки (логи сервера) пропускаем
          }
          if (msg.id === 1) {
            sendRpc({ jsonrpc: '2.0', method: 'notifications/initialized' });
            sendRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
          } else if (msg.id === 2) {
            const tools = (msg.result?.tools ?? []).map((t) => ({
              name: t.name,
              description: t.description ?? null
            }));
            done(tools);
          }
        }
      });

      sendRpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'universal-agent-client', version: '0.1.0' }
        }
      });
    });
  }

  /**
   * Записать выбранные серверы в конфиг CLI-агента перед запросом (ST-302, T302-06).
   * serverIds=null — все включённые серверы. Чужие записи в конфигах сохраняются.
   */
  applyForAgent(agentId: string, serverIds: string[] | null): McpApplyResult {
    const all = this.storage.listMcpServers().filter((s) => s.enabled);
    const selected =
      serverIds && serverIds.length > 0 ? all.filter((s) => serverIds.includes(s.id)) : all;
    const applied = selected.map((s) => s.name);
    try {
      if (agentId === 'kimi') {
        this.applyToKimi(selected);
      } else if (agentId === 'opencode') {
        this.applyToOpencode(selected);
      }
      // mock и неизвестные агенты: конфиг не нужен, считается успехом.
      return { ok: true, applied };
    } catch (e) {
      return { ok: false, applied: [], message: (e as Error).message };
    }
  }

  /** Снимок применённых нами имён — чтобы удалять из конфига отключённые серверы. */
  private appliedNames(agentId: string): string[] {
    const raw = this.storage.getSetting(`mcp.applied.${agentId}`)?.valueJson;
    try {
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  }

  private applyToKimi(selected: MCPServer[]): void {
    const path = KIMI_MCP_CONFIG();
    let config: { mcpServers?: Record<string, unknown> } = {};
    if (existsSync(path)) {
      config = JSON.parse(readFileSync(path, 'utf-8'));
    }
    const servers = { ...(config.mcpServers ?? {}) };
    for (const name of this.appliedNames('kimi')) {
      delete servers[name];
    }
    for (const s of selected) {
      servers[s.name] = {
        command: s.command,
        args: parseArgs(s.argsJson),
        env: this.resolveEnv(s)
      };
    }
    config.mcpServers = servers;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(config, null, 2), 'utf-8');
    this.storage.setSetting('mcp.applied.kimi', JSON.stringify(selected.map((s) => s.name)));
  }

  private applyToOpencode(selected: MCPServer[]): void {
    const path = OPENCODE_CONFIG();
    let config: Record<string, unknown> = { $schema: 'https://opencode.ai/config.json' };
    if (existsSync(path)) {
      config = parseJsonc(readFileSync(path, 'utf-8'));
    }
    const mcp = { ...((config.mcp as Record<string, unknown> | undefined) ?? {}) };
    for (const name of this.appliedNames('opencode')) {
      delete mcp[name];
    }
    for (const s of selected) {
      mcp[s.name] = {
        type: 'local',
        enabled: true,
        command: [s.command, ...parseArgs(s.argsJson)],
        environment: this.resolveEnv(s)
      };
    }
    config.mcp = mcp;
    mkdirSync(dirname(path), { recursive: true });
    // JSON — валидный JSONC, формат файла не нарушается.
    writeFileSync(path, JSON.stringify(config, null, 2), 'utf-8');
    this.storage.setSetting('mcp.applied.opencode', JSON.stringify(selected.map((s) => s.name)));
  }
}
