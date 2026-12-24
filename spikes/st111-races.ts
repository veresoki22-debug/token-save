// ST-111: гонки и дубли запросов.
// 1) Два send подряд в одном диалоге — второй отклоняется, дублей сообщений нет.
// 2) Отмена посреди стрима — финальный статус 'cancelled', не 'completed'.
import { openDatabase } from '../src/main/modules/storage/database';
import { runMigrations } from '../src/main/modules/storage/migrations';
import { Storage } from '../src/main/modules/storage/repositories';
import { RequestManager } from '../src/main/request-manager';
import { TranslationService } from '../src/main/modules/translation/service';
import type { TranslationProvider } from '../src/main/modules/translation/provider';

const db = openDatabase(':memory:');
runMigrations(db);
const storage = new Storage(db);
storage.setSetting('translation.enabled', 'false');

const fakeProvider: TranslationProvider = {
  id: 'fake',
  name: 'Fake',
  translate: async (text) => ({ text, detectedLanguage: null })
};

interface StatusEvent {
  requestId: string;
  status: string;
  message?: string;
}
const statuses: StatusEvent[] = [];
const rm = new RequestManager(storage, new TranslationService(fakeProvider), (channel, payload) => {
  if (channel === 'request:status') statuses.push(payload as StatusEvent);
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures++;
};

// --- 1) двойная отправка ---
const conv1 = storage.createConversation({ title: 'race' });
const params = {
  agentId: 'mock',
  modelId: 'mock/fast',
  conversationId: conv1.id,
  text: 'hello',
  workingDirectory: process.cwd()
};
const first = await rm.send(params);
const second = await rm.send(params); // дубль: тот же диалог, запрос ещё выполняется

const rejected = statuses.find((s) => s.requestId === second.requestId && s.status === 'error');
check('второй send отклонён с ошибкой', Boolean(rejected), rejected?.message);

// ждём завершения первого
await sleep(1500);
const msgs1 = storage.listMessages(conv1.id);
const users = msgs1.filter((m) => m.role === 'user');
check('дубля user-сообщения нет', users.length === 1, `users=${users.length}`);
const assistants = msgs1.filter((m) => m.role === 'assistant');
check('ассистент один', assistants.length === 1, `assistants=${assistants.length}`);
check('первый завершён успешно', assistants[0]?.status === 'completed', assistants[0]?.status);

// --- 2) отмена посреди стрима ---
const conv2 = storage.createConversation({ title: 'cancel' });
const req = await rm.send({ ...params, conversationId: conv2.id });
await sleep(150); // стрим идёт (mock шлёт слова каждые 30мс)
await rm.cancel(req.requestId);
await sleep(800); // даём execute дойти до конца

const msgs2 = storage.listMessages(conv2.id);
const cancelledAssistant = msgs2.find((m) => m.role === 'assistant');
check(
  'после отмены статус cancelled, не completed',
  cancelledAssistant?.status === 'cancelled',
  cancelledAssistant?.status
);
const statusSeq = statuses.filter((s) => s.requestId === req.requestId).map((s) => s.status);
const lastCancelIdx = statusSeq.lastIndexOf('cancelled');
const completedAfterCancel = statusSeq.indexOf('completed', lastCancelIdx) !== -1;
check('completed после cancelled не приходит', !completedAfterCancel, statusSeq.join(' → '));

// после отмены диалог снова доступен для отправки (T111-03 не должен заклинивать)
const third = await rm.send({ ...params, conversationId: conv2.id });
await sleep(1500);
const msgs3 = storage.listMessages(conv2.id);
const thirdAssistant = msgs3.filter((m) => m.role === 'assistant')[1];
check(
  'после отмены новый запрос работает',
  thirdAssistant?.status === 'completed',
  `req=${third.requestId !== req.requestId}, status=${thirdAssistant?.status}`
);

console.log(failures === 0 ? '\nИТОГ: все проверки прошли' : `\nИТОГ: провалов ${failures}`);
process.exit(failures === 0 ? 0 : 1);
