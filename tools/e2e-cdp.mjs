// Минимальный CDP-драйвер для живого окна Electron (без фреймворков).
// Запуск окна: npx electron out/main/index.js --remote-debugging-port=9222
import { setTimeout as delay } from 'node:timers/promises';

export async function connect(port = 9222, timeoutMs = 15_000) {
  const started = Date.now();
  let target = null;
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json`);
      const list = await res.json();
      target = list.find((t) => t.type === 'page' && t.url.includes('index.html'));
      if (target) break;
    } catch {
      // окно ещё не поднялось
    }
    await delay(500);
  }
  if (!target) throw new Error('CDP: страница приложения не найдена');

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });

  let seq = 0;
  const pending = new Map();
  ws.onmessage = (msg) => {
    const data = JSON.parse(msg.data);
    if (data.id && pending.has(data.id)) {
      const { resolve, reject } = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) reject(new Error(data.error.message));
      else resolve(data.result);
    }
  };

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  await send('Runtime.enable');
  await send('Page.enable');

  /** Выполнить JS в странице, вернуть значение (awaitPromise поддержан). */
  const evl = async (expression) => {
    const result = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    if (result.exceptionDetails) {
      throw new Error(
        'evaluate failed: ' +
          (result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
      );
    }
    return result.result.value;
  };

  /** Ждать, пока JS-выражение не станет truthy. */
  const waitFor = async (expression, timeoutMs = 30_000, pollMs = 300) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (await evl(expression)) return true;
      await delay(pollMs);
    }
    return false;
  };

  const click = (selector) =>
    evl(`(() => { const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false; el.click(); return true; })()`);

  /** Установить значение React-controlled textarea/input. */
  const setValue = (selector, text) =>
    evl(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(text)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);

  const pressEnter = (selector) =>
    evl(`(() => { const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      return true; })()`);

  const text = (selector) =>
    evl(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? null`);

  const all = (selector) =>
    evl(`[...document.querySelectorAll(${JSON.stringify(selector)})].map(e => e.innerText)`);

  const close = () => ws.close();

  return { evl, waitFor, click, setValue, pressEnter, text, all, send, close, delay };
}

/** Простой репортёр сценариев. */
export function reporter() {
  const results = [];
  return {
    results,
    async check(id, name, fn) {
      try {
        const fact = await fn();
        results.push({ id, name, ok: true, fact: fact ?? '' });
        console.log(`PASS ${id} ${name}${fact ? ' | ' + fact : ''}`);
      } catch (e) {
        results.push({ id, name, ok: false, fact: e.message });
        console.log(`FAIL ${id} ${name} | ${e.message}`);
      }
    },
    summary() {
      const failed = results.filter((r) => !r.ok);
      console.log(`\n=== ИТОГО: ${results.length - failed.length}/${results.length} PASS ===`);
      return results;
    }
  };
}
