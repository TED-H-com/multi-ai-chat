import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { AI_PROVIDERS } from '../src/shared/constants.ts';
import { encodeError } from '../src/shared/errors.ts';
import type { WorkflowCheckpoint } from '../src/shared/workflowCheckpoint.ts';
import { worker, waitUntil } from './helpers/workerHarness.mts';

type App = ReturnType<typeof worker>;

function checkpoint(app: App) {
  return app.local.multiAiWorkflowCheckpoint as WorkflowCheckpoint;
}

function recovery(app: App) {
  return app.broadcasts.find(message => message.action === 'STEP_RECOVERY_REQUIRED')?.payload;
}

async function startDebate(t: TestContext) {
  const app = worker({}, false);
  t.after(app.close);
  await app.ready;
  void app.send('debate');
  await waitUntil(() => app.sent.length === 1, 'first debate turn');
  return app;
}

function reportState(app: App, request: App['sent'][number], state: string, submission: string) {
  const { provider, tabId, documentId } = request;
  app.receive({ ...request, action: 'PROVIDER_REQUEST_STATE', payload: { state, submission } }, {
    tab: { id: tabId, url: AI_PROVIDERS[provider as keyof typeof AI_PROVIDERS].url }, documentId, frameId: 0,
  });
}

for (const key of ['error.send_unconfirmed', 'error.send_failed', 'error.not_ready']) {
  for (const reported of [true, false]) {
    test(`${key} ${reported ? 'allows Retry with scoped proof of no Send' : 'alone cannot authorize Retry'}`, async t => {
      const app = await startDebate(t);
      const request = app.sent[0];
      if (reported) reportState(app, request, 'recoverable_failure', 'not_submitted');
      app.fail(request, `[Error: ${encodeError(key)}]`);
      await waitUntil(() => recovery(app), 'recovery decision');
      assert.equal(recovery(app).retryAllowed, reported);
      assert.equal(checkpoint(app).current?.submission, reported ? 'not_submitted' : 'uncertain');
    });
  }
}

for (const state of ['submission_pending', 'submission_accepted', 'generating', 'response_complete']) {
  test(`a late failure cannot undo ${state} and allow Retry`, async t => {
    const app = await startDebate(t);
    const request = app.sent[0];
    const evidence = state === 'submission_pending' ? 'uncertain' : 'submitted';
    reportState(app, request, state, evidence);
    reportState(app, request, 'recoverable_failure', 'not_submitted');
    app.fail(request, `[Error: ${encodeError('error.send_unconfirmed')}]`);
    await waitUntil(() => recovery(app), 'recovery decision');
    assert.equal(recovery(app).retryAllowed, false);
    assert.equal(checkpoint(app).current?.submission, evidence);
  });
}

for (const field of ['documentId', 'workflowId']) {
  test(`a failure report with another ${field} cannot authorize Retry`, async t => {
    const app = await startDebate(t);
    const request = app.sent[0];
    reportState(app, { ...request, [field]: 'other' }, 'recoverable_failure', 'not_submitted');
    app.fail(request, `[Error: ${encodeError('error.send_failed')}]`);
    await waitUntil(() => recovery(app), 'recovery decision');
    assert.equal(recovery(app).retryAllowed, false);
  });
}

const reconnect = { action: 'GET_CONNECTIONS', payload: { clientId: 'reopened', sessionId: 'session' } };

async function refusedCommand(t: TestContext, key = 'error.response_in_progress', enabled = false) {
  const app = worker({}, false);
  t.after(app.close);
  await app.ready;
  app.holdSendAcknowledgements(({ provider }) => ({ ok: false, error: encodeError(key, { provider }) }));
  void app.send('debate', undefined, { recovery: { enabled, policy: 'strict' } });
  await waitUntil(() => recovery(app), 'command refusal');
  assert.equal(recovery(app).retryAllowed, true);
  return app;
}

async function restart(t: TestContext, first: App, resumeSnapshot?: NonNullable<Parameters<typeof worker>[4]>['resumeSnapshot']) {
  first.close();
  const app = worker(first.local, false, {}, [], { session: first.session, resumeSnapshot });
  t.after(app.close);
  await app.ready;
  await app.command(reconnect);
  return app;
}

async function restoredDecision(app: App) {
  await waitUntil(() => recovery(app) || app.sent.length, 'restored decision');
  assert.equal(app.sent.length, 0);
  assert.ok(recovery(app));
  return recovery(app);
}

