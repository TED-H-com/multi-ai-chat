import { createHash, X509Certificate } from 'node:crypto';
import assert from 'node:assert/strict';
import { resolve, join } from 'node:path';
import { createServer } from 'node:https';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

// Serve every provider URL from memory. The extension still sees its real MV3
// match patterns, isolated content scripts, tab events and storage.
const editors = {
  'chatgpt.com': '<button data-testid="accounts-profile-button">Profile</button><form data-type="unified-composer"><textarea id="prompt-textarea"></textarea><button type="button" data-testid="send-button">Send</button></form>',
  'claude.ai': '<fieldset><div contenteditable="true" class="ProseMirror"></div><button aria-label="Send message">Send</button></fieldset>',
  'gemini.google.com': '<rich-textarea><div class="ql-editor" contenteditable="true"></div></rich-textarea><button class="send-button">Send</button>',
  'grok.com': '<div data-testid="chat-input"><textarea aria-label="Ask Grok anything"></textarea><button data-testid="chat-submit">Send</button></div>',
};
// Provider id, with its fixture host and the name on its panel cards.
const providers = {
  chatgpt: { host: 'chatgpt.com', name: 'ChatGPT' },
  claude: { host: 'claude.ai', name: 'Claude' },
  gemini: { host: 'gemini.google.com', name: 'Gemini' },
  grok: { host: 'grok.com', name: 'Grok' },
};
const question = turn => `Local smoke ${turn}`;

// Every fixture answers any prompt the same way, so it also keeps what it was
// actually asked: a stale or misrouted prompt must not look like a good turn.
function fixture(editor) {
  return `<!doctype html><style>div, textarea{min-height:40px;white-space:pre-wrap}</style>
    ${editor}<main></main><script>
    const input = document.querySelector('textarea, [contenteditable]');
    const main = document.querySelector('main');
    let count = 0;
    window.prompts = [];
    document.querySelector('button:not([data-testid="accounts-profile-button"])').onclick = () => {
      const prompt = input.value || input.innerText;
      if (!prompt) return;
      window.prompts.push(prompt);
      const user = document.createElement('div');
      user.dataset.testid = 'user-message';
      user.dataset.messageAuthorRole = 'user';
      user.textContent = prompt;
      main.append(user);
      input.value = input.innerHTML = '';
      const reply = document.createElement('div');
      reply.dataset.testid = 'assistant-message';
      reply.dataset.messageAuthorRole = 'assistant';
      reply.className = 'font-claude-response model-response-text';
      reply.textContent = 'Working ' + location.hostname;
      main.append(reply);
      setTimeout(() => { reply.textContent = 'Answer ' + location.hostname + ' ' + (++count); }, 1100);
    };
  </script>`;
}

// The worker sends the typed text between these delimiters, next to context and policy.
const currentTask = prompt => prompt.match(/^--- Current user task ---\n+([^]*?)\n+--- End current user task ---$/m)?.[1];

// Runs in the panel. A reply streams for about a second, which a poll from this
// process can miss, so the page records every transcript state it ever shows.
function recordTranscript() {
  window.transcriptFrames = [];
  const record = () => {
    const cards = Array.from(document.querySelectorAll('article'), article => {
      const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
      const texts = [];
      while (walker.nextNode()) texts.push(walker.currentNode.data.trim());
      return texts.filter(Boolean).join(' ');
    });
    if (cards.join('\n') !== window.transcriptFrames.at(-1)?.join('\n')) window.transcriptFrames.push(cards);
  };
  new MutationObserver(record).observe(document.body, { childList: true, subtree: true, characterData: true });
  record();
}

// A stored message as its panel card: the panel keeps showing a reply as still
// responding for as long as its stored id ends in -streaming.
const card = ({ id, role, provider, content }) => role === 'user' ? `You ${content}`
  : `${providers[provider]?.name ?? provider}${id.endsWith('-streaming') ? ' responding…' : ''} ${content}`;

// Retries a check until it passes; when time runs out its last failure is the report.
async function eventually(check, timeout = 20000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
}

