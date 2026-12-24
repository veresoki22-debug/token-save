// ST-506: нагрузочная проверка живого окна (1000 диалогов / 1000 сообщений).
// Запуск: npx electron out/main/index.js --remote-debugging-port=9222 & node tools/perf-check.mjs
import { connect } from './e2e-cdp.mjs';
import { setTimeout as delay } from 'node:timers/promises';

const cdp = await connect(9222, 20_000);
const evalJs = async (expr) => {
  const r = await cdp.send('Runtime.evaluate', {
    expression: expr,
    awaitPromise: true,
    returnByValue: true
  });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result?.value;
};
const sleep = delay;
const report = [];
const measure = (name, value, budget) => {
  const ok = budget === undefined || (value >= 0 && value <= budget);
  report.push({ name, value, budget, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${value}${budget ? ` (бюджет ≤ ${budget})` : ''}`);
};

// Ожидание условия с тайм-аутом — скрипт не зависает никогда.
const waitCond = (condExpr, timeoutMs = 10_000) =>
  evalJs(`new Promise(r => {
    const t0 = Date.now();
    const t = () => {
      if (${condExpr}) return r(true);
      if (Date.now() - t0 > ${timeoutMs}) return r(false);
      setTimeout(t, 200);
    };
    t();
  })`);

console.log(
  'INFO sidebar items:',
  await evalJs(`document.querySelectorAll('.sidebar-item').length`)
);

// 0) окно готово
const ready = await waitCond(`!!document.querySelector('.sidebar')`);
if (!ready) {
  console.log('FAIL окно не готово');
  process.exit(1);
}
await waitCond(`document.querySelectorAll('.sidebar-item').length > 0`, 15_000);
console.log(
  'INFO sidebar items после загрузки:',
  await evalJs(`document.querySelectorAll('.sidebar-item').length`)
);

// 1) прокрутка списка 1000 диалогов
const listScroll = await evalJs(`(() => {
  const el = document.querySelector('.sidebar-list') || document.querySelector('.sidebar');
  const t0 = performance.now();
  el.scrollTop = el.scrollHeight;
  return Math.round(performance.now() - t0);
})()`);
measure('прокрутка списка 1000 диалогов, мс', listScroll, 100);

// 2) открытие большого диалога (1000 сообщений) — «Нагрузочный диалог 1»
const openMs = await evalJs(`(async () => {
  const items = [...document.querySelectorAll('.sidebar-item')];
  const target = items.find(i => i.title === 'Нагрузочный диалог 1') || items[items.length - 1];
  if (!target) return -1;
  const t0 = performance.now();
  target.click();
  const ok = await new Promise(r => {
    const t00 = Date.now();
    const t = () => {
      if (document.querySelectorAll('.message').length > 100) return r(true);
      if (Date.now() - t00 > 15000) return r(false);
      setTimeout(t, 200);
    };
    t();
  });
  return ok ? Math.round(performance.now() - t0) : -2;
})()`);
measure('открытие диалога со 100+ сообщений, мс', openMs, 3000);
console.log(
  'INFO сообщений отрисовано:',
  await evalJs(`document.querySelectorAll('.message').length`)
);

// 3) прокрутка длинной истории
const chatScroll = await evalJs(`(() => {
  const el = document.querySelector('.message-list') || document.querySelector('.chat-area');
  if (!el) return -1;
  const t0 = performance.now();
  el.scrollTop = 0; el.scrollTop = el.scrollHeight;
  return Math.round(performance.now() - t0);
})()`);
measure('прокрутка истории туда-обратно, мс', chatScroll, 100);

// 4) задержка ввода в composer
const inputMs = await evalJs(`(async () => {
  const ta = document.querySelector('.composer-input');
  if (!ta) return -1;
  ta.focus();
  const t0 = performance.now();
  for (const ch of 'нагрузка') {
    ta.value += ch;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }
  await new Promise(r => setTimeout(r, 50));
  return Math.round((performance.now() - t0) / 8);
})()`);
measure('задержка ввода на символ, мс', inputMs, 50);

// 5) переключение между диалогами
const switchMs = await evalJs(`(async () => {
  const items = [...document.querySelectorAll('.sidebar-item')];
  if (items.length < 3) return -1;
  const t0 = performance.now();
  items[2].click();
  await new Promise(r => setTimeout(r, 300));
  items[0].click();
  await new Promise(r => setTimeout(r, 300));
  return Math.round((performance.now() - t0) / 2);
})()`);
measure('переключение диалогов, мс', switchMs, 500);

// 6) снимок метрик рендерера
await sleep(1500);
const snap = await evalJs(`window.__perf ? window.__perf.snapshot() : null`);
if (snap) {
  console.log('INFO snapshot:', JSON.stringify(snap));
  measure('long tasks >50мс за сессию', snap.longTasksOver50ms, 10);
  const fpsOk = snap.avgFps >= 30;
  report.push({ name: 'средний FPS', value: snap.avgFps, budget: '>=30', ok: fpsOk });
  console.log(`${fpsOk ? 'PASS' : 'FAIL'} средний FPS: ${snap.avgFps} (бюджет ≥ 30)`);
} else {
  console.log('INFO __perf недоступен');
}

const failed = report.filter((r) => !r.ok).length;
console.log(failed === 0 ? 'PERF ALL PASS' : `PERF FAILURES: ${failed}`);
await cdp.close();
process.exit(0);
