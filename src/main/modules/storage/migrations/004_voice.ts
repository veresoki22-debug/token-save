// Миграция 004 (ST-403): признак голосового ввода у сообщения (без аудио).
export const MIGRATION_004_VOICE = `
ALTER TABLE messages ADD COLUMN via_voice INTEGER NOT NULL DEFAULT 0;
`;
