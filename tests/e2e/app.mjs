// Page-object живого окна приложения для E2E-тестов.
// Запускает Electron с CDP и даёт семантический доступ к элементам:
//   app.composer.send('привет'), app.messages.last(), app.toolbar.pickAgent('Kimi') …
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { connect } from '../../tools/e2e-cdp.mjs';

const CDP_PORT = 9222;
const electronBin = createRequire(import.meta.url)('electron'); // путь к electron.exe

export async function launchApp() {
  // Запуск напрямую, без npx-обёртки: процесс убивается целиком при close()
  const proc = spawn(electronBin, ['out/main/index.js', `--remote-debugging-port=${CDP_PORT}`], {
    stdio: 'ignore'
  });
  const cdp = await connect(CDP_PORT, 20_000);
  // IPC-хендлеры регистрируются на did-finish-load — ждём полной загрузки,
  // иначе первые вызовы window.uac.* падают с «No handler registered»
  await cdp.waitFor(
    `document.readyState === 'complete' && typeof window.uac !== 'undefined'`,
    15_000
  );
  await delay(1000);
  return new AppPage(proc, cdp);
}

class AppPage {
  constructor(proc, cdp) {
    this.proc = proc;
    this.cdp = cdp;
    this.composer = new Composer(cdp);
    this.messages = new Messages(cdp);
    this.toolbar = new Toolbar(cdp);
    this.stage = new Stage(cdp);
  }

  async close() {
    this.cdp.close();
    this.proc.kill('SIGTERM');
    await delay(500);
  }
}

class Composer {
  constructor(cdp) {
    this.cdp = cdp;
  }
  async type(text) {
    return this.cdp.setValue('.composer-input', text);
  }
  async sendEnabled() {
    return this.cdp.evl(
      `(() => { const b = [...document.querySelectorAll('.toolbar-button.send')]
        .find(x => x.innerText.includes('Отправить')); return b ? !b.disabled : null; })()`
    );
  }
  async stopVisible() {
    return this.cdp.evl(
      `[...document.querySelectorAll('.toolbar-button.send')].some(x => x.innerText.includes('Стоп'))`
    );
  }
  async send(text) {
    await this.type(text);
    await this.cdp.pressEnter('.composer-input');
  }
  async stop() {
    await this.cdp.evl(
      `[...document.querySelectorAll('.toolbar-button.send')].find(x => x.innerText.includes('Стоп'))?.click()`
    );
  }
  /** Ждать старта запроса (появилась кнопка «Стоп»). */
  async waitStart(timeoutMs = 15_000) {
    return this.cdp.waitFor(
      `[...document.querySelectorAll('.toolbar-button.send')].some(x => x.innerText.includes('Стоп'))`,
      timeoutMs,
      200
    );
  }
  /** Ждать завершения активного запроса (кнопка снова «Отправить»). */
  async waitIdle(timeoutMs = 120_000) {
    return this.cdp.waitFor(
      `[...document.querySelectorAll('.toolbar-button.send')].some(x => x.innerText.includes('Отправить'))`,
      timeoutMs,
      500
    );
  }
  /** Полный цикл: старт → завершение. Без этого waitIdle может сработать до старта. */
  async waitCycle(idleTimeoutMs = 120_000) {
    const started = await this.waitStart();
    if (!started) return false;
    return this.waitIdle(idleTimeoutMs);
  }
  async placeholder() {
    return this.cdp.evl(`document.querySelector('.composer-input')?.placeholder ?? null`);
  }
  /** Панель редактирования английской версии (EN ⤳). */
  async openEnPanel() {
    await this.cdp.evl(
      `[...document.querySelectorAll('.toolbar-button')].find(x => x.innerText.includes('EN ⤳'))?.click()`
    );
    await this.cdp.waitFor(`!!document.querySelector('.en-panel')`, 5000);
    // ждём окончания перевода черновика
    await this.cdp.waitFor(`!document.querySelector('.en-panel-loading')`, 30_000);
  }
  async enPanelText() {
    return this.cdp.evl(`document.querySelector('.en-panel-text')?.value ?? null`);
  }
  async setEnPanelText(text) {
    return this.cdp.setValue('.en-panel-text', text);
  }
  async enPanelEditedMark() {
    return this.cdp.evl(
      `(document.querySelector('.en-panel-header')?.innerText ?? '').includes('изменена вручную')`
    );
  }
  async translationOffHint() {
    return this.cdp.text('.translation-off-hint');
  }
}