for (const key of ['error.response_in_progress', 'error.not_ready']) {
  for (const enabled of [false, true]) {
    test(`${key} keeps manual Retry after restart with recovery ${enabled ? 'Strict' : 'off'}`, async t => {
      const first = await refusedCommand(t, key, enabled);
      const app = await restart(t, first);
      const decision = await restoredDecision(app);
      assert.equal(decision.retryAllowed, true);
      assert.equal(decision.reason, recovery(first).reason);
      assert.equal(decision.failedRequestId, first.sent[0].requestId);
      assert.equal(checkpoint(app).current?.submission, 'not_submitted');
      assert.equal(checkpoint(app).failures.length, 1);
      assert.equal((await app.command({ action: 'RESOLVE_STEP_RECOVERY', payload: { ...decision, action: 'retry' } })).ok, true);
      await waitUntil(() => app.sent.length === 1, 'user retry');
      assert.notEqual(app.sent[0].requestId, decision.failedRequestId);
      assert.equal(app.sent[0].payload.text, first.sent[0].payload.text);
    });
  }
}

test('a disabled Send control keeps its refusal after the provider tab closes', async t => {
  const first = await startDebate(t);
  const request = first.sent[0];
  reportState(first, request, 'recoverable_failure', 'not_submitted');
  const reason = encodeError('error.send_action_disabled', { provider: request.provider });
  first.fail(request, `[Error: ${reason}]`);
  await waitUntil(() => recovery(first), 'disabled Send');
  first.close();
  const app = worker(first.local, false, {}, [request.provider], { session: first.session });
  t.after(app.close);
  await app.ready;
  await app.command(reconnect);
  const decision = await restoredDecision(app);
  assert.equal(decision.retryAllowed, true);
  assert.equal(decision.reason, reason);
  assert.equal(checkpoint(app).failures.length, 1);
});

test('exhausted Strict insertion recovery keeps its reason and waits for the user after restart', async t => {
  const first = worker({}, false);
  t.after(first.close);
  await first.ready;
  void first.send('debate', undefined, { recovery: { enabled: true, policy: 'strict' } });
  for (let attempt = 1; attempt <= 2; attempt++) {
    await waitUntil(() => first.sent.length === attempt, 'insertion attempt');
    const request = first.sent[attempt - 1];
    const reason = encodeError('error.input_injection_failed', { provider: request.provider, detail: `attempt ${attempt}` });
    first.fail(request, `[Error: ${reason}]`);
  }
  await waitUntil(() => recovery(first), 'exhausted Strict recovery');
  const app = await restart(t, first);
  const decision = await restoredDecision(app);
  assert.equal(decision.retryAllowed, true);
  assert.equal(decision.reason, recovery(first).reason);
  assert.deepEqual(Array.from(checkpoint(app).failures, failure => failure.attempt), [1, 2]);
});

for (const state of ['prompt_inserting', 'prompt_inserted']) {
  test(`an idle page cannot authorize Retry for an unsettled ${state} checkpoint`, async t => {
    const first = await startDebate(t);
    reportState(first, first.sent[0], state, 'not_submitted');
    await waitUntil(() => checkpoint(first).current?.documentId === first.sent[0].documentId, 'insertion report');
    assert.equal(checkpoint(first).failures.length, 0);
    const app = await restart(t, first);
    assert.equal((await restoredDecision(app)).retryAllowed, false);
    assert.equal(checkpoint(app).current?.submission, 'uncertain');
  });
}

function removeRefusalDetails(saved: WorkflowCheckpoint) {
  const failure = saved.failures[0];
  delete failure.requestId;
  delete failure.reason;
  delete failure.settledBeforeDispatch;
}

for (const key of ['error.existing_draft', 'error.input_injection_failed']) {
  test(`a legacy ${key} decision survives an idle page`, async t => {
    const first = await startDebate(t);
    const request = first.sent[0];
    first.fail(request, `[Error: ${encodeError(key, { provider: request.provider })}]`);
    await waitUntil(() => recovery(first), 'insertion failure');
    const saved = structuredClone(checkpoint(first));
    removeRefusalDetails(saved);
    first.local.multiAiWorkflowCheckpoint = saved;
    const app = await restart(t, first);
    const decision = await restoredDecision(app);
    assert.equal(decision.retryAllowed, true);
    assert.equal(decision.reason, key === 'error.existing_draft' ? recovery(first).reason : encodeError('recovery.failure.prompt_insertion'));
    assert.equal(checkpoint(app).failures.length, 1);
  });
}

for (const field of ['legacy', 'requestId', 'turnKey', 'provider', 'attempt', 'settledBeforeDispatch']) {
  test(`an idle page needs a matching settled refusal to allow Retry (${field})`, async t => {
    const first = await refusedCommand(t);
    const saved = structuredClone(checkpoint(first));
    const failure = saved.failures[0];
    if (field === 'legacy') removeRefusalDetails(saved);
    else if (field === 'attempt') failure.attempt++;
    else if (field === 'settledBeforeDispatch') failure.settledBeforeDispatch = false;
    else if (field === 'provider') failure.provider = 'claude';
    else failure[field] = 'other';
    first.local.multiAiWorkflowCheckpoint = saved;
    const app = await restart(t, first);
    assert.equal((await restoredDecision(app)).retryAllowed, false);
  });
}

