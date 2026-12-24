// ST-006 spike: запуск CLI-агентов через pty (встроенный терминал).
// Проверяет: запуск, отправка промпта, получение ответа, отмену (kill).
// Запуск: npx tsx spikes/st006-pty-agents.ts [kimi|opencode|cancel]
import { spawn } from 'node-pty';

const which = process.argv[2] ?? 'kimi';

// На Windows npm-CLI — .cmd-обёртки, их запускаем через cmd.exe /c;
// kimi имеет нативный kimi.exe.
const HOME = process.env.USERPROFILE ?? '';
const KIMI_EXE = `${HOME}/.kimi-code/bin/kimi.exe`;
const OPENCODE_CMD = 'cmd.exe';

function runPty(name: string, cmd: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const pty = spawn(cmd, args, {
      name: 'xterm-256color',
      cols: 120,
      rows: 30,
      cwd: process.cwd(),
      env: process.env as Record<string, string>
    });

    let output = '';
    const timer = setTimeout(() => {
      pty.kill();
      reject(new Error(`${name}: тайм-аут ${timeoutMs} мс`));
    }, timeoutMs);

    pty.onData((chunk) => {
      output += chunk;
    });
    pty.onExit(({ exitCode }) => {
      clearTimeout(timer);
      console.log(`${name}: exit code ${exitCode}, получено ${output.length} символов`);
      resolve(output);
    });
  });
}

async function main() {
  if (which === 'kimi') {
    const out = await runPty(
      'kimi',
      KIMI_EXE,
      ['-p', 'Reply with exactly: SPIKE_OK', '--output-format', 'text'],
      120_000
    );
    console.log('kimi output tail:', JSON.stringify(out.slice(-300)));
    console.log(out.includes('SPIKE_OK') ? 'KIMI SPIKE OK' : 'KIMI SPIKE: ответ не распознан');
  } else if (which === 'opencode') {
    const out = await runPty(
      'opencode',
      OPENCODE_CMD,
      ['/c', 'opencode', 'run', 'Reply with exactly: SPIKE_OK'],
      180_000
    );
    console.log('opencode output tail:', JSON.stringify(out.slice(-300)));
    console.log(
      out.includes('SPIKE_OK') ? 'OPENCODE SPIKE OK' : 'OPENCODE SPIKE: ответ не распознан'
    );
  } else if (which === 'cancel') {
    // Проверка отмены: долгий запрос убиваем через 3 секунды
    const pty = spawn(
      KIMI_EXE,
      ['-p', 'Count from 1 to 100000 slowly', '--output-format', 'text'],
      {
        name: 'xterm-256color',
        cols: 120,
        rows: 30,
        cwd: process.cwd(),
        env: process.env as Record<string, string>
      }
    );
    let received = 0;
    pty.onData((c) => {
      received += c.length;
    });
    await new Promise((r) => setTimeout(r, 3000));
    pty.kill();
    await new Promise((r) => setTimeout(r, 500));
    console.log(`CANCEL SPIKE OK: процесс убит после 3 с, получено ${received} символов до отмены`);
    process.exit(0);
  }
}

main().catch((e) => {
  console.error('SPIKE FAIL:', e.message);
  process.exit(1);
});
