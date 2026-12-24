// E2E, блок A: каркас окна и все кнопки UI (без обращения к агентам).
// Прогон: node --test tests/e2e/ui-buttons.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launchApp } from './app.mjs';

let app;

before(async () => {
  app = await launchApp();
});

after(async () => {
  await app.close();
});

test('A1: окно показывает 4 области: сайдбар, сообщения, composer, статус-бар', async () => {
  const areas = await app.cdp.evl(`({
    sidebar: !!document.querySelector('.sidebar'),
    messages: !!document.querySelector('.messages, .chat-area'),
    composer: !!document.querySelector('.composer'),
    statusBar: !!document.querySelector('.status-bar')
  })`);
  assert.deepEqual(areas, {
    sidebar: true,
    messages: true,
    composer: true,
    statusBar: true
  });
});

test('A2: «Отправить» заблокирована при пустом поле ввода', async () => {
  await app.composer.type('');
  assert.equal(await app.composer.sendEnabled(), false);
});

test('A3: выбранная рабочая папка видна на кнопке 📁', async () => {
  const label = await app.toolbar.workdirButton();
  assert.ok(label, 'кнопка папки существует');
  assert.ok(label.includes('📁'), `ожидали 📁 в подписи, получили: ${label}`);
  // папка была выбрана при ручных прогонах и сохранена в настройках
  assert.ok(!label.includes('Папка проекта…'), `папка не выбрана: ${label}`);
});

test('A4: кнопка MCP недоступна (фича ST-302 ещё не реализована)', async () => {
  assert.equal(await app.toolbar.mcpDisabled(), true);
});

test('A5: кнопка микрофона недоступна (фича ST-401 ещё не реализована)', async () => {
  assert.equal(await app.toolbar.micDisabled(), true);
});

test('A7: меню перевода открывается и закрывается по клику вне', async () => {
  await app.toolbar.openLangMenu();
  assert.equal(await app.toolbar.langMenuOpen(), true, 'меню должно открыться');
  await app.cdp.evl(
    `document.querySelector('.messages')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`
  );
  await app.cdp.delay(300);
  assert.equal(await app.toolbar.langMenuOpen(), false, 'меню должно закрыться');
});

test('A7b: в меню перевода есть выключатель и список языков', async () => {
  await app.toolbar.openLangMenu();
  const content = await app.cdp.evl(`({
    toggle: !!document.querySelector('.lang-menu-toggle input'),
    languages: [...document.querySelectorAll('.lang-menu-item')].map(x => x.innerText.trim())
  })`);
  assert.equal(content.toggle, true, 'нет чекбокса включения перевода');
  assert.ok(content.languages.length >= 4, `мало языков: ${content.languages}`);
  await app.cdp.evl(
    `document.querySelector('.messages')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`
  );
});

test('A8: «EN ⤳» недоступна при пустом поле и доступна при тексте', async () => {
  const state = async () =>
    app.cdp.evl(`(() => { const b = [...document.querySelectorAll('.toolbar-button')]
      .find(x => x.innerText.includes('EN ⤳')); return b ? { found: true, disabled: b.disabled } : { found: false }; })()`);
  await app.composer.type('');
  const empty = await state();
  if (empty.found) assert.equal(empty.disabled, true, 'при пустом поле должна быть disabled');
  await app.composer.type('проверка');
  const filled = await state();
  assert.equal(filled.found, true, 'кнопка EN ⤳ должна быть видна при включённом переводе');
  assert.equal(filled.disabled, false, 'при тексте должна быть доступна');
  await app.composer.type('');
});

test('A9: сайдбар ресайзится перетаскиванием в пределах 200–480px', async () => {
  const width = async () =>
    app.cdp.evl(`document.querySelector('.sidebar')?.getBoundingClientRect().width ?? null`);
  const before = await width();
  assert.ok(before !== null && before >= 200 && before <= 480, `стартовая ширина: ${before}`);

  // реальный драг за разделитель через CDP-мышь
  const resizer = await app.cdp.evl(
    `(() => { const r = document.querySelector('.sidebar-resizer')?.getBoundingClientRect();
      return r ? { x: r.x + r.width / 2, y: r.y + 100 } : null; })()`
  );
  assert.ok(resizer, 'разделитель не найден');
  await app.cdp.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: resizer.x,
    y: resizer.y,
    button: 'left',
    clickCount: 1
  });
  await app.cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: resizer.x + 120,
    y: resizer.y,
    button: 'left'
  });
  await app.cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: resizer.x + 120,
    y: resizer.y,
    button: 'left',
    clickCount: 1
  });
  await app.cdp.delay(300);

  const after = await width();
  assert.ok(after > before + 50, `ширина не увеличилась: было ${before}, стало ${after}`);
  assert.ok(after <= 480, `ширина за пределом: ${after}`);

  // драг далеко влево — ширина должна упереться в минимум 200
  const resizer2 = await app.cdp.evl(
    `(() => { const r = document.querySelector('.sidebar-resizer')?.getBoundingClientRect();
      return r ? { x: r.x + r.width / 2, y: r.y + 100 } : null; })()`
  );
  await app.cdp.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: resizer2.x,
    y: resizer2.y,
    button: 'left',
    clickCount: 1
  });
  await app.cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: 5,
    y: resizer2.y,
    button: 'left'
  });
  await app.cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: 5,
    y: resizer2.y,
    button: 'left',
    clickCount: 1
  });
  await app.cdp.delay(300);
  assert.equal(await width(), 200, 'минимум должен быть 200px');
});

test('A10: статус-бар не показывает выдуманные лимиты', async () => {
  const bar = await app.cdp.text('.status-bar');
  assert.ok(bar, 'статус-бар есть');
  assert.ok(!/\d+\s*\/\s*\d+/.test(bar ?? ''), `похоже на выдуманные лимиты: ${bar}`);
});
