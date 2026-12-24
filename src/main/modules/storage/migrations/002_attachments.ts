export const MIGRATION_002_ATTACHMENTS = `
ALTER TABLE messages ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]';
`;
