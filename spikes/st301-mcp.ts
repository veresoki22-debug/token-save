// ST-301/302: MCP-модуль.
// 1) parseJsonc — комментарии и висячие запятые.
// 2) upsert/list — сервер сохраняется, env-секреты шифруются, в view только ключи.
// 3) sanitize — секрет не утекает в lastError.
// 4) applyForAgent — конфиги kimi/opencode пишутся, чужие записи сохраняются,
//    отключённые серверы удаляются.
// 5) check — реальное MCP-рукопожатие с фейковым сервером (initialize + tools/list).
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../src/main/modules/storage/database';
import { runMigrations } from '../src/main/modules/storage/migrations';
import { Storage } from '../src/main/modules/storage/repositories';
import { McpModule, parseJsonc } from '../src/main/modules/mcp';

const tmp = mkdtempSync(join(tmpdir(), 'uac-mcp-'));
process.env.UAC_KIMI_MCP_CONFIG = join(tmp, 'kimi-mcp.json');
process.env.UAC_OPENCODE_CONFIG = join(tmp, 'opencode.jsonc');

const db = openDatabase(':memory:');
runMigrations(db);
const storage = new Storage(db);
const mcp = new McpModule(storage);

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures++;
};

// --- 1) parseJsonc ---
const jsonc = parseJsonc(`{
  // комментарий
  "a": 1,
  "b": "http://x // not comment",
  /* block */
  "c": [1, 2,],
}`);
check(
  'parseJsonc',
  jsonc.a === 1 && jsonc.b === 'http://x // not comment' && (jsonc.c as number[]).length === 2
);

// --- 2) upsert/list + секреты ---
const res = mcp.upsert({
  name: 'fs',
  command: 'node',
  args: ['server.js'],
  env: { API_KEY: 'super-secret-value-123' }
});
check('upsert ok', res.ok, res.message);
const id = res.id!;
const view = mcp.list()[0];
check(
  'view без секретов',
  view.envKeys.join() === 'API_KEY' && JSON.stringify(view).indexOf('super-secret') === -1
);
const rawRow = storage.getMcpServer(id)!;
check('в БД секрета нет', JSON.stringify(rawRow).indexOf('super-secret') === -1);

// --- 3) sanitize через check с падающим сервером ---
const badId = mcp.upsert({
  name: 'bad',
  command: 'node',
  args: ['-e', 'console.error("super-secret-value-123 leak"); process.exit(1)'],
  env: {}
}).id!;
const badRes = await mcp.check(badId);
check(
  'check: ошибка без секрета',
  !badRes.ok && !(badRes.message ?? '').includes('super-secret-value-123'),
  badRes.message
);

// --- 4) applyForAgent: конфиги обоих агентов ---
writeFileSync(
  process.env.UAC_KIMI_MCP_CONFIG,
  JSON.stringify({ mcpServers: { foreign: { command: 'uvx', args: ['x'] } } })
);
writeFileSync(
  process.env.UAC_OPENCODE_CONFIG,
  '{ // jsonc\n "mcp": { "jira": { "type": "local", "command": ["uvx", "mcp-atlassian"], }, }, }'
);
const applied = mcp.applyForAgent('kimi', [id]);
const kimiCfg = JSON.parse(readFileSync(process.env.UAC_KIMI_MCP_CONFIG, 'utf-8'));
check(
  'kimi: свой + чужой',
  applied.ok &&
    kimiCfg.mcpServers.fs?.env?.API_KEY === 'super-secret-value-123' &&
    kimiCfg.mcpServers.foreign?.command === 'uvx'
);
mcp.applyForAgent('opencode', [id]);
const ocCfg = JSON.parse(readFileSync(process.env.UAC_OPENCODE_CONFIG, 'utf-8'));
check(
  'opencode: свой + чужой',
  ocCfg.mcp.fs?.command?.[0] === 'node' && ocCfg.mcp.jira?.command?.[0] === 'uvx'
);
// Отключили сервер — при следующем применении он убирается из конфига
mcp.setEnabled(id, false);
mcp.applyForAgent('kimi', null);
const kimiCfg2 = JSON.parse(readFileSync(process.env.UAC_KIMI_MCP_CONFIG, 'utf-8'));
check(
  'kimi: выключенный удалён, чужой цел',
  !kimiCfg2.mcpServers.fs && kimiCfg2.mcpServers.foreign
);

// --- 5) check: живое рукопожатие с фейковым MCP-сервером ---
const fakeServer = join(tmp, 'fake-mcp.js');
writeFileSync(
  fakeServer,
  `let buf='';
process.stdin.on('data',(c)=>{
  buf+=c;let i;
  while((i=buf.indexOf('\\n'))>=0){
    const line=buf.slice(0,i).trim();buf=buf.slice(i+1);
    if(!line)continue;
    const m=JSON.parse(line);
    if(m.method==='initialize'){
      process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:{protocolVersion:'2024-11-05',capabilities:{},serverInfo:{name:'fake',version:'1'}}})+'\\n');
    } else if(m.method==='tools/list'){
      process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:{tools:[{name:'read_file',description:'Читает файл'},{name:'write_file'}]}})+'\\n');
    }
  }
});`
);
const okId = mcp.upsert({ name: 'fake', command: 'node', args: [fakeServer], env: {} }).id!;
const okRes = await mcp.check(okId);
check(
  'check: рукопожатие и инструменты',
  okRes.ok && okRes.tools.length === 2 && okRes.tools[0].name === 'read_file',
  okRes.message
);
const viewAfter = mcp.list().find((s) => s.id === okId)!;
check('статус connected в view', viewAfter.status === 'connected' && viewAfter.tools.length === 2);

// Проверка несуществующей команды
const noId = mcp.upsert({
  name: 'no',
  command: 'definitely-not-a-command-xyz',
  args: [],
  env: {}
}).id!;
const noRes = await mcp.check(noId);
check('check: недоступная команда — error', !noRes.ok && noRes.status === 'error', noRes.message);

rmSync(tmp, { recursive: true, force: true });
console.log(failures === 0 ? 'ALL PASS' : `FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
