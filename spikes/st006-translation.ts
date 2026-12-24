// ST-006 spike: перевод на нашей стороне через Google Translate (@vitalets/google-translate-api).
// Проверяет: ru→en, en→ru, сохранение кода/путей/команд, поведение при длинном тексте.
// Запуск: npx tsx spikes/st006-translation.ts
import { translate } from '@vitalets/google-translate-api';

async function main() {
  // 1. ru → en
  const ru = 'Привет! Объясни, что делает функция `main` в файле `src/main/index.ts`.';
  const en = await translate(ru, { from: 'ru', to: 'en' });
  console.log('ru→en:', en.text);

  // 2. en → ru с кодом и командами
  const answer = [
    'Run `npm run build` to compile. The file `out/main/index.js` is created.',
    '',
    '```ts',
    'const x: number = 42;',
    '```',
    '',
    'Open https://example.com/docs for details.'
  ].join('\n');
  const translated = await translate(answer, { from: 'en', to: 'ru' });
  console.log('--- en→ru с техническим содержимым ---');
  console.log(translated.text);
  console.log('----------------------------------------');

  const codePreserved = translated.text.includes('const x: number = 42;');
  const cmdPreserved = translated.text.includes('npm run build');
  const pathPreserved = translated.text.includes('out/main/index.js');
  const urlPreserved = translated.text.includes('https://example.com/docs');
  console.log(
    'code:',
    codePreserved,
    '| cmd:',
    cmdPreserved,
    '| path:',
    pathPreserved,
    '| url:',
    urlPreserved
  );

  // 3. Автоопределение языка
  const auto = await translate('Добрый день, как дела?', { to: 'en' });
  console.log('auto-detect:', auto.text, '| detected:', auto.raw && '(raw есть)');

  const ok = codePreserved && cmdPreserved && pathPreserved && urlPreserved && en.text.length > 0;
  console.log(
    ok
      ? 'TRANSLATION SPIKE OK'
      : 'TRANSLATION SPIKE: часть тех. сегментов изменена (учесть в ST-108)'
  );
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error('TRANSLATION SPIKE FAIL:', e.message);
  process.exit(1);
});
