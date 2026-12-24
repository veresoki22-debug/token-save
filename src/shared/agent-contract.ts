// Универсальный контракт агентов (ST-101). Общий для main и renderer.
// UI и перевод зависят только от этого контракта, не от Kimi/OpenCode.

export const AGENT_CONTRACT_VERSION = 1;

// --- Метаданные и возможности (T101-01, T101-04) ---

export interface AgentMetadata {
  /** Стабильный идентификатор адаптера: 'kimi', 'opencode', 'mock'. */
  id: string;
  name: string;
  version: string;
  contractVersion: number;
}

/** Матрица возможностей адаптера. Неподдерживаемое — false, UI отключает с пояснением. */
export interface AgentCapabilities {
  streaming: boolean;
  mcp: boolean;
  fileAccess: boolean;
  commandExecution: boolean;
  projectEdit: boolean;
  modelSelection: boolean;
  slashCommands: boolean;
  cancellation: boolean;
  sessionResume: boolean;
  usageInfo: boolean;
  workingDirectory: boolean;
}

// --- Модели ---

export interface AgentModelInfo {
  /** Идентификатор для передачи агенту (например, 'kimi-code/k3-256k'). */
  id: string;
  displayName: string | null;
  contextWindow: number | null;
  capabilities: string[];
  /** provider | user_list | manual */
  source: 'provider' | 'user_list' | 'manual';
}

// --- Сессии и запросы (T101-08) ---

export interface AgentSessionConfig {
  conversationId: string;
  modelId: string;
  workingDirectory?: string;
  /** Системная инструкция (например, «отвечай на английском») — отдельно от текста пользователя. */
  systemInstruction?: string;
}

export interface SendMessageParams {
  requestId: string;
  conversationId: string;
  sessionId: string;
  messageId: string;
  /** Фактический английский текст для агента. */
  text: string;
}

// --- События (T101-02). Все события несут полный набор идентификаторов (T101-08). ---

export interface AgentEventBase {
  requestId: string;
  conversationId: string;
  sessionId: string;
  messageId: string;
}

export interface StartedEvent extends AgentEventBase {
  type: 'started';
}

export interface DeltaEvent extends AgentEventBase {
  type: 'delta';
  text: string;
}

export interface ToolStartedEvent extends AgentEventBase {
  type: 'tool_started';
  toolName: string;
  toolCallId: string;
  inputJson: string | null;
}

export interface ToolFinishedEvent extends AgentEventBase {
  type: 'tool_finished';
  toolName: string;
  toolCallId: string;
  outputJson: string | null;
  isError: boolean;
  /** Реальная длительность от агента, мс (OpenCode отдаёт; Kimi — нет, тогда UI меряет сам). */
  durationMs?: number;
}

export interface UsageEvent extends AgentEventBase {
  type: 'usage';
  tokensInput: number | null;
  tokensOutput: number | null;
  costMicros: number | null;
  /** true — цифры не от агента, а наша оценка по символам (для агентов без usageInfo). */
  estimated?: boolean;
}

export interface CompletedEvent extends AgentEventBase {
  type: 'completed';
  finishReason: 'stop' | 'length' | 'tool_calls' | 'unknown';
}

export interface CancelledEvent extends AgentEventBase {
  type: 'cancelled';
}

export interface ErrorEvent extends AgentEventBase {
  type: 'error';
  error: AgentError;
}

export type AgentEvent =
  | StartedEvent
  | DeltaEvent
  | ToolStartedEvent
  | ToolFinishedEvent
  | UsageEvent
  | CompletedEvent
  | CancelledEvent
  | ErrorEvent;

// --- Нормализованные ошибки (T101-03) ---

export type AgentErrorCode =
  | 'auth' // неверные/просроченные учётные данные
  | 'network' // сеть/недоступность сервиса
  | 'model_unavailable' // модель не найдена/недоступна
  | 'rate_limit'
  | 'timeout'
  | 'cancelled'
  | 'adapter_crashed' // процесс агента упал/завершился нештатно
  | 'not_supported' // возможность отсутствует в матрице адаптера
  | 'unknown';

export interface AgentError {
  code: AgentErrorCode;
  /** Понятное пользователю сообщение без секретов. */
  message: string;
  retryable: boolean;
  /** Диагностика без секретов (exit code, фрагмент stderr). */
  details?: string;
}

// --- Информация об использовании ---

export interface AgentUsageInfo {
  /** provider_exact | local_estimate | unavailable — выдумывать запрещено. */
  source: 'provider_exact' | 'local_estimate' | 'unavailable';
  tokensUsed: number | null;
  tokensRemaining: number | null;
  requestsLimit: number | null;
  requestsRemaining: number | null;
  resetsAt: string | null;
}

export interface ConnectionCheckResult {
  ok: boolean;
  message?: string;
}

// --- Интерфейс адаптера (T101-01) ---

export interface AgentAdapter {
  metadata(): AgentMetadata;
  capabilities(): AgentCapabilities;
  checkConnection(): Promise<ConnectionCheckResult>;
  listModels(): Promise<AgentModelInfo[]>;
  startSession(config: AgentSessionConfig): Promise<{ sessionId: string }>;
  endSession(sessionId: string): Promise<void>;
  /** Потоковая отправка: события приходят через AsyncIterable, завершается completed/cancelled/error. */
  sendMessage(params: SendMessageParams): AsyncIterable<AgentEvent>;
  cancel(requestId: string): Promise<void>;
  /** null, если usageInfo=false в матрице. */
  getUsageInfo?(): Promise<AgentUsageInfo | null>;
}

// --- Согласование версий (T101-07) ---

export function checkContractCompatibility(adapter: AgentAdapter): {
  ok: boolean;
  message?: string;
} {
  const { contractVersion, name } = adapter.metadata();
  if (contractVersion !== AGENT_CONTRACT_VERSION) {
    return {
      ok: false,
      message: `Адаптер «${name}» собран для контракта v${contractVersion}, приложение поддерживает v${AGENT_CONTRACT_VERSION}. Обновите приложение или адаптер.`
    };
  }
  return { ok: true };
}

/** Базовый набор «всё не поддерживается» — адаптеры явно включают подтверждённое. */
export function noCapabilities(): AgentCapabilities {
  return {
    streaming: false,
    mcp: false,
    fileAccess: false,
    commandExecution: false,
    projectEdit: false,
    modelSelection: false,
    slashCommands: false,
    cancellation: false,
    sessionResume: false,
    usageInfo: false,
    workingDirectory: false
  };
}
