// Сущности модели данных ST-002. Общие для main и renderer.

export type AgentId = string;
export type ConnectionId = string;
export type ModelId = string;
export type ConversationId = string;
export type MessageId = string;
export type MessageVersionId = string;

/** Подключение к агенту: тип агента + настройки. Секреты здесь не хранятся — только ссылка на защищённое хранилище. */
export interface Connection {
  id: ConnectionId;
  agentId: AgentId;
  name: string;
  /** Ключ в системном защищённом хранилище (keytar/safeStorage), сам секрет в БД не пишется. */
  secretRef: string | null;
  baseUrl: string | null;
  defaultModelId: string | null;
  workingDirectory: string | null;
  requestParamsJson: string | null;
  timeoutMs: number | null;
  createdAt: string;
  updatedAt: string;
}

/** Зарегистрированный агент (адаптер): kimi, opencode, … */
export interface Agent {
  id: AgentId;
  name: string;
  adapterType: string;
  /** Матрица возможностей адаптера (JSON): streaming, mcp, files, commands, … */
  capabilitiesJson: string;
  createdAt: string;
}

export interface Model {
  id: ModelId;
  connectionId: ConnectionId;
  /** Фактический идентификатор модели у провайдера. */
  externalId: string;
  displayName: string | null;
  /** manual | provider | user_list */
  source: 'manual' | 'provider' | 'user_list';
  /** Подтверждённые характеристики (JSON); неизвестное не выдумываем. */
  capabilitiesJson: string | null;
  contextWindow: number | null;
  isAvailable: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Conversation {
  id: ConversationId;
  title: string;
  connectionId: ConnectionId | null;
  agentId: AgentId | null;
  modelId: ModelId | null;
  workingDirectory: string | null;
  /** Выбранные MCP-серверы для диалога (JSON-массив id). */
  mcpServerIdsJson: string;
  /** Настройки прав диалога (JSON). */
  permissionsJson: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export type MessageRole = 'user' | 'assistant' | 'system' | 'tool';

export type ExecutionStatus =
  | 'pending'
  | 'translating_request'
  | 'connecting'
  | 'awaiting_response'
  | 'receiving_response'
  | 'tool_running'
  | 'translating_response'
  | 'completed'
  | 'cancelled'
  | 'error';

export interface Message {
  id: MessageId;
  conversationId: ConversationId;
  role: MessageRole;
  agentId: AgentId | null;
  modelExternalId: string | null;
  requestId: string | null;
  sessionId: string | null;
  status: ExecutionStatus;
  errorJson: string | null;
  tokensInput: number | null;
  tokensOutput: number | null;
  costMicros: number | null;
  /** Пути вложений пользователя (JSON-массив строк, T205-06). */
  attachmentsJson: string;
  /** Сообщение продиктовано голосом; аудио не сохраняется (T403-06). */
  viaVoice: boolean;
  createdAt: string;
  updatedAt: string;
}

export type VersionKind =
  | 'original' // исходный текст пользователя / оригинальный ответ агента
  | 'english' // английская версия, фактически отправленная агенту
  | 'translation'; // перевод на язык интерфейса

export type TranslationStatus = 'none' | 'pending' | 'done' | 'failed' | 'edited_manually';

/** Языковая версия сообщения. Оригиналы никогда не перезаписываются. */
export interface MessageVersion {
  id: MessageVersionId;
  messageId: MessageId;
  kind: VersionKind;
  text: string;
  language: string | null;
  translationStatus: TranslationStatus;
  translationProvider: string | null;
  createdAt: string;
}

export interface MCPServer {
  id: string;
  name: string;
  command: string;
  argsJson: string;
  envSecretRefsJson: string;
  enabled: boolean;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Permission {
  id: string;
  scope: 'global' | 'project' | 'conversation';
  scopeRef: string | null;
  action: 'read_files' | 'write_files' | 'run_commands' | 'network' | 'mcp_tool';
  decision: 'allow' | 'deny' | 'ask';
  createdAt: string;
}

export interface SettingEntry {
  key: string;
  valueJson: string;
  updatedAt: string;
}

export interface UsageSnapshot {
  id: string;
  connectionId: ConnectionId;
  conversationId: ConversationId | null;
  /** provider_exact | local_estimate | unavailable */
  source: 'provider_exact' | 'local_estimate' | 'unavailable';
  tokensUsed: number | null;
  tokensRemaining: number | null;
  requestsLimit: number | null;
  requestsRemaining: number | null;
  resetsAt: string | null;
  capturedAt: string;
}
