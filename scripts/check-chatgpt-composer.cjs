// Production content bundle in real Chromium DOM, with simulated Chrome transport.
// No provider network or account. Run after npm run build.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const account = '<button data-testid="accounts-profile-button">Profile</button>';
const editor = (attributes = '') => `<div class="ProseMirror" contenteditable="true" ${attributes}><p><br></p></div>`;
const form = (attributes = '') => `<form ${attributes}>${editor('data-target')}<button type="button" aria-label="Send" data-send>Send</button></form>`;
// Current ChatGPT markup (web build 47fe67c7) in a Japanese interface: no test IDs. The
// composer's primary action is a submit button labeled 送信 (Send), disabled while the
// composer is empty, or voice on an empty composer. While a reply is generated it is a
// plain button labeled 停止 (Stop), and once the composer holds text a submit button
// labeled キューに追加 (Queue) that would send that text. The dictation and audio
// recording bars render their own send buttons as primary actions labeled like the
// composer's action, so they read 停止 while a reply streams.
const jaAccount = '<button type="button" aria-label="プロフィールメニューを開く" aria-haspopup="menu">T</button>';
const primary = (type, label, attributes = '') => `<button type="${type}" aria-label="${label}" data-composer-primary-action="" ${attributes}>${label}</button>`;
const jaForm = () => `<form data-chatgpt-composer>${editor('data-target')}${primary('submit', '送信', 'data-send disabled aria-disabled="true"')}</form>`;
const jaVoiceForm = () => `<form data-chatgpt-composer>${editor('data-target')}${primary('button', '音声会話を開始', 'data-composer-voice-start="true" data-voice')}</form>`;
const dictationBar = button => `<div data-dictation-recording-controls="" tabindex="-1" data-bar><div class="flex shrink-0 items-center">${button}</div></div>`;
const recordingBar = button => `<div class="flex w-full min-w-0 items-center gap-2 select-none" data-testid="audio-attachment-recording" aria-busy="false" data-bar>${button}</div>`;
const responseInProgress = '[Error: i18n:{"key":"error.response_in_progress","params":{"provider":"chatgpt"}}]';
const sendUnavailable = '[Error: i18n:{"key":"error.send_action_unavailable","params":{"provider":"chatgpt"}}]';
const scenarios = [
  { name: 'empty unmarked composer without Send', html: `<form>${editor('data-target')}</form>`, ready: true, send: true },
  { name: 'current marked composer', html: form('data-chatgpt-composer'), ready: true, send: true },
  { name: 'legacy composer', html: `<form>${editor('id="prompt-textarea" data-target')}<button type="button" data-testid="send-button" data-send>Send</button></form>`, ready: true, send: true },
  { name: 'inline message edit only', html: `<article data-testid="conversation-turn-1" data-message-author-role="user">${form()}</article>` },
  { name: 'dialog editor only', html: `<div role="dialog">${form()}</div>` },
  { name: 'search editor only', html: `<div role="search">${form()}</div>` },
  { name: 'navigation editor only', html: `<aside>${form()}</aside>` },
  { name: 'explicitly signed-out composer', html: '<button data-testid="login-button">Log in</button>' + form(), account: false },
  { name: 'ambiguous visible forms', html: form() + form() },
  { name: 'disabled editor', html: `<fieldset disabled>${form()}</fieldset>` },
  { name: 'inert editor', html: `<div inert>${form()}</div>` },
  { name: 'hidden legacy input plus live unmarked composer', html: editor('id="prompt-textarea" style="display:none"') + form(), ready: true, send: true },
  { name: 'unmarked composer beside inline edit', html: `<article>${form().replace('data-target', 'data-unrelated')}</article>` + form(), ready: true, send: true },
  { name: 'marked composer wins over unmarked form', html: form().replace('data-target', 'data-unrelated') + form('data-chatgpt-composer'), ready: true, send: true },
  // Issue #124: the account button has a translated label and no test ID.
  { name: 'Japanese interface, current markup', account: jaAccount, html: jaForm(), ready: true, send: true },
  { name: 'Japanese empty composer offers voice until the prompt arrives', account: jaAccount, html: jaVoiceForm(), ready: true, send: true, swap: 'send' },
  { name: 'Animated assistant text holds a pause when only Send is offered', account: jaAccount, html: jaForm(), ready: true, send: true, reply: 'animated' },
  { name: 'Japanese Stop keeps a paused reply open', account: jaAccount, html: jaForm(), ready: true, send: true, reply: 'paused' },
  { name: 'Japanese Stop button stops the reply', account: jaAccount, html: jaForm(), ready: true, send: true, reply: 'stopped' },
  { name: 'Japanese Queue keeps a paused reply open', account: jaAccount, html: jaForm(), ready: true, send: true, reply: 'queued' },
  { name: 'Japanese cancel never clicks Queue and stops the reply once Stop returns', account: jaAccount, html: jaForm(), ready: true, send: true, reply: 'queued-cancelled' },
  { name: 'Japanese reply that starts before Send is never queued', account: jaAccount, html: jaVoiceForm(), ready: true, send: true, swap: 'queue', error: responseInProgress },
  { name: 'Japanese cancel never sends a dictation and stops the reply once Stop returns', account: jaAccount, html: jaForm(), ready: true, send: true, reply: 'bar-cancelled', bar: dictationBar(primary('button', '停止', 'data-bar-send')) },
  { name: 'Japanese cancel never sends a recording and stops the reply once Stop returns', account: jaAccount, html: jaForm(), ready: true, send: true, reply: 'bar-cancelled', bar: recordingBar(primary('button', '停止', 'data-bar-send')) },
  // English labels the dictation bar's send button Send, which an older label selector finds.
  { name: 'English dictation send is never clicked as Send', html: `<form data-chatgpt-composer>${editor('data-target')}${dictationBar(primary('button', 'Send', 'data-bar-send'))}</form>`, ready: true, send: true, noSend: true, error: sendUnavailable },
  { name: 'signed-out settings button', account: '<button type="button" aria-label="設定を開く">設定</button>', html: form('data-chatgpt-composer') },
];

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHATGPT_BROWSER });
  const report = { browser: browser.version(), evidence: 'Production ChatGPT bundle + isolated DOM/Chrome transport fixture; not authenticated provider verification', passed: [] };
  try {
    for (const scenario of scenarios) {
      const context = await browser.newContext();
      try {
        const page = await context.newPage();
        await page.setContent(`<style>[contenteditable]{min-height:30px}button{min-height:25px}</style>${scenario.account === false ? '' : scenario.account ?? account}${scenario.html}<div id="thread"></div>`);
        await page.evaluate(() => {
          const listeners = new Set();
          window.fixture = { messages: [], clicks: 0, unrelatedClicks: 0, stopClicks: 0, voiceClicks: 0, queueClicks: 0, barSends: 0 };
          window.chrome = { runtime: {
            id: 'chatgpt-fixture',
            onMessage: { addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn) },
            sendMessage: async message => { window.fixture.messages.push(message); },
          } };
          window.fixture.send = () => new Promise(resolve => {
            for (const listener of listeners) listener({ action: 'SEND_MESSAGE', provider: 'chatgpt', requestId: 'fixture-request', workflowId: 'fixture-workflow', payload: { text: 'COMPOSER_FIXTURE_OK' } }, {}, resolve);
          });
          window.fixture.stop = () => new Promise(resolve => {
            for (const listener of listeners) listener({ action: 'STOP_GENERATION', provider: 'chatgpt', requestId: 'fixture-request', workflowId: 'fixture-workflow' }, {}, resolve);
          });
        });
        await page.addScriptTag({ path: path.resolve(__dirname, '../dist/content/chatgpt.js') });
        if (scenario.ready) {
          await page.waitForFunction(() => window.fixture.messages.some(m => m.action === 'STATUS_REPORT' && m.payload.loggedIn === true));
        } else {
          await page.waitForTimeout(2700); // Baseline readiness loss has a 2500 ms grace period.
          assert.equal(await page.evaluate(() => window.fixture.messages.some(m => m.action === 'STATUS_REPORT' && m.payload.loggedIn === true)), false, scenario.name);
        }
        if (scenario.send) {
          await page.evaluate(({ reply, stop, swap, send, queue, noSend }) => {
            const input = document.querySelector('[data-target]');
            for (const button of document.querySelectorAll('[data-bar-send]')) button.addEventListener('click', () => { window.fixture.barSends++; });
            const form = input.closest('form');
            const swapped = [];
            // ChatGPT enables its Send button only while the composer holds text.
            const syncSend = () => {
              for (const button of document.querySelectorAll('[data-send][data-composer-primary-action]')) {
                if (!form.contains(button)) continue;
                const empty = !input.textContent.trim();
                button.disabled = empty;
                button.setAttribute('aria-disabled', String(empty));
              }
            };
            new MutationObserver(syncSend).observe(input, { childList: true, subtree: true, characterData: true });
            if (swap) {
              // ChatGPT replaces the voice button once it renders the typed text: with Send,
              // or with Queue if a reply started meanwhile. Here that happens only after the
              // extension first looks for controls in the form with the prompt in the editor,
              // so taking voice for Send would click it.
              const voice = form.querySelector('[data-voice]');
              voice.addEventListener('click', () => { window.fixture.voiceClicks++; });
              const template = document.createElement('template');
              template.innerHTML = swap === 'queue' ? queue : send;
              const replacement = template.content.firstElementChild;
              if (swap === 'queue') replacement.addEventListener('click', () => { window.fixture.queueClicks++; });
              else swapped.push(replacement);
              form.querySelectorAll = function (selectors) {
                if (voice.isConnected && input.textContent.trim()) {
                  setTimeout(() => {
                    if (!voice.isConnected) return;
                    voice.replaceWith(replacement);
                    if (swap === 'queue') document.querySelector('#thread').innerHTML = '<div data-message-author-role="assistant"><div class="markdown">別の返答</div></div>';
                  });
                }
                return Element.prototype.querySelectorAll.call(this, selectors);
              };
            } else if (!noSend && !form.querySelector('[data-send]')) {
              const button = document.createElement('button'); button.type = 'button'; button.setAttribute('aria-label', 'Send'); button.dataset.send = ''; form.append(button);
            }
            for (const candidate of document.querySelectorAll('form')) candidate.addEventListener('submit', event => event.preventDefault());
            for (const button of [...document.querySelectorAll('[data-send]'), ...swapped]) button.addEventListener('click', () => {
              if (button.closest('form') !== form) { window.fixture.unrelatedClicks++; return; }
              window.fixture.clicks++;
              window.fixture.accepted = input.textContent;
              input.replaceChildren(document.createElement('p'));
              const text = reply ? 'First half.' : 'Fixture response.';
              document.querySelector('#thread').innerHTML = `<div data-message-author-role="user">COMPOSER_FIXTURE_OK</div><div data-message-author-role="assistant"><div class="markdown">${text}</div></div>`;
              if (!reply) return;
              if (reply === 'animated') {
                const body = document.querySelector('#thread .markdown');
                body.dataset.markdownTextStyle = 'assistant-message';
                body.dataset.markdownAnimated = '';
                return;
              }
              // The reply pauses mid-way while the primary action offers Stop.
              const template = document.createElement('template');
              template.innerHTML = stop;
              const stopButton = template.content.firstElementChild;
              stopButton.addEventListener('click', () => { window.fixture.stopClicks++; });
              button.replaceWith(stopButton);
            });
          }, { reply: scenario.reply, stop: primary('button', '停止', 'data-stop'), swap: scenario.swap, send: primary('submit', '送信', 'data-send'), queue: primary('submit', 'キューに追加', 'data-queue'), noSend: Boolean(scenario.noSend) });
          assert.equal((await page.evaluate(() => window.fixture.send())).ok, true, scenario.name);
          const replaceControl = (selector, html) => page.evaluate(({ selector, html }) => {
            const template = document.createElement('template');
            template.innerHTML = html;
            const control = template.content.firstElementChild;
            for (const element of [control, ...control.querySelectorAll('*')]) {
              if (element.hasAttribute('data-queue')) element.addEventListener('click', () => { window.fixture.queueClicks++; });
              if (element.hasAttribute('data-stop')) element.addEventListener('click', () => { window.fixture.stopClicks++; });
              if (element.hasAttribute('data-bar-send')) element.addEventListener('click', () => { window.fixture.barSends++; });
            }
            document.querySelector(selector).replaceWith(control);
          }, { selector, html });
          const setDraft = text => page.evaluate(text => {
            const paragraph = document.createElement('p');
            paragraph.textContent = text;
            document.querySelector('[data-target]').replaceChildren(paragraph);
          }, text);
          const responseDone = () => page.evaluate(() => window.fixture.messages.some(m => m.action === 'RESPONSE_DONE'));
          if (scenario.reply === 'queued' || scenario.reply === 'queued-cancelled') {
            // The user types a follow-up while the reply streams, so Stop turns into Queue.
            await page.waitForFunction(() => window.fixture.clicks === 1 && document.querySelector('[data-stop]')
              && window.fixture.messages.some(m => m.action === 'PROVIDER_REQUEST_STATE' && m.payload.state === 'submission_accepted'));
            await setDraft('次の質問');
            await replaceControl('[data-stop]', primary('submit', 'キューに追加', 'data-queue'));
          }
          if (scenario.reply === 'bar-cancelled') {
            // The user starts dictating or recording while the reply streams, and the bar's
            // send button replaces Stop under the same label.
            await page.waitForFunction(() => window.fixture.clicks === 1 && document.querySelector('[data-stop]')
              && window.fixture.messages.some(m => m.action === 'PROVIDER_REQUEST_STATE' && m.payload.state === 'submission_accepted'));
            await replaceControl('[data-stop]', scenario.bar);
          }
          if (scenario.error) {
            await page.waitForFunction(() => window.fixture.queueClicks > 0 || window.fixture.barSends > 0 || window.fixture.messages.some(m => m.action === 'RESPONSE_DONE'), undefined, { timeout: 16000 });
            assert.equal(await page.evaluate(() => window.fixture.queueClicks), 0, `${scenario.name}: clicked Queue`);
            assert.equal(await page.evaluate(() => window.fixture.barSends), 0, `${scenario.name}: sent the dictation`);
            const result = await page.evaluate(() => window.fixture);
            assert.equal(result.messages.find(m => m.action === 'RESPONSE_DONE').payload, scenario.error, scenario.name);
            assert.equal(result.clicks, 0, scenario.name);
            assert.equal(result.queueClicks, 0, `${scenario.name}: clicked Queue`);
            assert.equal(result.voiceClicks, 0, scenario.name);
            report.passed.push(scenario.name);
            continue;
          }
          if (scenario.reply === 'stopped') {
            await page.waitForFunction(() => window.fixture.clicks === 1 && document.querySelector('[data-stop]'));
            assert.equal((await page.evaluate(() => window.fixture.stop())).ok, true, scenario.name);
            assert.equal(await page.evaluate(() => window.fixture.stopClicks), 1, scenario.name);
          } else if (scenario.reply === 'bar-cancelled') {
            // The bar's Stop label still shows the reply in progress, but cancelling must not
            // send what the user is dictating or recording. ChatGPT offers Stop again once the
            // bar closes, and the extension stops the reply then.
            await page.waitForTimeout(4500); // Longer than the 3000 ms done delay.
            assert.equal(await responseDone(), false, `${scenario.name}: done while the bar showed Stop`);
            assert.equal((await page.evaluate(() => window.fixture.stop())).ok, true, scenario.name);
            await page.waitForTimeout(1000);
            assert.equal(await page.evaluate(() => window.fixture.barSends), 0, `${scenario.name}: sent the bar's input`);
            await replaceControl('[data-bar]', primary('button', '停止', 'data-stop'));
            await page.waitForFunction(() => window.fixture.stopClicks === 1, undefined, { timeout: 8000 });
            assert.equal(await page.evaluate(() => window.fixture.barSends), 0, `${scenario.name}: sent the bar's input`);
            assert.equal(await responseDone(), false, `${scenario.name}: a cancelled run reported a response`);
          } else if (scenario.reply === 'queued-cancelled') {
            // Cancelling the run must not send the user's draft. ChatGPT offers Stop again
            // once the composer is empty, and the extension stops the reply then.
            assert.equal((await page.evaluate(() => window.fixture.stop())).ok, true, scenario.name);
            await page.waitForTimeout(1000);
            assert.equal(await page.evaluate(() => window.fixture.queueClicks), 0, `${scenario.name}: clicked Queue`);
            assert.equal(await page.evaluate(() => window.fixture.stopClicks), 0, scenario.name);
            await setDraft('');
            await replaceControl('[data-queue]', primary('button', '停止', 'data-stop'));
            await page.waitForFunction(() => window.fixture.stopClicks === 1, undefined, { timeout: 8000 });
            assert.equal(await page.evaluate(() => window.fixture.queueClicks), 0, `${scenario.name}: clicked Queue`);
            assert.equal(await responseDone(), false, `${scenario.name}: a cancelled run reported a response`);
          } else {
            if (['paused', 'queued', 'animated'].includes(scenario.reply)) {
              const control = scenario.reply;
              await page.waitForTimeout(4500); // Longer than the 3000 ms done delay.
              assert.equal(await responseDone(), false, `${scenario.name}: done while ${control} was showing`);
              await page.evaluate(() => {
                document.querySelector('[data-message-author-role="assistant"] .markdown').textContent = 'First half. Second half.';
              });
              // The reply ends: an empty composer offers voice again, and one with a draft offers Send.
              if (scenario.reply === 'paused') await replaceControl('[data-stop]', primary('button', '音声会話を開始', 'data-composer-voice-start="true"'));
              else if (scenario.reply === 'animated') await page.evaluate(() => {
                const body = document.querySelector('#thread .markdown');
                body.removeAttribute('data-markdown-animated');
                body.insertAdjacentHTML('beforebegin', '<span data-markdown-text-style="assistant-message" data-markdown-animated></span>');
              });
              else await replaceControl('[data-queue]', primary('submit', '送信', 'data-idle-send'));
            }
            await page.waitForFunction(() => window.fixture.messages.some(m => m.action === 'RESPONSE_DONE'), undefined, { timeout: 16000 });
            const result = await page.evaluate(() => window.fixture);
            assert.equal(result.messages.find(m => m.action === 'RESPONSE_DONE').payload, scenario.reply ? 'First half. Second half.' : 'Fixture response.', scenario.name);
          }
          const result = await page.evaluate(() => window.fixture);
          assert.equal(result.clicks, 1, scenario.name);
          assert.equal(result.unrelatedClicks, 0, scenario.name);
          assert.equal(result.voiceClicks, 0, scenario.name);
          assert.equal(result.queueClicks, 0, `${scenario.name}: clicked Queue`);
          assert.equal(result.barSends, 0, `${scenario.name}: sent the bar's input`);
          assert.equal(result.accepted, 'COMPOSER_FIXTURE_OK', scenario.name);
        }
        report.passed.push(scenario.name);
      } finally { await context.close(); }
    }
    console.log(JSON.stringify(report, null, 2));
    if (process.env.CHATGPT_OUTPUT) fs.writeFileSync(process.env.CHATGPT_OUTPUT, JSON.stringify(report, null, 2) + '\n');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
