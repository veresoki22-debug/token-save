// Проверка миграции 005: прогон на копии БД и создание диалога без строк в agents/models.
import Database from 'better-sqlite3';
import { copyFileSync } from 'node:fs';
import { runMigrations } from '../src/main/modules/storage/migrations';
import { Storage } from '../src/main/modules/storage/repositories';

const [src, dst] = process.argv.slice(2);
copyFileSync(src, dst);

const db = new Database(dst);
runMigrations(db);

const fks = db.prepare(`PRAGMA foreign_key_list('conversations')`).all() as {
  table: string;
  from: string;
}[];
console.log(
  'FK после миграции:',
  fks.map((f) => `${f.from}->${f.table}`)
);

const storage = new Storage(db);
const conv = storage.createConversation({
  title: 'probe',
  agentId: 'opencode',
  modelId: 'opencode/big-pickle',
  workingDirectory: 'C:/tmp'
});
console.log('диалог создан:', conv.id, conv.agentId, conv.modelId);

const cnt = db.prepare('SELECT COUNT(*) AS c FROM conversations').get() as { c: number };
console.log('всего диалогов в БД:', cnt.c);
db.close();
console.log('PASS');
