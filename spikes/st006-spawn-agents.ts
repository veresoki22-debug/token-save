// ST-006 spike, v2: запуск CLI-агентов через child_process.spawn (stdio pipes).
// Причина: node-pty + kimi.exe на Windows не завершается (conpty держит сессию).
// Запуск: npx tsx spikes/st006-spawn-agents.ts [kimi|opencode|cancel]
import { spawn } from 'node:child_process';

const which = process.argv[2] ?? 'kimi';
const HOME = process.env.USERPROFILE ?? '';
const KIMI = `${HOME}/.kimi-code/bin/kimi.exe`;
// Windows: .cmd-обёртки npm требуют shell: true либо cmd /c
const OPENCODE = 'opencode';

function run(cmd: string, args: string[], timeoutMs: number, shell = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { shell, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`тайм-аут ${timeoutMs} мс`));
    }, timeoutMs);
    child.stdout.on('data', (c) => (out += c.toString()));
    child.stderr.on('data', (c) => (err += c.toString()));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      console.log(`exit code: ${code}, stdout: ${out.length} символов, stderr: ${err.length}`);
      resolve(out);
    });
  });
}

async function main() {
  if (which === 'kimi') {
    const out = await run(
      KIMI,
      ['-p', 'Reply with exactly: SPIKE_OK', '--output-format', 'text'],
      60_000
    );
    console.log('tail:', JSON.stringify(out.slice(-200)));
    console.log(
      out.includes('SPIKE_OK') ? 'KIMI SPAWN SPIKE OK' : 'KIMI SPAWN SPIKE: ответ не распознан'
    );
  } else if (which === 'opencode') {
    // Без явной модели opencode зависает (нет дефолта в конфиге) — модель передаём всегда.
    const out = await run(
      OPENCODE,
      [
        'run',
        '-m',
        'opencode/mimo-v2.6-flash-free',
        '--format',
        'json',
        'Reply with exactly: SPIKE_OK'
      ],
      120_000,
      true
    );
    console.log('tail:', JSON.stringify(out.slice(-300)));
    console.log(
      out.includes('SPIKE_OK')
        ? 'OPENCODE SPAWN SPIKE OK'
        : 'OPENCODE SPAWN SPIKE: ответ не распознан'
    );
  } else if (which === 'cancel') {
    const child = spawn(KIMI, ['-p', 'Count from 1 to 100000 slowly', '--output-format', 'text'], {
      env: process.env
    });
    let received = 0;
    child.stdout.on('data', (c) => (received += c.length));
    await new Promise((r) => setTimeout(r, 3000));
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 1000));
    const alive = child.exitCode === null && !child.killed;
    console.log(
      `CANCEL SPIKE ${alive ? 'FAIL: процесс жив' : 'OK: процесс остановлен'}, получено ${received} символов`
    );
    process.exit(alive ? 1 : 0);
  }
}

main().catch((e) => {
  console.error('SPAWN SPIKE FAIL:', e.message);
  process.exit(1);
});
