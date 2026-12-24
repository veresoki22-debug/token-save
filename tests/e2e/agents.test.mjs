// E2E, блоки D/F: активность агента, OpenCode, смена агента, персистентность.
// Прогон: node --test tests/e2e/agents.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launchApp } from './app.mjs';

let app;
const CYRILLIC = /[А-Яа-яЁё]/;

before(async () => {
  app = await launchApp();
  await app.toolbar.setTranslationEnabled(true);
});

after(async () => {
  await app.close();
});

test('F2: OpenCode — полный цикл: EN ↗, переведённый ответ, EN ↙', async () => {
  const picked = await app.toolbar.pickAgentModel('big-pickle');
  assert.ok(picked.ok, `не удалось выбрать OpenCode: ${JSON.stringify(picked)}`);
  await app.composer.send('Ответь одним предложением: что такое рекурсия?');
  assert.ok(await app.composer.waitCycle(120_000), 'запрос OpenCode не завершился');
  const sub = await app.messages.lastUserEnSub();
  assert.ok(sub && !CYRILLIC.test(sub), `EN ↗ отсутствует или не английский: ${sub}`);
  const last = await app.messages.lastAssistant();
  assert.ok(CYRILLIC.test(last.text), `ответ не переведён: ${last.text.slice(0, 120)}`);
  assert.ok(last.enSub, 'нет EN ↙ с оригиналом');
});

test('D3: OpenCode — блок активности при работе с файлами', async () => {
  await app.composer.send('Перечисли файлы в текущей папке через инструмент. Одной строкой.');
  assert.ok(await app.composer.waitCycle(120_000), 'запрос не завершился');
  const last = await app.messages.lastAssistant();
  assert.ok(last.activity, 'нет блока активности у OpenCode');
  await app.messages.expandLastActivity();
  await app.cdp.delay(300);
  const items = await app.messages.activityItems();
  assert.ok(items.length > 0, 'список действий пуст');
});

test('D1: Kimi — активность видна во время работы и после', async () => {
  const picked = await app.toolbar.pickAgentModel('k3');
  assert.ok(picked.ok, `не удалось выбрать Kimi: ${JSON.stringify(picked)}`);
  await app.composer.send(
    'Используй инструменты: посмотри список файлов текущей папки и скажи сколько их. Кратко.'
  );
  // активность должна появиться до завершения запроса
  const appearedDuring = await app.cdp.waitFor(
    `!![...document.querySelectorAll('.message-assistant .activity-summary')].at(-1)`,
    90_000
  );
  // запрос мог завершиться во время ожидания активности — ждём состояние покоя
  await app.composer.waitIdle(120_000);
  const last = await app.messages.lastAssistant();
  assert.ok(appearedDuring, 'блок активности не появился во время работы');
  assert.ok(last.activity, 'нет блока активности у Kimi');
  assert.ok(last.text.length > 0, 'ответ пуст — запрос не выполнялся');
  await app.messages.expandLastActivity();
  await app.cdp.delay(300);
  const items = await app.messages.activityItems();
  assert.ok(items.length > 0, 'список действий пуст');
});

test('F3: смена агента в том же диалоге — контекст сохраняется (P1)', async () => {
  // Кодовое слово латиницей: проверка не зависит от перевода
  await app.composer.send('Запомни кодовое слово BARHAN2026. Ответь: запомнил');
  assert.ok(await app.composer.waitCycle(), 'запрос Kimi не завершился');
  // Переключаемся на OpenCode и спрашиваем то же слово
  const picked = await app.toolbar.pickAgentModel('big-pickle');
  assert.ok(picked.ok, 'не удалось переключиться на OpenCode');
  await app.composer.send('Какое кодовое слово я просил запомнить? Ответь одним словом.');
  assert.ok(await app.composer.waitCycle(120_000), 'запрос OpenCode не завершился');
  const last = await app.messages.lastAssistant();
  assert.ok(
    /BARHAN2026/i.test(last.text + (last.enSub ?? '')),
    `контекст потерян при смене агента: ${last.text.slice(0, 150)}`
  );
  assert.ok((await app.messages.count()) >= 4, 'сообщения потерялись из UI');
  // вернуть Kimi для следующих прогонов
  await app.toolbar.pickAgentModel('k3');
});

test('F5: перезапуск — агент, модель, папка и перевод восстанавливаются', async () => {
  const before_ = {
    agent: await app.toolbar.selectedAgentModel(),
    workdir: await app.toolbar.workdirButton(),
    lang: await app.toolbar.langButton()
  };
  await app.close();
  app = await launchApp();
  assert.equal(
    await app.toolbar.selectedAgentModel(),
    before_.agent,
    'агент/модель не восстановлены'
  );
  assert.equal(await app.toolbar.workdirButton(), before_.workdir, 'папка не восстановлена');
  assert.equal(await app.toolbar.langButton(), before_.lang, 'настройки перевода не восстановлены');
});
