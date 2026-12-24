// ST-305: права.
// 1) Дефолты минимальные: только чтение разрешено.
// 2) Приоритет областей: диалог > проект > глобально > дефолт; последняя запись wins.
// 3) applyForAgent('opencode') пишет секцию permission + external_directory.
// 4) Журнал: решения хранятся с областью и датой, без секретов.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../src/main/modules/storage/database';
import { runMigrations } from '../src/main/modules/storage/migrations';
import { Storage } from '../src/main/modules/storage/repositories';
import { PermissionModule } from '../src/main/modules/permissions';

const tmp = mkdtempSync(join(tmpdir(), 'uac-perm-'));
process.env.UAC_OPENCODE_CONFIG = join(tmp, 'opencode.jsonc');

const db = openDatabase(':memory:');
runMigrations(db);
const storage = new Storage(db);
const perms = new PermissionModule(storage);

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures++;
};

// 1) дефолты
const def = perms.resolve(null, null);
check(
  'дефолты минимальные',
  def.every((p) =>
    p.action === 'read_files' ? p.effective === 'allow' : p.effective === 'deny'
  ) && def.every((p) => p.source === 'default')
);

// 2) области
perms.set('global', null, 'write_files', 'allow');
perms.set('project', '/proj/a', 'write_files', 'deny');
perms.set('conversation', 'conv-1', 'network', 'allow');
const eff = perms.resolve('conv-1', '/proj/a');
const byAction = Object.fromEntries(eff.map((p) => [p.action, p]));
check(
  'приоритет диалог>проект>глобально',
  byAction.write_files.effective === 'deny' &&
    byAction.write_files.source === 'project' &&
    byAction.network.effective === 'allow' &&
    byAction.network.source === 'conversation'
);
const otherProj = perms.resolve('conv-1', '/proj/b');
check(
  'проектная область не протекает',
  otherProj.find((p) => p.action === 'write_files')!.effective === 'allow'
);
// последняя запись wins
perms.set('global', null, 'write_files', 'deny');
check(
  'последняя запись wins',
  perms.resolve(null, null).find((p) => p.action === 'write_files')!.effective === 'deny'
);

// 3) применение к opencode
const applied = perms.applyForAgent('opencode', 'conv-1', '/proj/a');
const cfg = JSON.parse(readFileSync(process.env.UAC_OPENCODE_CONFIG, 'utf-8'));
check(
  'opencode permission',
  applied.ok &&
    cfg.permission.edit === 'deny' &&
    cfg.permission.bash === 'deny' &&
    cfg.permission.webfetch === 'allow' &&
    cfg.permission.external_directory === 'ask',
  JSON.stringify(cfg.permission)
);
// kimi: конфиг не пишется, решения возвращаются
const kimiApplied = perms.applyForAgent('kimi', 'conv-1', '/proj/a');
check('kimi: только журнал', kimiApplied.ok && kimiApplied.applied.network === 'allow');

// 4) журнал
const journal = storage.listPermissions();
check(
  'журнал решений',
  journal.length === 4 && journal.every((j) => j.createdAt && j.scope && j.action && j.decision)
);

rmSync(tmp, { recursive: true, force: true });
console.log(failures === 0 ? 'ALL PASS' : `FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
