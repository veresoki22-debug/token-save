export const MIGRATION_005_CONVERSATION_FK = `
-- ST-602 хотфикс: на чистой установке conversations.agent_id/model_id ссылались на
-- пустые таблицы agents/models (модели кэшируются только при подключении), и создание
-- первого диалога падало с FOREIGN KEY constraint failed. Агент и модель — справочные
-- подписи (авторитетные данные в messages), поэтому FK убираем пересозданием таблицы.

CREATE TABLE conversations_new (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  connection_id TEXT REFERENCES connections(id),
  agent_id TEXT,
  model_id TEXT,
  working_directory TEXT,
  mcp_server_ids_json TEXT NOT NULL DEFAULT '[]',
  permissions_json TEXT NOT NULL DEFAULT '{}',
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO conversations_new
  (id, title, connection_id, agent_id, model_id, working_directory,
   mcp_server_ids_json, permissions_json, pinned, created_at, updated_at)
SELECT
  id, title, connection_id, agent_id, model_id, working_directory,
  mcp_server_ids_json, permissions_json, pinned, created_at, updated_at
FROM conversations;

DROP TABLE conversations;
ALTER TABLE conversations_new RENAME TO conversations;
`;
