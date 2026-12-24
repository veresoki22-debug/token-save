// ST-110 (T110-07): контекст агента — в истории только английские версии,
// русские UI-переводы не попадают; усечение помечается.
import { openDatabase } from '../src/main/modules/storage/database';
import { runMigrations } from '../src/main/modules/storage/migrations';
import { Storage } from '../src/main/modules/storage/repositories';
import { RequestManager } from '../src/main/request-manager';
import { TranslationService } from '../src/main/modules/translation/service';
import type { TranslationProvider } from '../src/main/modules/translation/provider';

const db = openDatabase(':memory:');
runMigrations(db);
const storage = new Storage(db);

const fakeProvider: TranslationProvider = {
  id: 'fake',
  name: 'Fake',
  translate: async (text) => ({ text, detectedLanguage: null })
};
const rm = new RequestManager(storage, new TranslationService(fakeProvider), () => {});

const conv = storage.createConversation({ title: 't' });

// пользователь: оригинал RU + английская версия
const u1 = storage.saveMessageWithVersions(
  {
    id: 'u1',
    conversationId: conv.id,
    role: 'user',
    agentId: null,
    modelExternalId: null,
    requestId: 'r1',
    sessionId: null,
    status: 'completed',
    errorJson: null,
    tokensInput: null,
    tokensOutput: null,
    costMicros: null
  },
  [{ kind: 'original', text: 'привет, расскажи про проект', language: 'ru' }]
);
storage.addMessageVersion(u1.id, {
  kind: 'english',
  text: 'hi, tell me about the project',
  language: 'en',
  translationStatus: 'done',
  translationProvider: 'fake'
});

// агент: оригинал EN + русский UI-перевод (он НЕ должен попасть в контекст)
const a1 = storage.saveMessageWithVersions(
  {
    id: 'a1',
    conversationId: conv.id,
    role: 'assistant',
    agentId: 'kimi',
    modelExternalId: 'm',
    requestId: 'r1',
    sessionId: 's1',
    status: 'completed',
    errorJson: null,
    tokensInput: null,
    tokensOutput: null,
    costMicros: null
  },
  [{ kind: 'original', text: 'This project is a test automation framework.', language: 'en' }]
);
storage.addMessageVersion(a1.id, {
  kind: 'translation',
  text: 'Этот проект — фреймворк автотестов.',
  language: 'ru',
  translationStatus: 'done',
  translationProvider: 'fake'
});

// вызываем приватный метод напрямую — это спайк-проверка внутреннего контракта
const build = (rm as unknown as { buildHistoryContext(c: string, e: string): string | null })
  .buildHistoryContext;

let failures = 0;
const check = (name: string, ok: boolean) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  if (!ok) failures++;
};

const ctx = build.call(rm, conv.id, 'exclude-none');
check('контекст построен', ctx !== null);
check('EN-версия пользователя в контексте', ctx!.includes('hi, tell me about the project'));
check('RU-оригинал пользователя не дублируется', !ctx!.includes('расскажи про проект'));
check(
  'EN-оригинал ответа в контексте',
  ctx!.includes('This project is a test automation framework.')
);
check('RU-перевод ответа НЕ попал в контекст', !ctx!.includes('фреймворк автотестов'));

// усечение: забиваем историю длинными сообщениями
for (let i = 0; i < 12; i++) {
  storage.saveMessageWithVersions(
    {
      id: `long-${i}`,
      conversationId: conv.id,
      role: 'user',
      agentId: null,
      modelExternalId: null,
      requestId: `rl-${i}`,
      sessionId: null,
      status: 'completed',
      errorJson: null,
      tokensInput: null,
      tokensOutput: null,
      costMicros: null
    },
    [{ kind: 'original', text: 'x'.repeat(900), language: 'en' }]
  );
}
const ctx2 = build.call(rm, conv.id, 'exclude-none');
check('маркер усечения при переполнении', ctx2!.includes('truncated'));

console.log(failures === 0 ? '\nИТОГ: все проверки прошли' : `\nИТОГ: провалов ${failures}`);
process.exit(failures === 0 ? 0 : 1);
