import { randomUUID } from 'node:crypto';
import type { StorageDatabase } from './database';
import type {
  Agent,
  Connection,
  Conversation,
  ExecutionStatus,
  MCPServer,
  Message,
  MessageRole,
  MessageVersion,
  Model,
  Permission,
  SettingEntry,
  UsageSnapshot,
  VersionKind
} from '../../../shared/entities';

// Репозитории ST-002: чистый слой доступа к данным без привязки к UI.
// Строки БД (snake_case) маппятся на сущности (camelCase) в одном месте.

const now = () => new Date().toISOString();

function mapConversation(r: Record<string, unknown>): Conversation {
  return {
    id: r.id as string,
    title: r.title as string,
    connectionId: (r.connection_id as string | null) ?? null,
    agentId: (r.agent_id as string | null) ?? null,
    modelId: (r.model_id as string | null) ?? null,
    workingDirectory: (r.working_directory as string | null) ?? null,
    mcpServerIdsJson: r.mcp_server_ids_json as string,
    permissionsJson: r.permissions_json as string,
    pinned: r.pinned === 1,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string
  };
}

function mapMessage(r: Record<string, unknown>): Message {
  return {
    id: r.id as string,
    conversationId: r.conversation_id as string,
    role: r.role as MessageRole,
    agentId: (r.agent_id as string | null) ?? null,
    modelExternalId: (r.model_external_id as string | null) ?? null,
    requestId: (r.request_id as string | null) ?? null,
    sessionId: (r.session_id as string | null) ?? null,
    status: r.status as ExecutionStatus,
    errorJson: (r.error_json as string | null) ?? null,
    tokensInput: (r.tokens_input as number | null) ?? null,
    tokensOutput: (r.tokens_output as number | null) ?? null,
    costMicros: (r.cost_micros as number | null) ?? null,
    attachmentsJson: (r.attachments_json as string | null) ?? '[]',
    viaVoice: r.via_voice === 1,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string
  };
}

function mapVersion(r: Record<string, unknown>): MessageVersion {
  return {
    id: r.id as string,
    messageId: r.message_id as string,
    kind: r.kind as VersionKind,
    text: r.text as string,
    language: (r.language as string | null) ?? null,
    translationStatus: r.translation_status as MessageVersion['translationStatus'],
    translationProvider: (r.translation_provider as string | null) ?? null,
    createdAt: r.created_at as string
  };
}

export interface NewVersion {
  kind: VersionKind;
  text: string;
  language?: string | null;
  translationStatus?: MessageVersion['translationStatus'];
  translationProvider?: string | null;
}

export class Storage {
  constructor(private readonly db: StorageDatabase) {}

  // --- Agents ---

  upsertAgent(agent: Pick<Agent, 'id' | 'name' | 'adapterType' | 'capabilitiesJson'>): void {
    this.db
      .prepare(
        `INSERT INTO agents (id, name, adapter_type, capabilities_json, created_at)
         VALUES (@id, @name, @adapterType, @capabilitiesJson, @createdAt)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           adapter_type = excluded.adapter_type,
           capabilities_json = excluded.capabilities_json`
      )
      .run({ ...agent, createdAt: now() });
  }

  // --- Connections ---

  createConnection(input: Omit<Connection, 'createdAt' | 'updatedAt'>): Connection {
    const ts = now();
    this.db
      .prepare(
        `INSERT INTO connections
           (id, agent_id, name, secret_ref, base_url, default_model_id, working_directory,
            request_params_json, timeout_ms, created_at, updated_at)
         VALUES
           (@id, @agentId, @name, @secretRef, @baseUrl, @defaultModelId, @workingDirectory,
            @requestParamsJson, @timeoutMs, @createdAt, @updatedAt)`
      )
      .run({ ...input, createdAt: ts, updatedAt: ts });
    return { ...input, createdAt: ts, updatedAt: ts };
  }

