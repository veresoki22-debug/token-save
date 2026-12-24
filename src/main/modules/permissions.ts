// Модуль прав (ST-305): уровни, дефолты с минимальными разрешениями, решения
// allow/deny по областям (глобально/проект/диалог), применение в конфиг OpenCode,
// журнал решений без секретов.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Storage } from './storage';
import type { Permission } from '../../shared/entities';
import { parseJsonc } from './mcp';

export type PermissionAction = Permission['action'];
export type PermissionDecision = 'allow' | 'deny';

export const PERMISSION_ACTIONS: { id: PermissionAction; label: string }[] = [
  { id: 'read_files', label: 'Чтение файлов' },
  { id: 'write_files', label: 'Изменение файлов' },
  { id: 'run_commands', label: 'Запуск команд' },
  { id: 'network', label: 'Сеть' },
  { id: 'mcp_tool', label: 'Инструменты MCP' }
];

/** Дефолты T305-01: минимальные разрешения — изменение, команды, сеть, MCP запрещены. */
const DEFAULTS: Record<PermissionAction, PermissionDecision> = {
  read_files: 'allow',
  write_files: 'deny',
  run_commands: 'deny',
  network: 'deny',
  mcp_tool: 'deny'
};

/** Маппинг наших действий на секцию permission конфига OpenCode. */
const OPENCODE_MAP: Partial<Record<PermissionAction, string>> = {
  write_files: 'edit',
  run_commands: 'bash',
  network: 'webfetch'
};

const OPENCODE_CONFIG = () =>
  process.env.UAC_OPENCODE_CONFIG ?? join(homedir(), '.config', 'opencode', 'opencode.jsonc');

export interface PermissionView {
  action: PermissionAction;
  label: string;
  /** Эффективное решение с учётом областей и дефолта. */
  effective: PermissionDecision;
  /** Откуда взялось: default | global | project | conversation. */
  source: 'default' | 'global' | 'project' | 'conversation';
}

export class PermissionModule {
  constructor(private readonly storage: Storage) {}

  /** Решения с приоритетом: диалог > проект > глобально > дефолт (последняя запись wins). */
  resolve(conversationId: string | null, projectDir: string | null): PermissionView[] {
    const all = this.storage.listPermissions();
    const latest = new Map<string, PermissionDecision>();
    for (const p of all) {
      latest.set(`${p.scope}:${p.scopeRef ?? ''}:${p.action}`, p.decision as PermissionDecision);
    }
    return PERMISSION_ACTIONS.map(({ id, label }) => {
      const scopes: [PermissionView['source'], string][] = [
        ['conversation', `conversation:${conversationId ?? ''}:${id}`],
        ['project', `project:${projectDir ?? ''}:${id}`],
        ['global', `global::${id}`]
      ];
      for (const [source, key] of scopes) {
        const decision = latest.get(key);
        if (decision) return { action: id, label, effective: decision, source };
      }
      return { action: id, label, effective: DEFAULTS[id], source: 'default' };
    });
  }

  /** Сохранить решение; журнал — сами записи permissions с датой и областью (T305-06). */
  set(
    scope: 'global' | 'project' | 'conversation',
    scopeRef: string | null,
    action: PermissionAction,
    decision: PermissionDecision
  ): void {
    this.storage.setPermission({
      id: randomUUID(),
      scope,
      scopeRef,
      action,
      decision
    });
  }

  /**
   * Применить права к конфигу агента перед запросом.
   * OpenCode: секция permission в opencode.jsonc + external_directory ask (T305-08).
   * Kimi: неинтерактивный CLI не принимает профиль прав — запускается со своими
   * дефолтами (подтверждения в -p режиме не интерактивны); решения журналируются.
   */
  applyForAgent(
    agentId: string,
    conversationId: string | null,
    projectDir: string | null
  ): { ok: boolean; applied: Record<string, string>; message?: string } {
    const resolved = this.resolve(conversationId, projectDir);
    const applied: Record<string, string> = {};
    for (const r of resolved) applied[r.action] = r.effective;
    if (agentId !== 'opencode') {
      return { ok: true, applied };
    }
    try {
      const path = OPENCODE_CONFIG();
      let config: Record<string, unknown> = { $schema: 'https://opencode.ai/config.json' };
      if (existsSync(path)) {
        config = parseJsonc(readFileSync(path, 'utf-8'));
      }
      const permission: Record<string, string> = {};
      for (const r of resolved) {
        const key = OPENCODE_MAP[r.action];
        if (key) permission[key] = r.effective;
      }
      // Выход за пределы рабочей области — запрещаем, если запрещено чтение/изменение (T305-08).
      permission['external_directory'] =
        resolved.find((r) => r.action === 'read_files')?.effective === 'allow' ? 'ask' : 'deny';
      config['permission'] = permission;
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify(config, null, 2), 'utf-8');
      return { ok: true, applied };
    } catch (e) {
      return { ok: false, applied, message: (e as Error).message };
    }
  }
}
