import assert from 'node:assert/strict';
import test from 'node:test';
import { getProviderFromUrl } from '../src/shared/providerUrl.ts';
import { normalizeWorkflowCheckpoint, type WorkflowCheckpoint } from '../src/shared/workflowCheckpoint.ts';
import { worker, waitUntil } from './helpers/workerHarness.mts';

const reconnect = { action: 'GET_CONNECTIONS', payload: { sessionId: 'session', clientId: 'reopened' } };
const getUrls = { action: 'GET_PROVIDER_URLS' };
const thread = 'https://chatgpt.com/c/argument';
const unrelated = 'https://chatgpt.com/c/another';
const completed = { state: 'response_complete', submission: 'submitted', response: 'original answer' } as const;

type App = ReturnType<typeof worker>;

function checkpoint(app: App) {
  return app.local.multiAiWorkflowCheckpoint as WorkflowCheckpoint;
}

async function startDebate(app: App) {
  await app.ready;
  void app.send('debate');
  await waitUntil(() => app.sent.length === 1, 'first Debate turn');
  assert.equal(app.sent[0].provider, 'chatgpt');
  return app.sent[0];
}

async function accept(app: App, url: string) {
  const request = app.sent[0];
  app.updateTab(request.tabId, { url });
  app.receive({ ...request, action: 'PROVIDER_REQUEST_STATE', payload: {
    state: 'submission_accepted', submission: 'submitted',
  } }, { tab: { id: request.tabId, url } });
  await waitUntil(() => checkpoint(app).current?.submission === 'submitted', 'saved acceptance');
}

test('a recovered complete answer keeps its reported thread without new response events', async t => {
  const first = worker({}, false);
  t.after(first.close);
  const request = await startDebate(first);
  await accept(first, thread);

  const app = worker(first.local, true, {}, [], { session: first.session, resumeSnapshot: completed });
  t.after(app.close);
  await app.ready;
  app.updateTab(request.tabId, { url: thread });
  await app.command(reconnect);
  await waitUntil(() => !checkpoint(app), 'Debate completion');
  assert.deepEqual(app.sent.map(message => message.provider), ['claude', 'grok', 'gemini']);
  assert.equal(app.broadcasts.filter(message => message.requestId === request.requestId && message.payload === completed.response).length, 1);
  assert.equal((await app.command(getUrls)).chatgpt, thread);
});

test('the link reported by a submitted request survives a move to another thread in the same document', async t => {
  const first = worker({}, false);
  t.after(first.close);
  const request = await startDebate(first);
  await accept(first, thread);

  const app = worker(first.local, true, {}, [], { session: first.session, resumeSnapshot: completed });
  t.after(app.close);
  await app.ready;
  app.updateTab(request.tabId, { url: unrelated });
  await app.command(reconnect);
  await waitUntil(() => !checkpoint(app), 'Debate completion');
  assert.equal((await app.command(getUrls)).chatgpt, thread);
});

test('a completed contribution retains its link when the next provider resumes after restart', async t => {
  const first = worker({}, false);
  t.after(first.close);
  const request = await startDebate(first);
  first.updateTab(request.tabId, { url: thread });
  first.complete(request);
  await waitUntil(() => first.sent.length === 2, 'second Debate turn');
  const resumeSnapshot = { ...completed, url: 'https://claude.ai/chat/opposition' };
  const app = worker(first.local, true, {}, ['chatgpt'], { session: first.session, resumeSnapshot });
  t.after(app.close);
  await app.ready;
  const secondUrl = resumeSnapshot.url;
  app.updateTab(first.sent[1].tabId, { url: secondUrl });
  await app.command(reconnect);
  await waitUntil(() => !checkpoint(app), 'Debate completion');
  assert.deepEqual(app.sent.map(message => message.provider), ['grok', 'gemini']);
  const urls = await app.command(getUrls);
  assert.equal(urls.chatgpt, thread);
  assert.equal(urls.claude, secondUrl);
});

for (const snapshot of [completed, { state: 'generating', submission: 'submitted' } as const]) {
  test(`a legacy checkpoint learns the current thread from a ${snapshot.state} snapshot`, async t => {
    const first = worker({}, false);
    t.after(first.close);
    const request = await startDebate(first);
    const resumeSnapshot = { ...snapshot, url: thread };
    const app = worker(first.local, false, {}, [], { session: first.session, resumeSnapshot });
    t.after(app.close);
    await app.ready;
    app.updateTab(request.tabId, { url: thread });
    await app.command(reconnect);
    await waitUntil(() => snapshot.state === 'generating'
      ? checkpoint(app).current?.state === 'generating' : app.sent.length === 1, 'saved snapshot');
    assert.equal((await app.command(getUrls)).chatgpt, thread);
    assert.equal(app.sent.some(message => message.provider === 'chatgpt'), false);
    assert.deepEqual(structuredClone(checkpoint(app).providerUrls?.chatgpt), { requestId: request.requestId, url: thread });
  });
}

