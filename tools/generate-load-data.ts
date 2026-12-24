// Генератор нагрузочных данных (T005-08): ≥1000 диалогов, ≥1000 сообщений в одном диалоге.
// Запуск: npm run generate:load-data [-- --db <path>]
import { randomUUID } from 'node:crypto';
import { openDatabase, Storage } from '../src/main/modules/storage';

const args = process.argv.slice(2);
const dbIndex = args.indexOf('--db');
const dbPath = dbIndex >= 0 ? args[dbIndex + 1] : 'load-data.db';

const CONVERSATIONS = 1000;
const MESSAGES_IN_BIG = 1000;
const MESSAGES_IN_SMALL = 3;

const CODE_SAMPLE = [
  '```ts',
  'export function translate(text: string): string {',
  '  return text.trim();',
  '}',
  '```',
  '',
  'Команда: `npm run build`, путь: `src/main/index.ts`, URL: https://example.com',
  '```diff',
  '- old line',
  '+ new line',
  '```'
].join('\n');

function buildText(i: number): string {
  return `Сообщение ${i}: обычный текст для нагрузочной проверки.\n${CODE_SAMPLE}`;
}

const storage = new Storage(openDatabase(dbPath));

storage.upsertAgent({
  id: 'load-agent',
  name: 'Load Agent',
  adapterType: 'mock',
  capabilitiesJson: '{}'
});
const connection = storage.createConnection({
  id: randomUUID(),
  agentId: 'load-agent',
  name: 'Load connection',
  secretRef: null,
  baseUrl: null,
  defaultModelId: null,
  workingDirectory: null,
  requestParamsJson: null,
  timeoutMs: null
});
storage.upsertModel({
  id: randomUUID(),
  connectionId: connection.id,
  externalId: 'load-model',
  displayName: 'Load Model',
  source: 'manual',
  capabilitiesJson: null,
  contextWindow: null,
  isAvailable: true
});

console.time('generate');

let totalMessages = 0;
for (let c = 0; c < CONVERSATIONS; c++) {
  const conversation = storage.createConversation({
    title: `Нагрузочный диалог ${c + 1}`,
    connectionId: connection.id,
    agentId: 'load-agent'
  });
  const messageCount = c === 0 ? MESSAGES_IN_BIG : MESSAGES_IN_SMALL;
  for (let m = 0; m < messageCount; m++) {
    const isUser = m % 2 === 0;
    storage.saveMessageWithVersions(
      {
        id: randomUUID(),
        conversationId: conversation.id,
        role: isUser ? 'user' : 'assistant',
        agentId: 'load-agent',
        modelExternalId: 'load-model',
        requestId: `req-${c}-${m}`,
        sessionId: `sess-${c}`,
        status: 'completed',
        errorJson: null,
        tokensInput: 100,
        tokensOutput: 200,
        costMicros: null,
        attachmentsJson: '[]',
        viaVoice: false
      },
      [
        { kind: 'original', text: buildText(m), language: 'ru' },
        {
          kind: 'english',
          text: `Message ${m}: load check text.`,
          language: 'en',
          translationStatus: 'done'
        }
      ]
    );
    totalMessages++;
  }
  if ((c + 1) % 100 === 0) {
    console.log(`${c + 1}/${CONVERSATIONS} диалогов`);
  }
}

console.timeEnd('generate');
console.log(`Готово: ${CONVERSATIONS} диалогов, ${totalMessages} сообщений, БД: ${dbPath}`);
storage.close();