class Messages {
  constructor(cdp) {
    this.cdp = cdp;
  }
  async count() {
    return this.cdp.evl(`document.querySelectorAll('.message').length`);
  }
  async last() {
    return this.cdp.evl(
      `document.querySelector('.messages .message:last-of-type')?.innerText ?? null`
    );
  }
  async lastUserEnSub() {
    return this.cdp.evl(
      `(() => { const users = [...document.querySelectorAll('.message-user')];
        const last = users.at(-1); if (!last) return null;
        return last.querySelector('.translation-sub')?.innerText ?? null; })()`
    );
  }
  async lastAssistant() {
    return this.cdp.evl(
      `(() => { const list = [...document.querySelectorAll('.message-assistant')];
        const m = list.at(-1); if (!m) return null;
        return {
          text: m.querySelector('.message-bubble')?.innerText ?? '',
          enSub: m.querySelector('.translation-sub')?.innerText ?? null,
          activity: m.querySelector('.activity-summary')?.innerText ?? null,
          streaming: !!m.querySelector('.message-cursor')
        }; })()`
    );
  }
  async expandLastEnSub() {
    return this.cdp.evl(
      `(() => { const subs = [...document.querySelectorAll('.message-assistant .translation-sub-toggle')];
        const t = subs.at(-1); if (!t) return false; t.click(); return true; })()`
    );
  }
  async expandLastActivity() {
    return this.cdp.evl(
      `(() => { const blocks = [...document.querySelectorAll('.activity-summary')];
        const b = blocks.at(-1); if (!b) return false; b.click(); return true; })()`
    );
  }
  async activityItems() {
    return this.cdp.evl(
      `[...document.querySelectorAll('.activity-item-head')].map(e => e.innerText)`
    );
  }
}

class Toolbar {
  constructor(cdp) {
    this.cdp = cdp;
  }
  async workdirButton() {
    return this.cdp.text('.toolbar-button.workdir');
  }
  async langButton() {
    return this.cdp.evl(
      `[...document.querySelectorAll('.lang-menu > .toolbar-button')].map(e => e.innerText)[0] ?? null`
    );
  }
  async openLangMenu() {
    return this.cdp.click('.lang-menu > .toolbar-button');
  }
  async langMenuOpen() {
    return this.cdp.evl(`!!document.querySelector('.lang-menu-popover')`);
  }
  async setTranslationEnabled(enabled) {
    // меню закрывается по mousedown вне него — гарантированно начинаем с закрытого
    await this.closeLangMenu();
    await this.openLangMenu();
    await this.cdp.evl(
      `(() => { const cb = document.querySelector('.lang-menu-toggle input');
        if (cb && cb.checked !== ${enabled}) cb.click(); return true; })()`
    );
    await this.closeLangMenu();
  }
  async closeLangMenu() {
    await this.cdp.evl(
      `document.querySelector('.messages')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`
    );
    await this.cdp.delay(200);
  }
  async pickLanguage(id) {
    await this.openLangMenu();
    return this.cdp.evl(
      `(() => { const items = [...document.querySelectorAll('.lang-menu-item')];
        const el = items.find(x => x.innerText.trim() === ${JSON.stringify(id)});
        if (!el) return false; el.click(); return true; })()`
    );
  }
  async mcpDisabled() {
    return this.cdp.evl(
      `[...document.querySelectorAll('.toolbar-button')].find(b => b.innerText === 'MCP')?.disabled ?? null`
    );
  }
  async micDisabled() {
    return this.cdp.evl(
      `[...document.querySelectorAll('.toolbar-button')].find(b => b.innerText.includes('🎤'))?.disabled ?? null`
    );
  }
  async selectedAgentModel() {
    return this.cdp.text('.picker > .toolbar-button');
  }
  /** Открыть пикер и выбрать модель по подстроке id (например 'k3-256k' или 'big-pickle'). */
  async pickAgentModel(modelIdSubstring) {
    await this.cdp.click('.picker > .toolbar-button');
    const opened = await this.cdp.waitFor(`!!document.querySelector('.picker-popover')`, 5000);
    if (!opened) return { ok: false, reason: 'пикер не открылся' };
    // ждём появления ИМЕННО нужной модели — списки приходят от CLI асинхронно,
    // локальные (Mock) появляются раньше внешних
    const found = await this.cdp.waitFor(
      `[...document.querySelectorAll('.picker-item')].some(x => x.innerText.includes(${JSON.stringify(modelIdSubstring)}))`,
      30_000
    );
    if (!found) {
      const available = await this.cdp.evl(
        `[...document.querySelectorAll('.picker-item')].map(x => x.innerText.replace(/\\n/g, ' '))`
      );
      await this.cdp.click('.picker > .toolbar-button'); // закрыть
      return { ok: false, reason: 'модель не найдена', available };
    }
    await this.cdp.evl(
      `(() => { const items = [...document.querySelectorAll('.picker-item')];
        const el = items.find(x => x.innerText.includes(${JSON.stringify(modelIdSubstring)}));
        if (!el) return false; el.click(); return true; })()`
    );
    return { ok: true, label: await this.selectedAgentModel() };
  }
  async agentGroups() {
    await this.cdp.click('.picker > .toolbar-button');
    await this.cdp.waitFor(`!!document.querySelector('.picker-popover')`, 5000);
    await this.cdp.delay(1500);
    const groups = await this.cdp.evl(
      `[...document.querySelectorAll('.picker-group-title')].map(x => x.innerText)`
    );
    await this.cdp.click('.picker > .toolbar-button'); // закрыть
    return groups;
  }
}

class Stage {
  constructor(cdp) {
    this.cdp = cdp;
  }
  async label() {
    return this.cdp.text('.stage-indicator');
  }
  async waitLabel(fragment, timeoutMs = 15_000) {
    return this.cdp.waitFor(
      `(document.querySelector('.stage-indicator')?.innerText ?? '').includes(${JSON.stringify(fragment)})`,
      timeoutMs
    );
  }
}