test('an idle replacement cannot supply a link for an accepted request', async t => {
  const first = worker({}, false);
  t.after(first.close);
  const request = await startDebate(first);
  await accept(first, thread);
  const legacy = structuredClone(checkpoint(first));
  delete legacy.providerUrls;
  const app = worker({ multiAiWorkflowCheckpoint: legacy }, false, {}, [], { session: first.session });
  t.after(app.close);
  await app.ready;
  app.setDocumentId(request.tabId, 'replacement');
  app.updateTab(request.tabId, { url: unrelated, status: 'complete' });
  await app.command(reconnect);
  await waitUntil(() => app.broadcasts.some(message => message.action === 'STEP_RECOVERY_REQUIRED'), 'recovery decision');
  assert.equal((await app.command(getUrls)).chatgpt, undefined);
  assert.equal(app.sent.length, 0);
});

test('checkpoint normalization keeps only provider links belonging to a recorded request', async t => {
  const first = worker({}, false);
  t.after(first.close);
  const { requestId } = await startDebate(first);
  await accept(first, thread);
  const saved = checkpoint(first);
  const normalize = (providerUrls: unknown) => normalizeWorkflowCheckpoint({ ...saved, providerUrls }, getProviderFromUrl);
  const link = { requestId, url: thread };
  const valid = normalize({ chatgpt: link, unknown: link, claude: { requestId, url: 'https://claude.ai/chat/x' } });
  assert.deepEqual(valid?.providerUrls, { chatgpt: link });
  for (const invalid of [null, 42, 'url', { ...link, requestId: 'different' }, { ...link, url: 'https://claude.ai/chat/x' },
    { ...link, url: 'https://chatgpt.com.evil.example/c/x' }, { ...link, url: 123 }]) {
    const result = normalize({ chatgpt: invalid });
    assert.equal(result?.current?.requestId, requestId);
    assert.equal(result?.providerUrls?.chatgpt, undefined);
  }
  assert.equal(normalize(undefined)?.workflowId, saved.workflowId);
});

test('a document that moved from the entry page to a new thread supplies its link on restore', async t => {
  const first = worker({}, false);
  t.after(first.close);
  const request = await startDebate(first);
  await accept(first, 'https://chatgpt.com/');
  const resumeSnapshot = { ...completed, url: thread };
  const app = worker(first.local, true, {}, [], { session: first.session, resumeSnapshot });
  t.after(app.close);
  await app.ready;
  app.updateTab(request.tabId, { url: thread });
  await app.command(reconnect);
  await waitUntil(() => !checkpoint(app), 'Debate completion');
  assert.equal((await app.command(getUrls)).chatgpt, thread);
});

test('a chunk can save a new thread before completion even if the page is later closed', async t => {
  const first = worker({}, false);
  t.after(first.close);
  const request = await startDebate(first);
  await accept(first, 'https://chatgpt.com/');
  first.updateTab(request.tabId, { url: thread });
  first.receive({ ...request, action: 'RESPONSE_CHUNK', payload: 'partial' }, { tab: { id: request.tabId, url: thread } });
  await waitUntil(() => checkpoint(first).providerUrls?.chatgpt?.url === thread, 'checkpoint with the new thread');

  const app = worker(first.local, false, {}, ['chatgpt'], { session: first.session });
  t.after(app.close);
  await app.command(reconnect);
  await waitUntil(() => app.broadcasts.some(message => message.action === 'STEP_RECOVERY_REQUIRED'), 'closed tab recovery');
  assert.equal((await app.command(getUrls)).chatgpt, thread);
  assert.equal(app.sent.length, 0);
});

test('Roundtable keeps the request identity for the completed participant’s link', async t => {
  const first = worker({}, false);
  t.after(first.close);
  await first.ready;
  void first.send('roundtable');
  await waitUntil(() => first.sent.length === 1, 'first Roundtable participant');
  const request = first.sent[0];
  const url = 'https://claude.ai/chat/opening';
  first.updateTab(request.tabId, { url });
  first.complete(request);
  await waitUntil(() => first.sent.length === 2, 'second Roundtable participant');
  assert.equal(checkpoint(first).contributions[0].requestId, request.requestId);

  const app = worker(first.local, false, {}, [], { session: first.session, resumeSnapshot: completed });
  t.after(app.close);
  await app.command(reconnect);
  await waitUntil(() => app.sent.length === 1, 'next Roundtable participant');
  assert.equal((await app.command(getUrls)).claude, url);
});
