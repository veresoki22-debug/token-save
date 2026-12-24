// ST-108: проверка сегментатора на смешанном контенте.
// 1) protect→restore без сети: технические сегменты восстанавливаются побайтово.
// 2) если Google Translate доступен — реальный перевод RU-части, техсегменты не переведены.
import { protectSegments, restoreSegments } from '../src/main/modules/translation/segmenter';
import { TranslationService, GoogleTranslateProvider } from '../src/main/modules/translation';
import { StreamingResponseTranslator } from '../src/main/modules/translation/streaming';

const SAMPLE = [
  'Вот пример файла src/main/request-manager.ts:',
  '',
  '```ts',
  '// создаём запрос',
  'const req = new RequestManager(storage);',
  'await req.execute("C:\\Users\\DF\\Desktop\\учеба");',
  '```',
  '',
  'Смотри также https://example.com/docs/guide и /usr/local/bin/opencode.',
  'Ошибка была в routes/cameras.py на строке 12, вызов db.session.commit() падает.',
  'Inline-код `npm run build` тоже не трогаем.',
  '',
  '@@ -10,4 +10,5 @@ export function main()'
].join('\n');

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures++;
}

// --- 1) офлайн-раундтрип ---
const protected1 = protectSegments(SAMPLE, { translateCodeComments: false });
const restored = restoreSegments(protected1.prepared, protected1.segments);
check(
  'раундтрип protect→restore без потерь',
  restored.ok && restored.text === SAMPLE,
  restored.ok ? '' : `missing: ${restored.missing.join(',')}`
);
check(
  'защищено сегментов > 0',
  protected1.segments.length >= 6,
  `всего ${protected1.segments.length}`
);

const techBits = [
  'src/main/request-manager.ts',
  'https://example.com/docs/guide',
  'C:\\Users\\DF\\Desktop\\учеба',
  'routes/cameras.py',
  'npm run build',
  '@@ -10,4 +10,5 @@'
];
for (const bit of techBits) {
  check(`защищён: ${bit}`, !protected1.prepared.includes(bit));
}
check('русский текст остался в потоке перевода', protected1.prepared.includes('Вот пример файла'));

// --- 2) комментарии в коде ---
const withComments = protectSegments(SAMPLE, { translateCodeComments: true });
const commentInStream = withComments.prepared.includes('создаём запрос');
check('при codeComments=true комментарий уходит в перевод', commentInStream);
const restoredC = restoreSegments(withComments.prepared, withComments.segments);
check(
  'комментарий возвращается на место',
  restoredC.ok && restoredC.text.includes('// создаём запрос')
);

// --- 3) реальный перевод (если Google не в 429) ---
async function online(): Promise<void> {
  const service = new TranslationService(new GoogleTranslateProvider());
  try {
    const text = await service.translateResponse(SAMPLE, 'ru', false);
    console.log('\n--- переведённый ответ (RU) ---\n' + text.slice(0, 400));
    for (const bit of techBits) {
      check(`после перевода цел: ${bit}`, text.includes(bit));
    }
    check('русский текст переведён обратно (idempotent)', text.includes('файл'));
  } catch (e) {
    console.log(`SKIP онлайн-перевод: ${(e as Error).message} (лимит Google?)`);
  }
}

// --- 4) потоковый переводчик с фейковым сервисом ---
async function streaming(): Promise<void> {
  const calls: string[] = [];
  const fake = {
    providerId: 'fake',
    translateResponse: async (text: string) => {
      calls.push(text);
      return { text: `[RU] ${text}`, providerId: 'fake' };
    }
  };
  const partials: string[] = [];
  const t = new StreamingResponseTranslator(fake as never, {
    targetLanguage: 'ru',
    translateCodeComments: false,
    onPartial: (p) => partials.push(p),
    onFailed: (r) => check('streaming не упал', false, r)
  });
  const pad = 'Текст для объёма, чтобы фрагмент превысил минимальный размер отреза. '.repeat(3);
  const chunks = [
    `Первый абзац с кодом \`a.b()\` и ещё текст. ${pad}\n\n`,
    `Второй абзац с путём src/app.ts внутри. ${pad}\n\n`,
    'Короткий хвост без двойного перевода строки.'
  ];
  for (const c of chunks) t.push(c);
  const finalText = await t.finish();
  check('streaming: финальный текст собран', finalText !== null && finalText.includes('хвост'));
  check(
    'streaming: частичные переводы шли по ходу',
    partials.length >= 1,
    `partials=${partials.length}`
  );
  check(
    'streaming: переводчик вызван ≥2 раз (абзацы + хвост)',
    calls.length >= 2,
    `calls=${calls.length}`
  );
  check(
    'streaming: порядок фрагментов сохранён',
    finalText !== null && finalText.indexOf('Первый абзац') < finalText.indexOf('Короткий хвост')
  );
}

await online();
await streaming();
console.log(failures === 0 ? '\nИТОГ: все проверки прошли' : `\nИТОГ: провалов ${failures}`);
process.exit(failures === 0 ? 0 : 1);
