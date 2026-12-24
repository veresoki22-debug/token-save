// ST-006 spike, часть 2: защита технических сегментов плейсхолдерами перед переводом.
// Техника ST-108: вырезаем сегмент, вставляем токен, переводим, подставляем обратно.
import { translate } from '@vitalets/google-translate-api';

const TOKEN_PREFIX = 'ZXQW'; // намеренно «не слово»

async function main() {
  const segments: string[] = [];
  const protect = (text: string): string => {
    segments.push(text);
    return ` ${TOKEN_PREFIX}${segments.length - 1} `;
  };

  const source =
    'Run ' +
    protect('npm run build') +
    ' to compile. Example:\n' +
    protect('```ts\nconst x: number = 42;\n```') +
    '\nSee ' +
    protect('https://example.com/docs');

  const translated = await translate(source, { from: 'en', to: 'ru' });
  console.log('перевод с токенами:', translated.text);

  let restored = translated.text;
  let allSurvived = true;
  segments.forEach((seg, i) => {
    // Google может добавить пробелы вокруг токена, но сам токен должен сохраниться
    const token = `${TOKEN_PREFIX}${i}`;
    if (!restored.includes(token)) {
      allSurvived = false;
      console.log(`ТОКЕН ПОТЕРЯН: ${token} (сегмент: ${JSON.stringify(seg.slice(0, 40))})`);
    }
    restored = restored.replace(new RegExp(`\\s*${token}\\s*`), seg);
  });

  console.log('--- восстановленный текст ---');
  console.log(restored);
  const ok =
    allSurvived &&
    restored.includes('npm run build') &&
    restored.includes('const x: number = 42;') &&
    restored.includes('https://example.com/docs');
  console.log(ok ? 'PLACEHOLDER SPIKE OK' : 'PLACEHOLDER SPIKE FAIL');
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error('PLACEHOLDER SPIKE FAIL:', e.message);
  process.exit(1);
});
