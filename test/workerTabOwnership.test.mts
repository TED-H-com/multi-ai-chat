import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeError, encodeError } from '../src/shared/errors.ts';
import { createWorkflowCheckpoint } from '../src/shared/workflowCheckpoint.ts';
import { worker, waitUntil, completeRemaining } from './helpers/workerHarness.mts';

const freshClaude = { action: 'OPEN_LOGIN', provider: 'claude', payload: { fresh: true } };
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test('a refresh keeps the fresh Claude tab while its provider URL is pending', async (t) => {
  const app = worker({}, true, {}, [], {
    beforeCreate(tab) {
      tab.pendingUrl = tab.url;
      tab.url = '';
    },
  });
  t.after(app.close);
  await app.ready;
  assert.equal((await app.command(freshClaude)).ok, true);
  await app.command({ action: 'GET_CONNECTIONS' });
  await flush();
  app.updateTab(101, { url: 'https://claude.ai/new', status: 'complete' });
  await app.send('free', ['claude']);
  assert.deepEqual(app.sent.map(message => message.tabId), [101]);
});

test('a foreign pending destination cannot retain Claude ownership', async (t) => {
  const app = worker({}, true, {}, [], {
    beforeCreate(tab) {
      tab.pendingUrl = 'https://claude.ai.example.com/new';
      tab.url = '';
    },
  });
  t.after(app.close);
  await app.ready;
  await app.command(freshClaude);
  await app.command({ action: 'GET_CONNECTIONS' });
  await flush();
  assert.equal((await app.command({ action: 'GET_CONNECTIONS' })).claude.tabId, 2);
});

test('Debate restore waits for fresh tab creation and releases the gate before the reply', async (t) => {
  const creation = Promise.withResolvers<void>();
  const checkpoint = createWorkflowCheckpoint({
    workflowId: crypto.randomUUID(), sessionId: 'session', clientId: 'previous',
    mode: 'debate', text: 'Should we go?',
    roles: { pro: 'claude', con: 'chatgpt', judge: 'grok', summary: 'gemini' },
    recovery: { enabled: true, policy: 'safe' },
  });
  const app = worker({ multiAiWorkflowCheckpoint: checkpoint }, false, {}, [], {
    async beforeCreate(tab) {
      await creation.promise;
      tab.status = 'complete';
    },
  });
  t.after(() => { creation.resolve(); app.close(); });
  await app.ready;
  const opening = app.command(freshClaude);
  await waitUntil(() => app.created.length === 1, 'held tab creation');
  await app.command({ action: 'GET_CONNECTIONS', payload: { sessionId: 'session', clientId: 'new' } });
  await flush();
  assert.deepEqual(app.sent.map(message => message.tabId), []);
  creation.resolve();
  assert.equal((await opening).ok, true);
  await waitUntil(() => app.sent.length === 1, 'resumed opening argument');
  assert.equal(app.sent[0].tabId, 101);
  assert.equal((await app.command(freshClaude)).ok, false);
  await completeRemaining(app, waitUntil(() => app.broadcasts.some(message => message.payload?.done), 'Debate completion'));
  assert.equal(app.sent.length, 4);
});

const savedChat = 'https://chatgpt.com/c/saved';
const restoreChat = { action: 'RESTORE_PROVIDER_SESSIONS', payload: { urls: { chatgpt: savedChat } } };
const readyChat = { action: 'STATUS_REPORT', provider: 'chatgpt', payload: { loggedIn: true } };

test('restore ignores Ready from the outgoing chat after Chrome accepts the navigation', async (t) => {
  const app = worker();
  t.after(app.close);
  await app.ready;
  const outgoing = 'https://chatgpt.com/c/outgoing';
  app.updateTab(1, { url: outgoing, status: 'complete' });
  assert.equal((await app.command(restoreChat)).ok, true);
  app.receive(readyChat, { tab: { id: 1, url: outgoing, status: 'complete' } });
  await app.command({ action: 'GET_CONNECTIONS' });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 0);

  app.setDocumentId(1, 'saved-document');
  app.updateTab(1, { url: savedChat, status: 'complete' });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['saved-document']);
});

