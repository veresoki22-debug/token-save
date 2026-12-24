// Миграция 003 (ST-301): зашифрованные секреты (env MCP-серверов и др.).
export const MIGRATION_003_SECRETS = `
CREATE TABLE IF NOT EXISTS secrets (
  key TEXT PRIMARY KEY,
  value_encrypted BLOB NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;