const directory = mkdtempSync(join(tmpdir(), 'multi-ai-chat-'));
const key = join(directory, 'key.pem');
const cert = join(directory, 'cert.pem');
let server;
let publicKeyPin;
try {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=localhost', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const publicKey = new X509Certificate(readFileSync(cert)).publicKey;
  publicKeyPin = createHash("sha256").update(publicKey.export({ type: "spki", format: "der" })).digest("base64");
  server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (request, response) => {
    const editor = editors[request.headers.host];
    if (!editor) return response.writeHead(404).end();
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(fixture(editor));
  });
} finally {
  rmSync(directory, { force: true, recursive: true });
}
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
server.unref();
const port = server.address().port;
// EXTENSION_DIR runs the smoke against another unpacked build, such as the extracted release archive.
const extension = resolve(process.env.EXTENSION_DIR || 'dist');
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium', headless: true, locale: 'en-US', viewport: { width: 375, height: 850 },

  args: [`--ignore-certificate-errors-spki-list=${publicKeyPin}`, '--no-proxy-server', '--disable-quic', `--host-resolver-rules=MAP * 127.0.0.1:${port}`,
    `--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
});
const errors = [];
context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
context.setDefaultTimeout(20000);
const panel = await context.newPage();
try {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  await panel.goto(new URL('sidepanel.html', worker.url()).href);
  await panel.getByRole('button', { name: 'Connect all' }).click();
  await panel.getByText('4/4 ready', { exact: true }).waitFor();
  const old = context.pages().find(page => page.url().startsWith('https://chatgpt.com/'));
  await old.locator('textarea').fill('keep my draft');
  await panel.getByRole('button', { name: 'ChatGPT · Use new tab' }).click();
  await panel.waitForFunction(async () => {
    const state = await chrome.runtime.sendMessage({ action: 'GET_CONNECTIONS' });
    return state.chatgpt.status === 'connected' && (await chrome.tabs.query({ url: 'https://chatgpt.com/*' })).length === 2;
  });
  await panel.evaluate(recordTranscript);
  const transcript = [];
  for (const turn of [1, 2]) {
    await panel.locator('textarea').fill(question(turn));
    await panel.getByRole('button', { name: 'Send', exact: true }).click();
    // A turn appends the question and one finished reply per provider, in arrival order.
    const frames = await eventually(async () => {
      const frames = await panel.evaluate(() => window.transcriptFrames);
      const [asked, ...replies] = frames.at(-1).slice(transcript.length);
      assert.deepEqual([...frames.at(-1).slice(0, transcript.length), asked, ...replies.sort()],
        [...transcript, `You ${question(turn)}`, ...Object.values(providers).map(({ host, name }) => `${name} Answer ${host} ${turn}`).sort()]);
      return frames;
    });
    await panel.locator('textarea:enabled').waitFor();
    for (const { host, name } of Object.values(providers)) {
      // Finishing a reply remounts its card, so find it again in every frame.
      const states = frames.map(frame => frame.slice(transcript.length + 1).find(card => card.startsWith(`${name} `)))
        .filter((state, index, all) => state && state !== all[index - 1]);
      // The final text may or may not also be relayed as a chunk before completion.
      assert.deepEqual(states.filter(state => state !== `${name} responding… Answer ${host} ${turn}`),
        [`${name} responding… Working ${host}`, `${name} Answer ${host} ${turn}`], `${name} must stream turn ${turn} before finishing it`);
      const pages = context.pages().filter(page => new URL(page.url()).hostname === host);
      const prompts = (await Promise.all(pages.map(page => page.evaluate(() => window.prompts)))).flat();
      assert.deepEqual(prompts.map(currentTask), [1, 2].slice(0, turn).map(question), `${name} must be asked each question once, as typed`);
      // Every recipient answered the first turn, so no one needs the other answers again.
      if (turn === 2) assert.doesNotMatch(prompts[1], /^--- Prior AI reference:/m, `${name} must not receive other providers' answers after a turn everyone answered`);
    }
    transcript.push(...frames.at(-1).slice(transcript.length));
  }
  assert.equal(await old.locator('textarea').inputValue(), 'keep my draft');
  assert.deepEqual(await old.evaluate(() => window.prompts), []);
  // Autosave runs behind the screen and also stores replies that are still streaming,
  // so reload only once storage itself holds both questions and all eight finished replies.
  await eventually(async () => {
    const { conversations = [], activeConversationId } = await panel.evaluate(() => chrome.storage.local.get(['conversations', 'activeConversationId']));
    const stored = conversations.find(conversation => conversation.id === activeConversationId)?.messages ?? [];
    assert.deepEqual(stored.map(card), transcript, 'The finished transcript must be stored');
  });
  await panel.reload();
  await panel.evaluate(recordTranscript);
  await eventually(async () => assert.deepEqual((await panel.evaluate(() => window.transcriptFrames)).at(-1), transcript, 'A reload must show the finished transcript again'));
  assert.deepEqual(errors, []);
  console.log('Chromium passed: tab replacement, retained draft, two streamed four-provider turns and persisted reload.');
} catch (error) {
  console.error(await panel.locator('body').innerText(), errors);
  for (const page of context.pages()) console.error(page.url(), await page.locator('main').innerText({ timeout: 500 }).catch(() => ''));
  throw error;
} finally {
  await context.close();
  server.close();
}
