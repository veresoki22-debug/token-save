// ST-103: проверка OpenCodeAdapter на реальном opencode CLI + контрактные проверки.
// Запуск: npx tsx spikes/st103-opencode-adapter.ts
import { OpenCodeAdapter } from '../src/main/modules/agents/opencode-adapter';
import { runContractChecks, formatCheckResults } from '../src/main/modules/agents/contract-checks';

const adapter = new OpenCodeAdapter({ timeoutMs: 120_000 });

console.log('--- checkConnection ---');
console.log(await adapter.checkConnection());

console.log('--- listModels (первые 3) ---');
const models = await adapter.listModels();
console.log(models.slice(0, 3), `всего: ${models.length}`);

console.log('--- реальный запрос ---');
const model = models.find((m) => m.id.includes('free')) ?? models[0];
console.log('модель:', model.id);
const session = await adapter.startSession({ conversationId: 'spike', modelId: model.id });
const ids = {
  requestId: 'r1',
  conversationId: 'spike',
  sessionId: session.sessionId,
  messageId: 'm1'
};
let text = '';
for await (const event of adapter.sendMessage({ ...ids, text: 'Reply with exactly: ADAPTER_OK' })) {
  console.log(
    'event:',
    event.type,
    event.type === 'delta' ? JSON.stringify(event.text).slice(0, 60) : ''
  );
  if (event.type === 'delta') text += event.text;
}
console.log('полный текст:', JSON.stringify(text));
console.log(
  text.includes('ADAPTER_OK')
    ? 'OPENCODE ADAPTER SPIKE OK'
    : 'OPENCODE ADAPTER SPIKE: ответ не распознан'
);
await adapter.endSession(session.sessionId);

console.log('--- контрактные проверки ---');
const results = await runContractChecks(adapter);
console.log(formatCheckResults('OpenCodeAdapter', results));
process.exit(results.every((r) => r.ok) && text.includes('ADAPTER_OK') ? 0 : 1);
