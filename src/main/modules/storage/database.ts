import Database from 'better-sqlite3';
import { runMigrations } from './migrations';

export type StorageDatabase = Database.Database;

export function openDatabase(filePath: string): StorageDatabase {
  const db = new Database(filePath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  runMigrations(db);
  return db;
}
