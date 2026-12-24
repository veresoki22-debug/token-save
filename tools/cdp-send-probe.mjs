// CDP probe: open page console, send a message, report errors + app state.
const port = process.argv[2] || '9333';
const text = process.argv[3] || 'hi';

const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = targets.find((t) => t.type === 'page');
if (!page) throw new Error('no page target');

import { setTimeout as delay } from 'node:timers/promises';
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const logs = [];
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });

ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) {
      p.reject(new Error(JSON.stringify(msg.error)));
    } else {
      p.resolve(msg.result);
    }
  } else if (msg.method === 'Runtime.consoleAPICalled') {
    logs.push(
      `[console.${msg.params.type}] ` +
        msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ')
    );
  } else if (msg.method === 'Runtime.exceptionThrown') {
    logs.push('[EXCEPTION] ' + JSON.stringify(msg.params.exceptionDetails).slice(0, 800));
  } else if (msg.method === 'Log.entryAdded') {
    logs.push(`[log.${msg.params.entry.level}] ${msg.params.entry.text}`.slice(0, 500));
  }
};
await new Promise((r) => (ws.onopen = r));
await send('Runtime.enable');
await send('Log.enable');

const evalJs = async (expr) => {
  const r = await send('Runtime.evaluate', {
    expression: expr,
    awaitPromise: true,
    returnByValue: true
  });
  if (r.exceptionDetails) return { error: JSON.stringify(r.exceptionDetails).slice(0, 800) };
  return r.result.value;
};

// App state snapshot
console.log(
  'STATE:',
  JSON.stringify(
    await evalJs(`(() => {
  const ta = document.querySelector('textarea');
  const btns = [...document.querySelectorAll('button')].map(b => (b.textContent||'').trim()).filter(Boolean).slice(0, 30);
  return { hasTextarea: !!ta, placeholder: ta?.placeholder, buttons: btns, bodyText: document.body.innerText.slice(0, 300) };
})()`)
  )
);

// Type and send
await evalJs(`(() => {
  const ta = document.querySelector('textarea');
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
  setter.call(ta, ${JSON.stringify(text)});
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  ta.focus();
  return true;
})()`);
await delay(300);
console.log(
  'SEND CLICK:',
  JSON.stringify(
    await evalJs(`(() => {
  const btns = [...document.querySelectorAll('button')];
  const send = btns.find(b => /отправить|send/i.test(b.textContent||'')) || btns[btns.length-1];
  if (!send) return 'no button';
  send.click();
  return send.textContent;
})()`)
  )
);

await delay(15000);
console.log('AFTER:', JSON.stringify(await evalJs(`document.body.innerText.slice(0, 600)`)));
console.log('LOGS:\n' + logs.slice(0, 40).join('\n'));
ws.close();
process.exit(0);
