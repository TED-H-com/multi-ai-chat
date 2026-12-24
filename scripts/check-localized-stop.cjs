// Run the packaged adapters against local composer fixtures. No live prompts.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const scenarios = [
  ['claude', '回答を停止'],
  ['claude', '응답 중지'],
  ['claude', 'Antwort stoppen'],
  ['gemini', '回答を停止'],
  ['gemini', '대답 생성 중지'],
  ['gemini', 'Antwort stoppen'],
  ['gemini', 'fixture 1', 'class="send-button stop"'],
  ['gemini', 'fixture 2', 'data-test-id="stop-button"'],
  ['gemini', 'cooldown', 'data-test-id="stop-button" data-stop-cooldown'],
];

async function check(page, provider, label, attrs = '') {
  const editor = provider === 'gemini'
    ? '<rich-textarea><div class="ql-editor" contenteditable="true"></div></rich-textarea>'
    : '<div class="ProseMirror" contenteditable="true"><p><br></p></div>';
  const stop = `<button type="button" ${attrs} aria-label="${label}">■</button>`;
  await page.setContent(`<style>[contenteditable]{min-height:32px}</style>
    <form>${stop}</form>
    <form id="composer"><fieldset>${editor}
      <button type="button" aria-label="音声入力を停止">Mic</button>
      <button type="button" class="send-button" data-testid="send-button">Send</button>
    </fieldset></form>`);
  await page.evaluate(({ provider, stop }) => {
    const listeners = new Set();
    window.chrome = { runtime: {
      id: 'fixture',
      onMessage: { addListener: f => listeners.add(f), removeListener: f => listeners.delete(f) },
      sendMessage: async () => {},
    } };
    window.command = action => new Promise(resolve => {
      for (const listener of listeners) listener({
        action, provider, requestId: 'one', workflowId: 'flow', payload: { text: 'Test' },
      }, {}, resolve);
    });
    window.clicks = [];
    const send = document.querySelector('#composer [data-testid="send-button"]');
    document.addEventListener('click', event => {
      window.clicks.push(event.target.textContent);
      if (event.target === send) {
        document.querySelector('[contenteditable]').replaceChildren();
        send.outerHTML = stop;
      } else {
        window.clicks.push(event.target.closest('form').id);
        event.target.remove();
      }
    });
  }, { provider, stop });
  await page.addScriptTag({ path: path.resolve(process.env.EXTENSION_DIR || 'dist', 'content', provider + '.js') });
  assert.equal((await page.evaluate(() => window.command('SEND_MESSAGE'))).ok, true);
  await page.waitForFunction(() => window.clicks.length, undefined, { timeout: 5000 });
  assert.equal((await page.evaluate(() => window.command('STOP_GENERATION'))).ok, true);
  if (label === 'cooldown') {
    assert.deepEqual(await page.evaluate(() => window.clicks), ['Send']);
    await page.locator('#composer [data-stop-cooldown]').evaluate(el => el.removeAttribute('data-stop-cooldown'));
    await page.waitForFunction(() => window.clicks.length > 1, undefined, { timeout: 5000 });
  }
  assert.deepEqual(await page.evaluate(() => window.clicks), ['Send', '■', 'composer']);
}

(async () => {
  const browser = await chromium.launch();
  try {
    for (const scenario of scenarios) {
      const page = await browser.newPage();
      try {
        await check(page, ...scenario);
        console.log('PASS', ...scenario);
      } finally { await page.close(); }
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
