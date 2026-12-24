import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type {
  AgentCapabilities,
  AgentEvent,
  AgentMetadata,
  AgentModelInfo,
  ConnectionCheckResult
} from '../shared/agent-contract';
import type { Conversation, ExecutionStatus, Message, MessageVersion } from '../shared/entities';
import type { McpCheckResult, McpServerInput, McpServerView } from '../shared/mcp';

export interface SendRequestInput {
  agentId: string;
  modelId: string;
  conversationId: string;
  text: string;
  /** Явно выбранная рабочая папка проекта — агент работает в ней. */
  workingDirectory: string;
  /** Вручную отредактированная английская версия (отправляется вместо автоперевода). */
  englishOverride?: string;
  /** Абсолютные пути вложений (T205). */
  attachments?: string[];
  /** Текст продиктован голосом (T403-06). */
  viaVoice?: boolean;
}

export interface PickedFile {
  path: string;
  name: string;
  size: number;
}

export interface TranslationPreview {
  ok: boolean;
  englishText: string;
  sourceLanguage: string;
  wasTranslated: boolean;
  message?: string;
}

export interface RequestStatusPayload {
  requestId: string;
  conversationId: string;
  status: ExecutionStatus;
  message?: string;
}

export type MessageWithVersions = Message & { versions: MessageVersion[] };

export interface TranslationReadyPayload {
  conversationId: string;
  requestId: string;
  messageId: string;
  role: 'user' | 'assistant';
  language: string;
  text: string;
  /** Причина сбоя перевода (если задана — версии нет, показан оригинал). */
  failed?: string;
}

