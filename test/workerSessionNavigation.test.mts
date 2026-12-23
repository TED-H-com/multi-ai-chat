import assert from 'node:assert/strict';
import test from 'node:test';
import { worker, waitUntil } from './helpers/workerHarness.mts';

const original = 'https://chatgpt.com/c/original';
const first = 'https://chatgpt.com/c/first';
const second = 'https://chatgpt.com/c/second';
const restore = (chatgpt: string) => ({ action: 'RESTORE_PROVIDER_SESSIONS', payload: { urls: { chatgpt } } });
const ready = { action: 'STATUS_REPORT', provider: 'chatgpt', payload: { loggedIn: true } };
const flush = () => new Promise<void>(resolve => setImmediate(resolve));
const chat = (extras?: Parameters<typeof worker>[4]) => worker({}, true, {}, ['claude', 'gemini', 'grok'], extras);

for (const pendingUrl of [first, undefined]) {
  test(`a failed outgoing probe cannot authorize the old chat ${pendingUrl ? 'with' : 'without'} a visible pending URL`, async t => {
    const app = chat();
    t.after(app.close);
    await app.ready;
    app.updateTab(1, { url: original, status: 'complete' });
    app.holdDocumentProbes(async () => { throw Error('temporary failure'); });
    app.holdNavigations(async () => { app.setPendingUrl(1, pendingUrl); });
    assert.equal((await app.command(restore(first))).ok, true);
    app.holdDocumentProbes();
    app.receive(ready, { tab: { id: 1, url: original, status: 'complete' } });
    await flush();
    await app.send('free', ['chatgpt']);
    assert.deepEqual(app.sent.map(message => message.documentId), []);
    assert.equal((await app.command({ action: 'GET_CONNECTIONS' })).chatgpt.status, 'checking');

    app.setPendingUrl(1);
    app.setDocumentId(1, 'rewritten');
    app.updateTab(1, { url: `${first}?model=auto`, status: 'complete' });
    await flush();
    await app.send('free', ['chatgpt']);
    assert.deepEqual(app.sent.map(message => message.documentId), ['rewritten']);
  });
}

test('without any outgoing identity a pending URL still blocks the old chat', async t => {
  const app = chat();
  t.after(app.close);
  app.setDocumentId(1);
  await app.ready;
  app.updateTab(1, { url: original, status: 'complete' });
  app.holdNavigations(async () => { app.setPendingUrl(1, first); });
  await app.command(restore(first));
  app.setDocumentId(1, 'outgoing');
  app.receive(ready, { tab: { id: 1, url: original, status: 'complete' } });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 0);
  app.setPendingUrl(1);
  app.setDocumentId(1, 'new');
  app.updateTab(1, { url: first, status: 'complete' });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['new']);
});

test('the first restored document cannot authorize a send during a second restore', async t => {
  const app = chat();
  const update = Promise.withResolvers<void>();
  t.after(() => { update.resolve(); app.close(); });
  await app.ready;
  app.updateTab(1, { url: original, status: 'complete' });
  app.holdNavigations(async () => { app.setPendingUrl(1, first); });
  assert.equal((await app.command(restore(first))).ok, true);
  app.holdNavigations(async () => {
    await update.promise;
    app.setPendingUrl(1, second);
  });
  const switching = app.command(restore(second));
  await waitUntil(() => app.navigations.length === 2, 'second update');
  app.setPendingUrl(1);
  app.setDocumentId(1, 'intermediate');
  app.updateTab(1, { url: first, status: 'complete' });
  app.receive(ready, { tab: { id: 1, url: first, status: 'complete' } });
  await flush();
  const duringUpdate = (await app.command({ action: 'GET_CONNECTIONS' })).chatgpt.status;
  update.resolve();
  assert.equal((await switching).ok, true);
  app.receive(ready, { tab: { id: 1, url: first, status: 'complete' } });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), []);
  assert.equal(duringUpdate, 'checking');

  app.setPendingUrl(1);
  app.setDocumentId(1, 'final');
  app.updateTab(1, { url: second, status: 'complete' });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['final']);
});

