// Общие типы MCP-модуля (ST-301/302), используются main/preload/renderer.

export interface McpToolInfo {
  name: string;
  description: string | null;
}

export type McpServerStatus = 'unknown' | 'connected' | 'error' | 'disabled';

/** Представление сервера для UI: секретов нет, только имена env-переменных. */
export interface McpServerView {
  id: string;
  name: string;
  command: string;
  args: string[];
  /** Имена env-переменных (значения наружу не выдаются). */
  envKeys: string[];
  enabled: boolean;
  status: McpServerStatus;
  lastError: string | null;
  tools: McpToolInfo[];
}

export interface McpServerInput {
  id?: string;
  name: string;
  command: string;
  args: string[];
  /** Новые/обновлённые значения env. Пустая строка — удалить переменную. */
  env: Record<string, string>;
}

export interface McpCheckResult {
  ok: boolean;
  status: McpServerStatus;
  tools: McpToolInfo[];
  message?: string;
}

/** Результат применения конфигурации к CLI-агенту перед запросом. */
export interface McpApplyResult {
  ok: boolean;
  applied: string[];
  message?: string;
}
