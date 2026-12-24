export const MIGRATION_001_INITIAL = `
-- ST-002: начальная схема. Секретные ключи в этой БД не хранятся — только secretRef.

CREATE TABLE agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  adapter_type TEXT NOT NULL,
  capabilities_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE connections (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents(id),
  name TEXT NOT NULL,
  secret_ref TEXT,
  base_url TEXT,
  default_model_id TEXT,
  working_directory TEXT,
  request_params_json TEXT,
  timeout_ms INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE models (
  id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  display_name TEXT,
  source TEXT NOT NULL CHECK (source IN ('manual', 'provider', 'user_list')),
  capabilities_json TEXT,
  context_window INTEGER,
  is_available INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (connection_id, external_id)
);

CREATE TABLE conversations (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  connection_id TEXT REFERENCES connections(id),
  agent_id TEXT REFERENCES agents(id),
  model_id TEXT REFERENCES models(id),
  working_directory TEXT,
  mcp_server_ids_json TEXT NOT NULL DEFAULT '[]',
  permissions_json TEXT NOT NULL DEFAULT '{}',
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system', 'tool')),
  agent_id TEXT,
  model_external_id TEXT,
  request_id TEXT,
  session_id TEXT,
  status TEXT NOT NULL CHECK (status IN (
    'pending', 'translating_request', 'connecting', 'awaiting_response',
    'receiving_response', 'tool_running', 'translating_response',
    'completed', 'cancelled', 'error'
  )),
  error_json TEXT,
  tokens_input INTEGER,
  tokens_output INTEGER,
  cost_micros INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_messages_conversation ON messages(conversation_id, created_at);
-- Идемпотентность: повторный retry не создаёт дубль сообщения с тем же requestId+role.
CREATE UNIQUE INDEX idx_messages_request ON messages(request_id, role) WHERE request_id IS NOT NULL;

CREATE TABLE message_versions (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('original', 'english', 'translation')),
  text TEXT NOT NULL,
  language TEXT,
  translation_status TEXT NOT NULL DEFAULT 'none'
    CHECK (translation_status IN ('none', 'pending', 'done', 'failed', 'edited_manually')),
  translation_provider TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_versions_message ON message_versions(message_id, kind);

CREATE TABLE mcp_servers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  command TEXT NOT NULL,
  args_json TEXT NOT NULL DEFAULT '[]',
  env_secret_refs_json TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 1,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE permissions (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('global', 'project', 'conversation')),
  scope_ref TEXT,
  action TEXT NOT NULL CHECK (action IN ('read_files', 'write_files', 'run_commands', 'network', 'mcp_tool')),
  decision TEXT NOT NULL CHECK (decision IN ('allow', 'deny', 'ask')),
  created_at TEXT NOT NULL
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE usage_snapshots (
  id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  conversation_id TEXT REFERENCES conversations(id),
  source TEXT NOT NULL CHECK (source IN ('provider_exact', 'local_estimate', 'unavailable')),
  tokens_used INTEGER,
  tokens_remaining INTEGER,
  requests_limit INTEGER,
  requests_remaining INTEGER,
  resets_at TEXT,
  captured_at TEXT NOT NULL
);

CREATE INDEX idx_usage_connection ON usage_snapshots(connection_id, captured_at);
`;
