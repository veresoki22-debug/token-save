// Проверка цепочки провайдеров перевода: Google → MyMemory → Lingva.
// При лимите Google (429) запрос всё равно должен перевестись резервным сервисом.
import { TranslationService } from '../src/main/modules/translation/service';
import {
  FallbackTranslationProvider,
  MyMemoryProvider,
  LingvaProvider
} from '../src/main/modules/translation/fallback-provider';
import { GoogleTranslateProvider } from '../src/main/modules/translation/google-provider';

const s = new TranslationService(
  new FallbackTranslationProvider([
    new GoogleTranslateProvider(),
    new MyMemoryProvider(),
    new LingvaProvider()
  ])
);

const r = await s.translateRequest('привет, как дела? расскажи анекдот', {
  enabled: true,
  sourceLanguage: 'ru',
  translateCodeComments: false
});
console.log('EN:', JSON.stringify(r.englishText));
console.log('translated:', r.wasTranslated, '| provider:', r.providerId);
if (!r.wasTranslated) {
  console.error('FAIL: запрос не переведён');
  process.exit(1);
}

const back = await s.translateResponse(
  'Hello! Check src/app.ts and `npm run build` — they are ready.',
  'ru'
);
console.log('RU:', JSON.stringify(back.text));
if (!back.text.includes('src/app.ts') || !back.text.includes('npm run build')) {
  console.error('FAIL: технические сегменты потеряны');
  process.exit(1);
}
console.log('OK: цепочка работает, техсегменты целы');
