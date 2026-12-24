// ST-106 spike: сервис перевода запросов — автоопределение, ручной выбор, отключение.
// Запуск: npx tsx spikes/st106-translation-service.ts
import { GoogleTranslateProvider } from '../src/main/modules/translation/google-provider';
import { TranslationService, detectSourceLanguage } from '../src/main/modules/translation/service';

async function main() {
  const service = new TranslationService(new GoogleTranslateProvider());
  let failed = false;
  const check = (name: string, cond: boolean, extra = '') => {
    console.log(`${cond ? 'OK ' : 'FAIL'} ${name}${extra ? ' | ' + extra : ''}`);
    if (!cond) failed = true;
  };

  check('detect: ru', detectSourceLanguage('Привет, как дела?') === 'ru');
  check('detect: en', detectSourceLanguage('Hello, how are you?') === 'en');

  const ru = await service.translateRequest('Объясни, что такое замыкание', {
    enabled: true,
    sourceLanguage: 'auto'
  });
  check(
    'auto ru→en',
    ru.wasTranslated && ru.englishText.toLowerCase().includes('closure'),
    ru.englishText
  );
  check('provider id', ru.providerId === 'google');

  const en = await service.translateRequest('Explain closures', {
    enabled: true,
    sourceLanguage: 'auto'
  });
  check('en не переводится', !en.wasTranslated && en.englishText === 'Explain closures');

  const off = await service.translateRequest('Привет', { enabled: false, sourceLanguage: 'auto' });
  check('выключен — как есть', !off.wasTranslated && off.englishText === 'Привет');

  const manual = await service.translateRequest('Привет', {
    enabled: true,
    sourceLanguage: 'ru'
  });
  check('ручной ru', manual.wasTranslated && manual.englishText.length > 0, manual.englishText);

  console.log(failed ? 'ST-106 SPIKE FAIL' : 'ST-106 SPIKE OK');
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error('ST-106 SPIKE FAIL:', e.message);
  process.exit(1);
});