test('restore requires Ready from the current document at the committed destination', async (t) => {
  const app = worker();
  t.after(app.close);
  await app.ready;
  const previous = app.documentId(1);
  await app.command(restoreChat);
  app.failStatusProbe('chatgpt', 'no report');
  app.setDocumentId(1, 'saved-document');
  app.updateTab(1, { url: savedChat, status: 'complete' });
  await flush();
  const tab = { id: 1, url: savedChat, status: 'complete' };
  app.receive(readyChat, { tab, frameId: 0, documentId: previous });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 0);
  app.receive(readyChat, { tab, frameId: 0, documentId: 'saved-document' });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['saved-document']);
});

test('restore accepts Ready at a rewritten provider URL and sends to the new document', async (t) => {
  const app = worker();
  t.after(app.close);
  await app.ready;
  assert.equal((await app.command(restoreChat)).ok, true);
  app.setDocumentId(1, 'redirected-document');
  app.updateTab(1, { url: `${savedChat}?model=auto`, status: 'complete' });
  await flush();
  assert.equal((await app.command({ action: 'GET_CONNECTIONS' })).chatgpt.status, 'connected');
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['redirected-document']);
});

test('restore shows login required after a redirect to the provider sign-in page', async (t) => {
  const app = worker({}, true, { chatgpt: false });
  t.after(app.close);
  await app.ready;
  assert.equal((await app.command(restoreChat)).ok, true);
  app.setDocumentId(1, 'login-document');
  app.updateTab(1, { url: 'https://chatgpt.com/auth/login?returnTo=%2Fc%2Fsaved', status: 'complete' });
  await flush();
  assert.equal((await app.command({ action: 'GET_CONNECTIONS' })).chatgpt.status, 'login-required');
});

test('a reloaded chat can report Ready and receive a send after restore', async (t) => {
  const app = worker();
  t.after(app.close);
  await app.ready;
  await app.command(restoreChat);
  app.setDocumentId(1, 'saved-document');
  app.updateTab(1, { url: savedChat, status: 'complete' });
  await flush();
  assert.equal((await app.command({ action: 'GET_CONNECTIONS' })).chatgpt.status, 'connected');
  app.setDocumentId(1, 'reloaded-document');
  app.updateTab(1, { status: 'complete' });
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['reloaded-document']);
  app.updateTab(1, { status: 'loading' });
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 1);
});

test('restore accepts Ready when the outgoing document probe fails', async (t) => {
  const app = worker();
  t.after(app.close);
  await app.ready;
  app.holdDocumentProbes(async () => { throw new Error('document unavailable'); });
  assert.equal((await app.command(restoreChat)).ok, true);
  const probes = app.scriptExecutions.length;
  app.setDocumentId(1, 'saved-document');
  app.updateTab(1, { url: savedChat, status: 'complete' });
  await flush();
  assert.equal((await app.command({ action: 'GET_CONNECTIONS' })).chatgpt.status, 'connected');
  assert.equal(app.scriptExecutions.length, probes);
  app.holdDocumentProbes();
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['saved-document']);
});

test('the previous page works again when Back restores it after the restore committed', async (t) => {
  const app = worker();
  t.after(app.close);
  await app.ready;
  const outgoing = app.documentId(1);
  await app.command(restoreChat);
  app.setDocumentId(1, 'saved-document');
  app.updateTab(1, { url: savedChat, status: 'complete' });
  await flush();
  assert.equal((await app.command({ action: 'GET_CONNECTIONS' })).chatgpt.status, 'connected');
  // Chrome restores a cached page with its original document identity.
  app.setDocumentId(1, outgoing);
  app.updateTab(1, { url: 'https://chatgpt.com', status: 'complete' });
  await flush();
  assert.equal((await app.command({ action: 'GET_CONNECTIONS' })).chatgpt.status, 'connected');
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), [outgoing]);
});

