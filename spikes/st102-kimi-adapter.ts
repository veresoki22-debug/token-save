// ST-102: проверка KimiAdapter на реальном kimi CLI + контрактные проверки.
// Запуск: npx tsx spikes/st102-kimi-adapter.ts
import { KimiAdapter } from '../src/main/modules/agents/kimi-adapter';
import { runContractChecks, formatCheckResults } from '../src/main/modules/agents/contract-checks';

const adapter = new KimiAdapter({ timeoutMs: 120_000 });

console.log('--- checkConnection ---');
const conn = await adapter.checkConnection();
console.log(conn);

console.log('--- listModels (первые 3) ---');
const models = await adapter.listModels();
console.log(models.slice(0, 3), `всего: ${models.length}`);

console.log('--- реальный запрос ---');
const session = await adapter.startSession({ conversationId: 'spike', modelId: '' });
const ids = {
  requestId: 'r1',
  conversationId: 'spike',
  sessionId: session.sessionId,
  messageId: 'm1'
};
let text = '';
for await (const event of adapter.sendMessage({ ...ids, text: 'Reply with exactly: ADAPTER_OK' })) {
  if (event.type === 'delta') text += event.text;
  console.log(
    'event:',
    event.type,
    event.type === 'delta' ? JSON.stringify(event.text).slice(0, 60) : ''
  );
}
console.log('полный текст:', JSON.stringify(text));
console.log(
  text.includes('ADAPTER_OK') ? 'KIMI ADAPTER SPIKE OK' : 'KIMI ADAPTER SPIKE: ответ не распознан'
);
await adapter.endSession(session.sessionId);

console.log('--- контрактные проверки ---');
const results = await runContractChecks(adapter);
console.log(formatCheckResults('KimiAdapter', results));
process.exit(results.every((r) => r.ok) && text.includes('ADAPTER_OK') ? 0 : 1);