test('Back restores a usable cached page even if the destination never reported', async t => {
  const app = chat();
  t.after(app.close);
  await app.ready;
  const cached = app.documentId(1);
  app.updateTab(1, { url: original, status: 'complete' });
  app.holdNavigations(async () => { app.setPendingUrl(1, first); });
  assert.equal((await app.command(restore(first))).ok, true);
  app.failStatusProbe('chatgpt', 'no answer');
  app.setPendingUrl(1);
  app.setDocumentId(1, 'silent');
  app.updateTab(1, { url: first, status: 'complete' });
  await flush();
  app.failStatusProbe('chatgpt');
  app.setDocumentId(1, cached);
  app.updateTab(1, { url: original, status: 'complete' });
  await flush();
  await app.command({ action: 'GET_CONNECTIONS' });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), [cached]);
});

test('choosing Stay lets the same page answer after Chrome clears the pending URL', async t => {
  const app = chat();
  t.after(app.close);
  await app.ready;
  const cached = app.documentId(1);
  app.updateTab(1, { url: original, status: 'complete' });
  app.holdNavigations(async () => { app.setPendingUrl(1, first); });
  assert.equal((await app.command(restore(first))).ok, true);
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 0);
  app.setPendingUrl(1);
  app.receive(ready, { tab: { id: 1, url: original, status: 'complete' } });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), [cached]);
});

test('an earlier tab read cannot settle a newer restore of the same tab', async t => {
  const read = Promise.withResolvers<void>();
  let hold = false;
  let held = false;
  const app = chat({
    async beforeTabGet(tab) {
      if (!hold || tab.url !== first) return;
      hold = false;
      held = true;
      await read.promise;
    },
  });
  t.after(() => { read.resolve(); app.close(); });
  await app.ready;
  app.updateTab(1, { url: original, status: 'complete' });
  app.holdNavigations(async (_id, options) => { app.setPendingUrl(1, options?.url); });
  await app.command(restore(first));
  app.setPendingUrl(1);
  app.setDocumentId(1, 'intermediate');
  hold = true;
  app.updateTab(1, { url: first, status: 'complete' });
  await waitUntil(() => held, 'first completion check');
  assert.equal((await app.command(restore(second))).ok, true);
  read.resolve();
  await flush();
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 0);

  app.setPendingUrl(1);
  app.setDocumentId(1, 'final');
  app.updateTab(1, { url: second, status: 'complete' });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['final']);
});

test('only a fresh report after Chrome confirms completion can make the page ready', async t => {
  let status: string | undefined = 'loading';
  const app = chat({
    beforeTabGet(tab) {
      if (tab.url === first) tab.status = status;
    },
  });
  t.after(app.close);
  await app.ready;
  app.updateTab(1, { url: original, status: 'complete' });
  app.holdNavigations(async () => { app.setPendingUrl(1, first); });
  await app.command(restore(first));
  app.setPendingUrl(1);
  app.setDocumentId(1, 'new');
  app.updateTab(1, { url: first, status: 'complete' });
  await flush();
  const sender = { tab: { id: 1, url: first, status: 'complete' } };
  status = undefined;
  app.receive(ready, sender);
  await flush();
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 0);

  status = 'complete';
  app.failStatusProbe('chatgpt', 'not ready yet');
  app.receive(ready, sender);
  await flush();
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 0);
  app.failStatusProbe('chatgpt');
  app.receive(ready, sender);
  await flush();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['new']);
});

test('a fragment-only switch needs no load event', async t => {
  const app = chat();
  t.after(app.close);
  await app.ready;
  app.updateTab(1, { url: first, status: 'complete' });
  assert.equal((await app.command(restore(`${first}#latest`))).ok, true);
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), [app.documentId(1)]);
  assert.equal(app.pendingTimerCount(), 0);
});