  getConnection(id: string): Connection | null {
    const r = this.db.prepare('SELECT * FROM connections WHERE id = ?').get(id) as
      Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: r.id as string,
      agentId: r.agent_id as string,
      name: r.name as string,
      secretRef: (r.secret_ref as string | null) ?? null,
      baseUrl: (r.base_url as string | null) ?? null,
      defaultModelId: (r.default_model_id as string | null) ?? null,
      workingDirectory: (r.working_directory as string | null) ?? null,
      requestParamsJson: (r.request_params_json as string | null) ?? null,
      timeoutMs: (r.timeout_ms as number | null) ?? null,
      createdAt: r.created_at as string,
      updatedAt: r.updated_at as string
    };
  }

  // --- Models ---

  upsertModel(input: Omit<Model, 'createdAt' | 'updatedAt'>): void {
    const ts = now();
    this.db
      .prepare(
        `INSERT INTO models
           (id, connection_id, external_id, display_name, source, capabilities_json,
            context_window, is_available, created_at, updated_at)
         VALUES
           (@id, @connectionId, @externalId, @displayName, @source, @capabilitiesJson,
            @contextWindow, @isAvailable, @createdAt, @updatedAt)
         ON CONFLICT(connection_id, external_id) DO UPDATE SET
           display_name = excluded.display_name,
           source = excluded.source,
           capabilities_json = excluded.capabilities_json,
           context_window = excluded.context_window,
           is_available = excluded.is_available,
           updated_at = excluded.updated_at`
      )
      .run({ ...input, isAvailable: input.isAvailable ? 1 : 0, createdAt: ts, updatedAt: ts });
  }

  listModels(connectionId: string): Model[] {
    const rows = this.db
      .prepare('SELECT * FROM models WHERE connection_id = ? ORDER BY external_id')
      .all(connectionId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: r.id as string,
      connectionId: r.connection_id as string,
      externalId: r.external_id as string,
      displayName: (r.display_name as string | null) ?? null,
      source: r.source as Model['source'],
      capabilitiesJson: (r.capabilities_json as string | null) ?? null,
      contextWindow: (r.context_window as number | null) ?? null,
      isAvailable: r.is_available === 1,
      createdAt: r.created_at as string,
      updatedAt: r.updated_at as string
    }));
  }

  // --- Conversations ---

  createConversation(
    input: Partial<Omit<Conversation, 'id' | 'createdAt' | 'updatedAt'>> & { title: string }
  ): Conversation {
    const ts = now();
    const conversation: Conversation = {
      id: randomUUID(),
      title: input.title,
      connectionId: input.connectionId ?? null,
      agentId: input.agentId ?? null,
      modelId: input.modelId ?? null,
      workingDirectory: input.workingDirectory ?? null,
      mcpServerIdsJson: input.mcpServerIdsJson ?? '[]',
      permissionsJson: input.permissionsJson ?? '{}',
      pinned: input.pinned ?? false,
      createdAt: ts,
      updatedAt: ts
    };
    this.db
      .prepare(
        `INSERT INTO conversations
           (id, title, connection_id, agent_id, model_id, working_directory,
            mcp_server_ids_json, permissions_json, pinned, created_at, updated_at)
         VALUES
           (@id, @title, @connectionId, @agentId, @modelId, @workingDirectory,
            @mcpServerIdsJson, @permissionsJson, @pinned, @createdAt, @updatedAt)`
      )
      .run({ ...conversation, pinned: conversation.pinned ? 1 : 0 });
    return conversation;
  }

  getConversation(id: string): Conversation | null {
    const r = this.db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as
      Record<string, unknown> | undefined;
    return r ? mapConversation(r) : null;
  }

  /** Поиск диалогов по названию и содержимому всех языковых версий сообщений (T202-01). */
  searchConversations(query: string, agentId?: string | null): Conversation[] {
    const pattern = `%${query}%`;
    const rows = this.db
      .prepare(
        `SELECT DISTINCT c.* FROM conversations c
         LEFT JOIN messages m ON m.conversation_id = c.id
         LEFT JOIN message_versions v ON v.message_id = m.id
         WHERE (c.title LIKE ? OR v.text LIKE ?)
           AND (? IS NULL OR c.agent_id = ?)
         ORDER BY c.pinned DESC, c.updated_at DESC`
      )
      .all(pattern, pattern, agentId ?? null, agentId ?? null) as Record<string, unknown>[];
    return rows.map(mapConversation);
  }

  listConversations(): Conversation[] {
    const rows = this.db
      .prepare('SELECT * FROM conversations ORDER BY pinned DESC, updated_at DESC')
      .all() as Record<string, unknown>[];
    return rows.map(mapConversation);
  }

  renameConversation(id: string, title: string): void {
    this.db
      .prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?')
      .run(title, now(), id);
  }

  updateConversationMcpServers(id: string, serverIds: string[]): void {
    this.db
      .prepare('UPDATE conversations SET mcp_server_ids_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(serverIds), now(), id);
  }

  setConversationPinned(id: string, pinned: boolean): void {
    this.db
      .prepare('UPDATE conversations SET pinned = ?, updated_at = ? WHERE id = ?')
      .run(pinned ? 1 : 0, now(), id);
  }

  deleteConversation(id: string): void {
    this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
  }

  /**
   * При старте приложения: запросы, застрявшие в нефинальном статусе
   * (приложение закрыли посреди выполнения), помечаются прерванными (T204-04/05).
   */
  markInterruptedRequests(): number {
    const result = this.db
      .prepare(
        `UPDATE messages
         SET status = 'error',
             error_json = '{"code":"interrupted","message":"Прервано закрытием приложения","retryable":true}',
             updated_at = ?
         WHERE status NOT IN ('completed', 'cancelled', 'error')`
      )
      .run(now());
    return result.changes;
  }

  // --- Messages и языковые версии ---

  /**
   * Транзакционное сохранение сообщения и всех его языковых версий (T002-05).
   * Версии оригиналов не перезаписываются: конфликт по id вызовет ошибку, а не подмену текста.
   */
  saveMessageWithVersions(
    message: Omit<Message, 'createdAt' | 'updatedAt'>,
    versions: NewVersion[]
  ): Message {
    const ts = now();
    const saved: Message = { ...message, createdAt: ts, updatedAt: ts };

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO messages
             (id, conversation_id, role, agent_id, model_external_id, request_id, session_id,
              status, error_json, tokens_input, tokens_output, cost_micros, attachments_json,
              via_voice,
              created_at, updated_at)
           VALUES
             (@id, @conversationId, @role, @agentId, @modelExternalId, @requestId, @sessionId,
              @status, @errorJson, @tokensInput, @tokensOutput, @costMicros, @attachmentsJson,
              @viaVoice,
              @createdAt, @updatedAt)`
        )
        .run({ ...saved, viaVoice: saved.viaVoice ? 1 : 0 });

      const insertVersion = this.db.prepare(
        `INSERT INTO message_versions
           (id, message_id, kind, text, language, translation_status, translation_provider, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const v of versions) {
        insertVersion.run(
          randomUUID(),
          saved.id,
          v.kind,
          v.text,
          v.language ?? null,
          v.translationStatus ?? 'none',
          v.translationProvider ?? null,
          ts
        );
      }
    })();

    return saved;
  }

  /** Добавляет новую языковую версию к существующему сообщению, не трогая прежние. */
  addMessageVersion(messageId: string, version: NewVersion): MessageVersion {
    const ts = now();
    const saved: MessageVersion = {
      id: randomUUID(),
      messageId,
      kind: version.kind,
      text: version.text,
      language: version.language ?? null,
      translationStatus: version.translationStatus ?? 'none',
      translationProvider: version.translationProvider ?? null,
      createdAt: ts
    };
    this.db
      .prepare(
        `INSERT INTO message_versions
           (id, message_id, kind, text, language, translation_status, translation_provider, created_at)
         VALUES (@id, @messageId, @kind, @text, @language, @translationStatus, @translationProvider, @createdAt)`
      )
      .run(saved);
    return saved;
  }

  updateMessageStatus(id: string, status: ExecutionStatus, errorJson?: string | null): void {
    this.db
      .prepare(
        'UPDATE messages SET status = ?, error_json = COALESCE(?, error_json), updated_at = ? WHERE id = ?'
      )
      .run(status, errorJson ?? null, now(), id);
  }

  getMessage(id: string): Message | null {
    const r = this.db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as
      Record<string, unknown> | undefined;
    return r ? mapMessage(r) : null;
  }

  listMessages(conversationId: string): Message[] {
    const rows = this.db
      .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at')
      .all(conversationId) as Record<string, unknown>[];
    return rows.map(mapMessage);
  }

  listMessageVersions(messageId: string): MessageVersion[] {
    const rows = this.db
      .prepare('SELECT * FROM message_versions WHERE message_id = ? ORDER BY created_at')
      .all(messageId) as Record<string, unknown>[];
    return rows.map(mapVersion);
  }

  /** Поиск по всем языковым версиям (русской и английской одновременно). */
  searchMessages(query: string): Message[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT m.* FROM messages m
         JOIN message_versions v ON v.message_id = m.id
         WHERE v.text LIKE ? ESCAPE '\\'
         ORDER BY m.created_at`
      )
      .all(`%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`) as Record<string, unknown>[];
    return rows.map(mapMessage);
  }

  // --- MCP, права, настройки, лимиты ---

  upsertMcpServer(server: Omit<MCPServer, 'createdAt' | 'updatedAt'>): void {
    const ts = now();
    this.db
      .prepare(
        `INSERT INTO mcp_servers
           (id, name, command, args_json, env_secret_refs_json, enabled, last_error, created_at, updated_at)
         VALUES
           (@id, @name, @command, @argsJson, @envSecretRefsJson, @enabled, @lastError, @createdAt, @updatedAt)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name, command = excluded.command, args_json = excluded.args_json,
           env_secret_refs_json = excluded.env_secret_refs_json, enabled = excluded.enabled,
           last_error = excluded.last_error, updated_at = excluded.updated_at`
      )
      .run({ ...server, enabled: server.enabled ? 1 : 0, createdAt: ts, updatedAt: ts });
  }

  listMcpServers(): MCPServer[] {
    const rows = this.db.prepare('SELECT * FROM mcp_servers ORDER BY name').all() as Record<
      string,
      unknown
    >[];
    return rows.map((r) => ({
      id: r.id as string,
      name: r.name as string,
      command: r.command as string,
      argsJson: r.args_json as string,
      envSecretRefsJson: r.env_secret_refs_json as string,
      enabled: r.enabled === 1,
      lastError: (r.last_error as string | null) ?? null,
      createdAt: r.created_at as string,
      updatedAt: r.updated_at as string
    }));
  }

  getMcpServer(id: string): MCPServer | null {
    return this.listMcpServers().find((s) => s.id === id) ?? null;
  }

  deleteMcpServer(id: string): void {
    this.db.prepare('DELETE FROM mcp_servers WHERE id = ?').run(id);
  }

  // Секреты (миграция 003): значения уже зашифрованы safeStorage до записи сюда.
  setSecret(key: string, valueEncrypted: Buffer): void {
    const ts = now();
    this.db
      .prepare(
        `INSERT INTO secrets (key, value_encrypted, created_at, updated_at)
         VALUES (@key, @value, @ts, @ts)
         ON CONFLICT(key) DO UPDATE SET value_encrypted = excluded.value_encrypted, updated_at = excluded.updated_at`
      )
      .run({ key, value: valueEncrypted, ts });
  }

  getSecret(key: string): Buffer | null {
    const r = this.db.prepare('SELECT value_encrypted FROM secrets WHERE key = ?').get(key) as
      { value_encrypted: Buffer } | undefined;
    return r?.value_encrypted ?? null;
  }

  deleteSecret(key: string): void {
    this.db.prepare('DELETE FROM secrets WHERE key = ?').run(key);
  }

  setPermission(permission: Omit<Permission, 'createdAt'>): void {
    this.db
      .prepare(
        `INSERT INTO permissions (id, scope, scope_ref, action, decision, created_at)
         VALUES (@id, @scope, @scopeRef, @action, @decision, @createdAt)`
      )
      .run({ ...permission, createdAt: now() });
  }

  listPermissions(): Permission[] {
    const rows = this.db
      .prepare('SELECT * FROM permissions ORDER BY created_at ASC')
      .all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: r.id as string,
      scope: r.scope as Permission['scope'],
      scopeRef: (r.scope_ref as string | null) ?? null,
      action: r.action as Permission['action'],
      decision: r.decision as Permission['decision'],
      createdAt: r.created_at as string
    }));
  }

  getSetting(key: string): SettingEntry | null {
    const r = this.db.prepare('SELECT * FROM settings WHERE key = ?').get(key) as
      Record<string, unknown> | undefined;
    return r
      ? {
          key: r.key as string,
          valueJson: r.value_json as string,
          updatedAt: r.updated_at as string
        }
      : null;
  }

  setSetting(key: string, valueJson: string): void {
    this.db
      .prepare(
        `INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
      )
      .run(key, valueJson, now());
  }

  saveUsageSnapshot(snapshot: Omit<UsageSnapshot, 'id' | 'capturedAt'>): UsageSnapshot {
    const saved: UsageSnapshot = { ...snapshot, id: randomUUID(), capturedAt: now() };
    this.db
      .prepare(
        `INSERT INTO usage_snapshots
           (id, connection_id, conversation_id, source, tokens_used, tokens_remaining,
            requests_limit, requests_remaining, resets_at, captured_at)
         VALUES
           (@id, @connectionId, @conversationId, @source, @tokensUsed, @tokensRemaining,
            @requestsLimit, @requestsRemaining, @resetsAt, @capturedAt)`
      )
      .run(saved);
    return saved;
  }

  listUsageSnapshots(limit = 20): UsageSnapshot[] {
    const rows = this.db
      .prepare('SELECT * FROM usage_snapshots ORDER BY captured_at DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: r.id as string,
      connectionId: r.connection_id as string,
      conversationId: (r.conversation_id as string | null) ?? null,
      source: r.source as UsageSnapshot['source'],
      tokensUsed: (r.tokens_used as number | null) ?? null,
      tokensRemaining: (r.tokens_remaining as number | null) ?? null,
      requestsLimit: (r.requests_limit as number | null) ?? null,
      requestsRemaining: (r.requests_remaining as number | null) ?? null,
      resetsAt: (r.resets_at as string | null) ?? null,
      capturedAt: r.captured_at as string
    }));
  }

  /** Суммарный расход токенов диалога по сохранённым событиям (T406-02). */
  conversationTokens(conversationId: string): { input: number; output: number } {
    const r = this.db
      .prepare(
        `SELECT COALESCE(SUM(tokens_input), 0) AS i, COALESCE(SUM(tokens_output), 0) AS o
         FROM messages WHERE conversation_id = ?`
      )
      .get(conversationId) as { i: number; o: number };
    return { input: r.i, output: r.o };
  }

  /** Очистка приватности (T502-06): все диалоги и сообщения. */
  deleteAllConversations(): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM message_versions').run();
      this.db.prepare('DELETE FROM messages').run();
      this.db.prepare('DELETE FROM conversations').run();
    })();
  }

  /** Очистка приватности (T502-06): все зашифрованные секреты (env MCP и др.). */
  deleteAllSecrets(): void {
    this.db.prepare('DELETE FROM secrets').run();
  }

  close(): void {
    this.db.close();
  }
}