test('a restore that only changes the fragment accepts Ready from the same document', async (t) => {
  const app = worker();
  t.after(app.close);
  await app.ready;
  app.updateTab(1, { url: savedChat, status: 'complete' });
  await flush();
  const current = app.documentId(1);
  const withFragment = { action: 'RESTORE_PROVIDER_SESSIONS', payload: { urls: { chatgpt: `${savedChat}#latest` } } };
  assert.equal((await app.command(withFragment)).ok, true);
  app.updateTab(1, { url: `${savedChat}#latest`, status: 'complete' });
  await flush();
  assert.equal((await app.command({ action: 'GET_CONNECTIONS' })).chatgpt.status, 'connected');
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), [current]);
});

for (const command of [restoreChat, { action: 'RESET_PROVIDER_SESSIONS' }]) {
  test(`${command.action} waits for cold worker tab discovery`, async (t) => {
    const discovery = Promise.withResolvers<void>();
    const app = worker({}, true, {}, ['claude', 'gemini', 'grok'], { beforeQuery: () => discovery.promise });
    t.after(() => { discovery.resolve(); app.close(); });
    let settled = false;
    const switching = app.command(command).finally(() => { settled = true; });
    await app.ready;
    assert.equal(settled, false);
    discovery.resolve();
    assert.equal((await switching).ok, true);
    assert.deepEqual(app.navigations, [{ tabId: 1, url: command === restoreChat ? savedChat : 'https://chatgpt.com' }]);
  });
}

test('a failed startup query fails restore and allows discovery on retry', async (t) => {
  let offline = true;
  const app = worker({}, true, {}, [], {
    async beforeQuery() {
      if (offline) throw new Error('tab query failed');
    },
  });
  t.after(app.close);
  await app.ready;
  const result = await app.command(restoreChat);
  assert.equal(result.ok, false);
  assert.match(result.error, /tab query failed/);
  assert.deepEqual(app.navigations, []);
  offline = false;
  assert.equal((await app.command(restoreChat)).ok, true);
  assert.deepEqual(app.navigations[0], { tabId: 1, url: savedChat });
});

test('successful discovery with no linked tabs needs no navigation', async (t) => {
  const app = worker({}, true, {}, ['chatgpt', 'claude', 'gemini', 'grok']);
  t.after(app.close);
  assert.equal((await app.command(restoreChat)).ok, true);
  assert.deepEqual(app.navigated, []);
  assert.deepEqual(app.created, []);
});

test('a second restore to the same URL ignores the first restored document', async (t) => {
  const app = worker();
  t.after(app.close);
  await app.ready;
  await app.command(restoreChat);
  app.setDocumentId(1, 'first-restore');
  const tab = { id: 1, url: savedChat, status: 'complete' };
  app.updateTab(1, { url: savedChat, status: 'complete' });
  await flush();
  assert.equal((await app.command(restoreChat)).ok, true);
  app.receive(readyChat, { tab });
  await flush();
  await app.send('free', ['chatgpt']);
  assert.equal(app.sent.length, 0);
  app.setDocumentId(1, 'second-restore');
  app.receive(readyChat, { tab });
  await app.send('free', ['chatgpt']);
  assert.deepEqual(app.sent.map(message => message.documentId), ['second-restore']);
});

const getUrls = { action: 'GET_PROVIDER_URLS' };

test('Free mode excludes the unrelated URL when an existing draft prevents submission', async (t) => {
  const app = worker({}, false);
  t.after(app.close);
  await app.ready;
  const url = 'https://claude.ai/chat/unrelated';
  app.updateTab(2, { url });
  app.holdSendAcknowledgements(message => {
    app.receive({ ...message, action: 'PROVIDER_REQUEST_STATE', payload: {
      state: 'existing_draft', submission: 'not_submitted',
    } }, { tab: { id: 2, url } });
    const error = encodeError('error.existing_draft', { provider: 'claude' });
    app.fail(message, `[Error: ${error}]`);
    return { ok: false, error, failureAlreadyReported: true };
  });
  await app.send('free', ['claude']);
  assert.equal(app.sent.length, 1);
  assert.deepEqual(Object.keys(await app.command(getUrls)), []);
});