test('a load that finishes before the update resolves gets a fresh status check on acceptance', async t => {
  const app = chat();
  t.after(app.close);
  await app.ready;
  app.updateTab(1, { url: original, status: 'complete' });
  app.holdNavigations(async () => {
    app.setDocumentId(1, 'new');
    app.updateTab(1, { url: `${first}?model=auto`, status: 'complete' });
  });
  assert.equal((await app.command(restore(first))).ok, true);
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['new']);
  assert.equal(app.pendingTimerCount(), 0);
});

test('a silent cancellation gets a bounded recheck even without a status report', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = chat();
  t.after(app.close);
  await app.ready;
  app.updateTab(1, { url: original, status: 'complete' });
  app.holdNavigations(async () => { app.setPendingUrl(1, first); });
  await app.command(restore(first));
  app.setPendingUrl(1);
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(app.pendingTimerCount(), 0);
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), [app.documentId(1)]);
});

for (const action of ['remove', 'replace'] as const) {
  test(`a pending recheck is cancelled on tab ${action === 'remove' ? 'removal' : 'replacement'}`, async t => {
    const app = chat();
    t.after(app.close);
    await app.ready;
    app.updateTab(1, { url: original, status: 'complete' });
    app.holdNavigations(async () => { app.setPendingUrl(1, first); });
    await app.command(restore(first));
    assert.equal(app.pendingTimerCount(), 1);
    if (action === 'remove') app.removeTab(1);
    else app.replaceTab(1, 7);
    await flush();
    assert.equal(app.pendingTimerCount(), 0);
  });
}

const reset = { action: 'RESET_PROVIDER_SESSIONS', payload: { providers: ['chatgpt'] } };

async function openFreshChat(app: ReturnType<typeof worker>) {
  await app.ready;
  app.updateTab(1, { url: original, status: 'complete' });
  assert.equal((await app.command({ action: 'OPEN_LOGIN', provider: 'chatgpt', payload: { fresh: true } })).ok, true);
  app.updateTab(101, { url: first, status: 'complete' });
  await flush();
}

test('closing the owner during the outgoing probe fails New Chat until Retry resets the replacement', async t => {
  const app = chat();
  const probe = Promise.withResolvers<void>();
  t.after(() => { probe.resolve(); app.close(); });
  await openFreshChat(app);
  app.holdDocumentProbes(() => probe.promise);
  const switching = app.command(reset);
  await waitUntil(() => app.scriptExecutions.some(call => call.target.tabId === 101), 'outgoing probe');
  app.removeTab(101);
  await flush();
  app.holdDocumentProbes();
  probe.resolve();
  const result = await switching;
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.tabId), []);
  assert.equal(result.ok, false);
  assert.deepEqual(app.navigated, []);

  assert.equal((await app.command(reset)).ok, true);
  assert.deepEqual(app.navigated, [1]);
  app.setDocumentId(1, 'reset');
  app.updateTab(1, { url: 'https://chatgpt.com/', status: 'complete' });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['reset']);
});

test('an external sign-in redirect does not hand the restored conversation to an older tab', async t => {
  const app = chat();
  t.after(app.close);
  await openFreshChat(app);
  app.holdNavigations(async () => { app.setPendingUrl(101, second); });
  assert.equal((await app.command(restore(second))).ok, true);
  app.setPendingUrl(101);
  app.setDocumentId(101, 'login');
  app.updateTab(101, { url: 'https://auth.openai.com/log-in', status: 'complete' });
  await app.command({ action: 'GET_CONNECTIONS' });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.tabId), []);

  app.setDocumentId(101, 'signed-in');
  app.updateTab(101, { url: second, status: 'complete' });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.tabId), [101]);
});