// IPC API для renderer. Только явные методы, секретов и node-доступа здесь нет.
const api = {
  platform: process.platform,

  listAgents: (): Promise<{ metadata: AgentMetadata; capabilities: AgentCapabilities }[]> =>
    ipcRenderer.invoke('agents:list'),

  checkAgent: (agentId: string): Promise<ConnectionCheckResult> =>
    ipcRenderer.invoke('agents:check', agentId),

  listModels: (
    agentId: string,
    connectionId: string | null
  ): Promise<{ ok: boolean; message?: string; models: AgentModelInfo[] }> =>
    ipcRenderer.invoke('agents:models', agentId, connectionId),

  addManualModel: (connectionId: string, modelId: string): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('agents:addManualModel', connectionId, modelId),

  getSetting: (key: string): Promise<string | null> => ipcRenderer.invoke('settings:get', key),

  pickWorkingDirectory: (): Promise<string | null> =>
    ipcRenderer.invoke('dialog:pickWorkingDirectory'),

  pickFiles: (): Promise<PickedFile[]> => ipcRenderer.invoke('dialog:pickFiles'),

  setSetting: (key: string, valueJson: string): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('settings:set', key, valueJson),

  createConversation: (input: {
    title: string;
    agentId?: string;
    modelId?: string;
    workingDirectory?: string;
  }): Promise<Conversation> => ipcRenderer.invoke('conversations:create', input),

  searchConversations: (query: string, agentId: string | null): Promise<Conversation[]> =>
    ipcRenderer.invoke('conversations:search', query, agentId),

  listConversations: (): Promise<Conversation[]> => ipcRenderer.invoke('conversations:list'),

  renameConversation: (id: string, title: string): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('conversations:rename', id, title),

  pinConversation: (id: string, pinned: boolean): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('conversations:pin', id, pinned),

  deleteConversation: (id: string): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('conversations:delete', id),

  exportConversation: (id: string): Promise<{ ok: boolean; message?: string; path?: string }> =>
    ipcRenderer.invoke('conversations:export', id),

  listMessages: (conversationId: string): Promise<MessageWithVersions[]> =>
    ipcRenderer.invoke('conversations:messages', conversationId),

  listMessageVersions: (messageId: string): Promise<MessageVersion[]> =>
    ipcRenderer.invoke('messages:versions', messageId),

  sendRequest: (
    params: SendRequestInput
  ): Promise<{ requestId: string; messageId: string; assistantMessageId: string }> =>
    ipcRenderer.invoke('request:send', params),

  retryTranslation: (messageId: string): Promise<{ ok: boolean; message?: string }> =>
    ipcRenderer.invoke('translation:retry', messageId),

  cancelRequest: (requestId: string): Promise<void> =>
    ipcRenderer.invoke('request:cancel', requestId),

  previewTranslation: (text: string): Promise<TranslationPreview> =>
    ipcRenderer.invoke('translation:preview', text),

  onAgentEvent: (callback: (event: AgentEvent) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, payload: AgentEvent) => callback(payload);
    ipcRenderer.on('agent:event', listener);
    return () => ipcRenderer.removeListener('agent:event', listener);
  },

  onRequestStatus: (callback: (payload: RequestStatusPayload) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, payload: RequestStatusPayload) => callback(payload);
    ipcRenderer.on('request:status', listener);
    return () => ipcRenderer.removeListener('request:status', listener);
  },

  onTranslationReady: (callback: (payload: TranslationReadyPayload) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, payload: TranslationReadyPayload) => callback(payload);
    ipcRenderer.on('translation:ready', listener);
    return () => ipcRenderer.removeListener('translation:ready', listener);
  },

  // MCP-серверы (ST-301/302)
  mcpList: (): Promise<McpServerView[]> => ipcRenderer.invoke('mcp:list'),

  mcpUpsert: (input: McpServerInput): Promise<{ ok: boolean; id?: string; message?: string }> =>
    ipcRenderer.invoke('mcp:upsert', input),

  mcpDelete: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('mcp:delete', id),

  mcpSetEnabled: (id: string, enabled: boolean): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('mcp:setEnabled', id, enabled),

  mcpCheck: (id: string): Promise<McpCheckResult> => ipcRenderer.invoke('mcp:check', id),

  setConversationMcpServers: (
    conversationId: string,
    serverIds: string[]
  ): Promise<{ ok: boolean; message?: string }> =>
    ipcRenderer.invoke('conversations:setMcpServers', conversationId, serverIds),

  addSystemNote: (
    conversationId: string,
    text: string
  ): Promise<{ ok: boolean; message?: string }> =>
    ipcRenderer.invoke('conversations:systemNote', conversationId, text),

  // Права (ST-305)
  permissionsResolve: (
    conversationId: string | null,
    projectDir: string | null
  ): Promise<PermissionView[]> =>
    ipcRenderer.invoke('permissions:resolve', conversationId, projectDir),

  permissionsSet: (
    scope: 'global' | 'project' | 'conversation',
    scopeRef: string | null,
    action: string,
    decision: 'allow' | 'deny'
  ): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('permissions:set', scope, scopeRef, action, decision),

  // Лимиты (ST-405/406)
  usageGet: (agentId: string | null, conversationId: string | null): Promise<UsageView> =>
    ipcRenderer.invoke('usage:get', agentId, conversationId),

  usageHistory: (limit?: number): Promise<UsageSnapshotView[]> =>
    ipcRenderer.invoke('usage:history', limit),

  // Приватность (T502-06)
  privacyClearConversations: (): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('privacy:clearConversations'),

  privacyClearSecrets: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('privacy:clearSecrets')
};

export interface UsageView {
  source: 'provider_exact' | 'local_estimate' | 'unavailable';
  conversation: { input: number; output: number } | null;
  provider: {
    source: string;
    tokensUsed: number | null;
    tokensRemaining: number | null;
    requestsLimit: number | null;
    requestsRemaining: number | null;
    resetsAt: string | null;
  } | null;
  capturedAt: string;
}

export interface UsageSnapshotView {
  id: string;
  connectionId: string;
  conversationId: string | null;
  source: string;
  tokensUsed: number | null;
  tokensRemaining: number | null;
  requestsLimit: number | null;
  requestsRemaining: number | null;
  resetsAt: string | null;
  capturedAt: string;
}

export interface PermissionView {
  action: string;
  label: string;
  effective: 'allow' | 'deny';
  source: 'default' | 'global' | 'project' | 'conversation';
}

contextBridge.exposeInMainWorld('uac', api);

export type UacApi = typeof api;
