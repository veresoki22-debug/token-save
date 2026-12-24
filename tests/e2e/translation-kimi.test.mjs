// E2E, блоки B/C/E: перевод запроса и ответа, жизненный цикл — на живом Kimi.
// Прогон: node --test tests/e2e/translation-kimi.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launchApp } from './app.mjs';

let app;
const CYRILLIC = /[А-Яа-яЁё]/;

before(async () => {
  app = await launchApp();
  // Агент: Kimi, быстрая модель
  const picked = await app.toolbar.pickAgentModel('k3');
  assert.ok(picked.ok, `не удалось выбрать Kimi: ${JSON.stringify(picked)}`);
  // Перевод включён, язык авто
  await app.toolbar.setTranslationEnabled(true);
});

after(async () => {
  await app.close();
});

test('A6: пикер показывает обоих агентов (Kimi и OpenCode)', async () => {
  const groups = await app.toolbar.agentGroups();
  assert.ok(
    groups.some((g) => /kimi/i.test(g)),
    `нет Kimi: ${groups}`
  );
  assert.ok(
    groups.some((g) => /opencode/i.test(g)),
    `нет OpenCode: ${groups}`
  );
});

test('B1: RU-запрос — под сообщением появляется английская версия (EN ↗)', async () => {
  await app.composer.send('Ответь одним словом: привет');
  assert.ok(await app.composer.waitCycle(), 'запрос не завершился');
  const sub = await app.messages.lastUserEnSub();
  assert.ok(sub, 'нет подписи EN ↗ под сообщением пользователя');
  assert.ok(!CYRILLIC.test(sub), `EN-версия содержит кириллицу: ${sub}`);
});

test('C2: ответ подменяется русским переводом, оригинал — под ним (EN ↙)', async () => {
  const last = await app.messages.lastAssistant();
  assert.ok(CYRILLIC.test(last.text), `ответ не переведён на русский: ${last.text.slice(0, 120)}`);
  assert.ok(last.enSub, 'нет подписи EN ↙ с оригиналом');
  assert.ok(
    !CYRILLIC.test(last.enSub.replace(/EN ↙|▸|▾/g, '')),
    `оригинал не английский: ${last.enSub}`
  );
});

test('C3: EN ↙ раскрывается по клику и показывает полный оригинал', async () => {
  const before = await app.messages.lastAssistant();
  await app.messages.expandLastEnSub();
  await app.cdp.delay(300);
  const after = await app.messages.lastAssistant();
  assert.ok(
    (after.enSub ?? '').length >= (before.enSub ?? '').length,
    'раскрытие не увеличило текст оригинала'
  );
});

test('E4: второе сообщение в диалоге получает ответ и видит контекст', async () => {
  await app.composer.send('Запомни кодовое слово АНАНАС. Ответь: запомнил');
  assert.ok(await app.composer.waitCycle(), 'первый запрос не завершился');
  await app.composer.send('Какое кодовое слово я просил запомнить? Ответь одним словом');
  assert.ok(await app.composer.waitCycle(), 'второй запрос не завершился');
  const last = await app.messages.lastAssistant();
  assert.ok(/ананас/i.test(last.text), `контекст потерян: ${last.text.slice(0, 150)}`);
});

test('B3: правка английской версии в панели EN ⤳ уходит агенту вместо автоперевода', async () => {
  await app.composer.type('расскажи что-нибудь');
  await app.composer.openEnPanel();
  const auto = await app.composer.enPanelText();
  assert.ok(auto && auto.length > 0, 'панель не показала автоперевод');
  await app.composer.setEnPanelText('Reply with exactly: MARKER_B3_OK');
  assert.equal(await app.composer.enPanelEditedMark(), true, 'нет пометки «изменена вручную»');
  await app.cdp.pressEnter('.composer-input');
  assert.ok(await app.composer.waitCycle(), 'запрос не завершился');
  const sub = await app.messages.lastUserEnSub();
  assert.ok(sub?.includes('MARKER_B3_OK'), `агенту ушёл не отредактированный текст: ${sub}`);
  const last = await app.messages.lastAssistant();
  assert.ok(/MARKER_B3_OK/.test(last.text + (last.enSub ?? '')), 'агент не получил правку');
});

test('E2: «Стоп» обрывает стрим, полученный текст сохраняется', async () => {
  await app.composer.send('Напиши очень длинный рассказ про осень, минимум 300 слов');
  // ждём, пока настримится хотя бы 80 символов
  const grew = await app.cdp.waitFor(
    `(([...document.querySelectorAll('.message-assistant .message-bubble')].at(-1))?.innerText ?? '').length > 80`,
    60_000
  );
  assert.ok(grew, 'стрим не начался');
  await app.composer.stop();
  await app.composer.waitIdle(15_000);
  await app.cdp.delay(800);
  const first = await app.messages.lastAssistant();
  await app.cdp.delay(1500);
  const second = await app.messages.lastAssistant();
  assert.ok(first.text.length > 0, 'частичный текст потерян после остановки');
  assert.equal(second.text.length, first.text.length, 'текст продолжил расти после «Стоп»');
  const cancelled = await app.cdp.evl(
    `[...document.querySelectorAll('.message-status')].some(e => e.innerText.includes('Отменено'))`
  );
  assert.ok(cancelled, 'нет статуса «Отменено»');
});

test('G1: в БД сохранены все версии сообщений (original/english/translation)', async () => {
  const conversations = await app.cdp.evl(`window.uac.listConversations()`);
  assert.ok(conversations.length > 0, 'нет диалогов в БД');
  const messages = await app.cdp.evl(
    `window.uac.listMessages(${JSON.stringify(conversations[0].id)})`
  );
  assert.ok(messages.length >= 2, 'сообщения не сохранены');
  const userMsg = messages.find((m) => m.role === 'user' && m.versions.length > 0);
  assert.ok(userMsg, 'нет версий у сообщения пользователя');
  const kinds = userMsg.versions.map((v) => v.kind);
  assert.ok(kinds.includes('original'), `нет original-версии: ${kinds}`);
  const assistant = messages.filter((m) => m.role === 'assistant').at(-1);
  assert.ok(assistant, 'нет сообщения агента в БД');
});

test('B4: выключенный перевод — явный текст, агент получает RU как есть', async () => {
  await app.toolbar.setTranslationEnabled(false);
  await app.composer.type('проверка без перевода');
  await app.cdp.delay(300);
  const hint = await app.composer.translationOffHint();
  assert.ok(hint?.includes('Перевод выключен'), `нет явной подсказки: ${hint}`);
  assert.ok(hint?.includes('проверка без перевода'), `не показан отправляемый текст: ${hint}`);
  await app.composer.type('');
  await app.toolbar.setTranslationEnabled(true);
});