test('URL capture requires submission evidence even after an early acknowledgement', async (t) => {
  const app = worker({}, false);
  t.after(app.close);
  await app.ready;
  app.updateTab(1, { url: savedChat });
  const running = app.send('free', ['chatgpt']);
  await waitUntil(() => app.sent.length === 1, 'Free request');
  const request = app.sent[0];
  const sender = { tab: { id: 1, url: savedChat } };
  app.receive({ ...request, action: 'PROVIDER_REQUEST_STATE', payload: {
    state: 'submission_pending', submission: 'uncertain',
  } }, sender);
  assert.deepEqual(Object.keys(await app.command(getUrls)), []);
  app.receive({ ...request, action: 'PROVIDER_REQUEST_STATE', payload: {
    state: 'submission_accepted', submission: 'submitted',
  } }, sender);
  app.fail(request);
  await running;
  assert.equal((await app.command(getUrls)).chatgpt, savedChat);
});

test('an error reply saves the ChatGPT thread created after submission on the entry page', async (t) => {
  const app = worker({}, false);
  t.after(app.close);
  await app.ready;
  const entry = 'https://chatgpt.com/';
  const thread = 'https://chatgpt.com/c/abc';
  app.updateTab(1, { url: entry });
  const running = app.send('free', ['chatgpt']);
  await waitUntil(() => app.sent.length === 1, 'Free request');
  const request = app.sent[0];
  app.receive({ ...request, action: 'PROVIDER_REQUEST_STATE', payload: {
    state: 'submission_accepted', submission: 'submitted',
  } }, { tab: { id: 1, url: entry } });
  assert.equal((await app.command(getUrls)).chatgpt, entry);
  app.updateTab(1, { url: thread });
  app.fail(request);
  await running;
  assert.equal((await app.command(getUrls)).chatgpt, thread);
});

test('submitted requests follow chunks and later accepted states from the bound document', async (t) => {
  const app = worker({}, false);
  t.after(app.close);
  await app.ready;
  const running = app.send('free', ['chatgpt']);
  await waitUntil(() => app.sent.length === 1, 'Free request');
  const request = app.sent[0];
  const state = { ...request, action: 'PROVIDER_REQUEST_STATE' };
  const chunk = { ...request, action: 'RESPONSE_CHUNK', payload: 'partial' };
  app.receive({ ...state, payload: { state: 'submission_accepted', submission: 'submitted' } },
    { tab: { id: 1, url: 'https://chatgpt.com/' } });
  app.updateTab(1, { url: savedChat });
  app.receive(chunk, { tab: { id: 1, url: savedChat } });
  await flush();
  assert.equal((await app.command(getUrls)).chatgpt, savedChat);
  const canonical = 'https://chatgpt.com/c/canonical';
  app.updateTab(1, { url: canonical });
  app.receive({ ...state, payload: { state: 'recoverable_failure', submission: 'not_submitted' } },
    { tab: { id: 1, url: canonical } });
  app.receive(chunk, { tab: { id: 1, url: savedChat }, frameId: 0, documentId: 'other-document' });
  await flush();
  assert.equal((await app.command(getUrls)).chatgpt, canonical);
  app.fail(request);
  await running;
});

test('a queued chunk cannot overwrite a newer thread URL from a state report', async (t) => {
  const app = worker({}, false);
  const acknowledgement = Promise.withResolvers<{ ok: boolean }>();
  t.after(() => { acknowledgement.resolve({ ok: true }); app.close(); });
  await app.ready;
  app.holdSendAcknowledgements(() => acknowledgement.promise);
  const running = app.send('free', ['chatgpt']);
  await waitUntil(() => app.sent.length === 1, 'Free request');
  const request = app.sent[0];
  const entry = { tab: { id: 1, url: 'https://chatgpt.com/' } };
  app.receive({ ...request, action: 'PROVIDER_REQUEST_STATE', payload: {
    state: 'submission_accepted', submission: 'submitted',
  } }, entry);
  app.receive({ ...request, action: 'RESPONSE_CHUNK', payload: 'partial' }, entry);
  app.updateTab(1, { url: savedChat });
  app.receive({ ...request, action: 'PROVIDER_REQUEST_STATE', payload: {
    state: 'generating', submission: 'submitted',
  } }, { tab: { id: 1, url: savedChat } });
  acknowledgement.resolve({ ok: true });
  await waitUntil(() => app.broadcasts.some(message => message.action === 'RESPONSE_CHUNK'), 'queued chunk');
  app.removeTab(1);
  await running;
  assert.equal((await app.command(getUrls)).chatgpt, savedChat);
});

