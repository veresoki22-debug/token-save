import type Database from 'better-sqlite3';
import { MIGRATION_001_INITIAL } from './migrations/001_initial';
import { MIGRATION_002_ATTACHMENTS } from './migrations/002_attachments';
import { MIGRATION_003_SECRETS } from './migrations/003_secrets';
import { MIGRATION_004_VOICE } from './migrations/004_voice';
import { MIGRATION_005_CONVERSATION_FK } from './migrations/005_conversation_fk';

interface Migration {
  id: string;
  sql: string;
}

// Миграции строго по порядку; новые добавляются в конец массива.
const MIGRATIONS: Migration[] = [
  { id: '001_initial', sql: MIGRATION_001_INITIAL },
  { id: '002_attachments', sql: MIGRATION_002_ATTACHMENTS },
  { id: '003_secrets', sql: MIGRATION_003_SECRETS },
  { id: '004_voice', sql: MIGRATION_004_VOICE },
  { id: '005_conversation_fk', sql: MIGRATION_005_CONVERSATION_FK }
];

export function runMigrations(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set(
    (db.prepare('SELECT id FROM schema_migrations').all() as { id: string }[]).map((r) => r.id)
  );

  const insert = db.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)');

  // FK на время миграций выключены: PRAGMA не действует внутри транзакции,
  // а пересоздание таблиц (005) требует DROP родительской таблицы.
  db.pragma('foreign_keys = OFF');
  try {
    for (const migration of MIGRATIONS) {
      if (applied.has(migration.id)) {
        continue;
      }
      db.transaction(() => {
        db.exec(migration.sql);
        insert.run(migration.id, new Date().toISOString());
      })();
    }
  } finally {
    db.pragma('foreign_keys = ON');
  }
}