for (const state of ['submission_pending', 'submission_accepted', 'generating', 'uncertain_submission']) {
  test(`a resumed ${state} snapshot overrides a recorded refusal`, async t => {
    const first = await refusedCommand(t);
    const submission = state === 'submission_pending' || state === 'uncertain_submission' ? 'uncertain' : 'submitted';
    const app = await restart(t, first, { state, submission });
    if (state !== 'uncertain_submission') {
      await waitUntil(() => checkpoint(app).current?.state === state || recovery(app), 'resumed submission');
      assert.equal(checkpoint(app).current?.state, state);
      app.removeTab(first.sent[0].tabId);
    }
    assert.equal((await restoredDecision(app)).retryAllowed, false);
    assert.equal(checkpoint(app).current?.submission, submission);
    assert.equal(checkpoint(app).failures.at(-1)?.submission, submission);
  });
}

test('a completed answer overrides a saved refusal without replaying its prompt', async t => {
  const first = await refusedCommand(t);
  const response = 'original argument';
  const app = await restart(t, first, { state: 'response_complete', submission: 'submitted', response });
  await waitUntil(() => app.sent.length || recovery(app), 'next debate turn');
  assert.equal(app.sent[0]?.provider, 'claude');
  assert.equal(checkpoint(app).contributions[0]?.text, response);
});

for (const state of ['submission_pending', 'submission_accepted']) {
  test(`a checkpoint with later ${state} evidence cannot restore a stale refusal`, async t => {
    const first = await refusedCommand(t);
    const saved = structuredClone(checkpoint(first));
    saved.current!.state = state;
    saved.current!.submission = state === 'submission_pending' ? 'uncertain' : 'submitted';
    first.local.multiAiWorkflowCheckpoint = saved;
    const app = await restart(t, first);
    assert.equal((await restoredDecision(app)).retryAllowed, false);
    assert.equal(checkpoint(app).current?.submission, saved.current!.submission);
  });
}

test('a Strict draft decision cannot become an automatic insertion retry on restore', async t => {
  const first = worker({}, false);
  t.after(first.close);
  await first.ready;
  void first.send('debate', undefined, { recovery: { enabled: true, policy: 'strict' } });
  await waitUntil(() => first.sent.length === 1, 'first debate turn');
  const request = first.sent[0];
  const reason = encodeError('error.existing_draft', { provider: request.provider });
  first.fail(request, `[Error: ${reason}]`);
  await waitUntil(() => recovery(first), 'draft decision');
  const app = await restart(t, first, { state: 'recoverable_failure', submission: 'not_submitted' });
  const decision = await restoredDecision(app);
  assert.equal(decision.reason, reason);
  assert.equal(decision.retryAllowed, true);
  assert.equal(checkpoint(app).failures.length, 1);
});

const entry = 'https://chatgpt.com/';
const original = 'https://chatgpt.com/c/original';
const unrelated = 'https://chatgpt.com/c/unrelated';

for (const { name, saved, url, expected } of [
  { name: 'an entry URL and an older script cannot identify another thread', saved: entry },
  { name: 'the completion URL identifies the original thread after a chat switch', saved: entry, url: original, expected: original },
  { name: 'a missing completion URL leaves a missing link', saved: undefined },
  { name: 'an already recorded thread wins over a different snapshot URL', saved: original, url: unrelated, expected: original },
  { name: 'a foreign snapshot host cannot supply a thread', url: 'https://chatgpt.com.example.org/c/wrong' },
]) {
  test(`restored answer links: ${name}`, async t => {
    const first = await startDebate(t);
    const request = first.sent[0];
    if (saved) {
      if (saved !== entry) {
        first.updateTab(request.tabId, { status: 'loading', url: saved });
        first.updateTab(request.tabId, { status: 'complete' });
      }
      first.receive({ ...request, action: 'PROVIDER_REQUEST_STATE', payload: {
        state: 'submission_accepted', submission: 'submitted',
      } }, { tab: { id: request.tabId, url: saved } });
      await waitUntil(() => checkpoint(first).providerUrls?.chatgpt?.url === saved, 'saved acceptance');
    }

    first.close();
    const resumeSnapshot = {
      state: 'response_complete', submission: 'submitted', response: 'original answer', ...(url ? { url } : {}),
    } as const;
    const app = worker(first.local, true, {}, [], { session: first.session, resumeSnapshot });
    t.after(app.close);
    await app.ready;
    app.updateTab(request.tabId, { status: 'loading', url: unrelated });
    app.updateTab(request.tabId, { status: 'complete' });
    assert.equal(app.documentId(request.tabId), request.documentId);
    await app.command(reconnect);
    await waitUntil(() => !checkpoint(app), 'debate completion');
    assert.ok(app.broadcasts.some(message => message.requestId === request.requestId && message.payload === 'original answer'));
    assert.equal(app.sent.some(message => message.provider === 'chatgpt'), false);
    const link = (await app.command({ action: 'GET_PROVIDER_URLS' })).chatgpt;
    assert.notEqual(link, unrelated);
    if (expected || !saved) assert.equal(link, expected);
  });
}