test('a chunk and an error without confirmed submission save no link', async (t) => {
  const app = worker({}, false);
  t.after(app.close);
  await app.ready;
  app.updateTab(1, { url: savedChat });
  const running = app.send('free', ['chatgpt']);
  await waitUntil(() => app.sent.length === 1, 'Free request');
  const request = app.sent[0];
  const sender = { tab: { id: 1, url: savedChat } };
  app.receive({ ...request, action: 'PROVIDER_REQUEST_STATE', payload: {
    state: 'submission_pending', submission: 'uncertain',
  } }, sender);
  app.receive({ ...request, action: 'RESPONSE_CHUNK', payload: 'partial' }, sender);
  app.fail(request);
  await running;
  assert.deepEqual(Object.keys(await app.command(getUrls)), []);
});

test('a completed Free reply keeps the submitting tab’s URL after a fresh tab takes over', async (t) => {
  const app = worker();
  t.after(app.close);
  await app.ready;
  const url = 'https://claude.ai/chat/submitted';
  app.updateTab(2, { url });
  await app.send('free', ['claude']);
  assert.equal((await app.command(freshClaude)).ok, true);
  app.updateTab(101, { url: 'https://claude.ai/chat/unrelated', status: 'complete' });
  assert.equal((await app.command(getUrls)).claude, url);
});

test('URL capture does not follow later navigation in the submitting tab', async (t) => {
  const app = worker();
  t.after(app.close);
  await app.ready;
  app.updateTab(1, { url: savedChat });
  await app.send('free', ['chatgpt']);
  app.updateTab(1, { url: 'https://chatgpt.com/c/unrelated' });
  assert.equal((await app.command(getUrls)).chatgpt, savedChat);
});

const publish = { action: 'PUBLISH_HACKMD', payload: { token: 'local', title: 'Example', content: 'test' } };

test('HackMD rejects empty segments and non-note links before the panel can open them', async (t) => {
  let reply: unknown;
  const app = worker({}, true, {}, [], { fetch: async () => Response.json(reply) });
  t.after(app.close);
  for (const path of ['/', '//', '/settings', '/settings#api', '/login', '/new', '/@user', '/@/slug',
    '/@user/', '/@user//slug', '/@user/slug/extra', '/@user/%2F', '/@user/../settings', '/foo/bar']) {
    reply = { publishLink: `https://hackmd.io${path}` };
    const result = await app.command(publish);
    assert.equal(result.ok, false, path);
    assert.equal(decodeError(result.error)?.key, 'error.hackmd_no_link');
  }
  for (const id of ['settings', 'login', '../note', 'note/other', 'note?view', '']) {
    reply = { id };
    assert.equal((await app.command(publish)).ok, false, id);
  }
});

test('HackMD falls back to a validated note ID when the publish link is unusable', async (t) => {
  let publishLink: unknown;
  const app = worker({}, true, {}, [], {
    fetch: async () => Response.json({ id: 'local_note', publishLink }),
  });
  t.after(app.close);
  for (publishLink of ['https://hackmd.io/settings', 'https://hackmd.io//', 'https://other.example/note', 42]) {
    const result = await app.command(publish);
    assert.equal(result.ok, true);
    assert.equal(result.result.publishLink, 'https://hackmd.io/local_note');
    assert.equal(result.result.editLink, result.result.publishLink);
  }
});

test('HackMD keeps supported note links and omits an invalid edit ID', async (t) => {
  let publishLink: string;
  const app = worker({}, true, {}, [], {
    fetch: async () => Response.json({ id: 'settings', publishLink }),
  });
  t.after(app.close);
  for (const path of ['/@user/test', '/@team-name/note_1?view#section', '/s/abc123', '/aBcDeFgHiJkLmNoPqRsT_1']) {
    publishLink = `https://hackmd.io${path}`;
    const result = await app.command(publish);
    assert.equal(result.ok, true, path);
    assert.equal(result.result.publishLink, publishLink);
    assert.equal(result.result.editLink, '');
  }
});