test('a replacement during the tab update fails the switch and clears the recheck', async t => {
  const app = chat();
  const update = Promise.withResolvers<void>();
  t.after(() => { update.resolve(); app.close(); });
  await openFreshChat(app);
  app.holdNavigations(() => update.promise);
  const switching = app.command(reset);
  await waitUntil(() => app.navigated.includes(101), 'reset update');
  app.replaceTab(101, 201);
  await flush();
  update.resolve();
  assert.equal((await switching).ok, false);
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 0);
  assert.equal(app.pendingTimerCount(), 0);
});

test('a new owner chosen explicitly during sign-in stays selected when the redirect returns', async t => {
  const app = chat();
  t.after(app.close);
  await openFreshChat(app);
  app.holdNavigations(async () => { app.setPendingUrl(101, second); });
  await app.command(restore(second));
  app.setPendingUrl(101);
  app.updateTab(101, { url: 'https://auth.openai.com/log-in', status: 'complete' });
  await flush();
  assert.equal((await app.command({ action: 'OPEN_LOGIN', provider: 'chatgpt', payload: { fresh: true } })).ok, true);
  app.updateTab(102, { status: 'complete' });
  app.updateTab(101, { url: second, status: 'complete' });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.tabId), [102]);
  assert.equal(app.pendingTimerCount(), 0);
});

test('Back from external sign-in restores a single tab with its original document', async t => {
  const app = chat();
  t.after(app.close);
  await app.ready;
  const cached = app.documentId(1);
  app.updateTab(1, { url: original, status: 'complete' });
  app.holdNavigations(async () => { app.setPendingUrl(1, first); });
  await app.command(restore(first));
  app.setPendingUrl(1);
  app.setDocumentId(1, 'external');
  app.updateTab(1, { url: 'https://auth.openai.com/log-in', status: 'complete' });
  await app.command({ action: 'GET_CONNECTIONS' });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 0);
  app.setDocumentId(1, cached);
  app.updateTab(1, { url: original, status: 'complete' });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), [cached]);
});

test('a single tab can return from a sign-in redirect that started before update acceptance', async t => {
  const app = chat();
  t.after(app.close);
  await app.ready;
  app.updateTab(1, { url: original, status: 'complete' });
  app.holdNavigations(async () => {
    app.setDocumentId(1, 'external');
    app.updateTab(1, { url: 'https://auth.openai.com/log-in', status: 'loading' });
    await app.command({ action: 'GET_CONNECTIONS' });
    await flush();
  });
  assert.equal((await app.command(restore(first))).ok, true);
  app.setDocumentId(1, 'signed-in');
  app.updateTab(1, { url: first, status: 'complete' });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['signed-in']);
});

test('a page that never answers the document probe cannot hang the next chat switch or a send', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = chat();
  const dialog = Promise.withResolvers<void>();
  t.after(() => { dialog.resolve(); app.close(); });
  await app.ready;
  app.updateTab(1, { url: original, status: 'complete' });
  app.holdNavigations(async () => { app.setPendingUrl(1, first); });
  assert.equal((await app.command(restore(first))).ok, true);

  // "Leave site?" is open: Chrome answers no script injection until the user decides.
  app.holdDocumentProbes(() => dialog.promise);
  const switching = app.command(restore(second));
  await flush();
  assert.equal(app.navigations.length, 1);
  t.mock.timers.tick(3000);
  assert.equal((await switching).ok, true);
  assert.equal(app.navigations.length, 2);

  // The user stays on the old page. It becomes usable again, and a prompt is
  // refused quickly instead of waiting on the unanswered probe.
  app.setPendingUrl(1);
  t.mock.timers.tick(1000);
  await flush();
  app.receive(ready, { tab: { id: 1, url: original, status: 'complete' } });
  await flush();
  t.mock.timers.tick(3000);
  await flush();
  const sending = app.send('free', ['chatgpt']);
  await flush();
  t.mock.timers.tick(3000);
  await sending;
  assert.equal(app.sent.length, 0);
  assert.ok(app.broadcasts.some(message => /error\.send_unconfirmed/.test(String(message.payload))));
});
