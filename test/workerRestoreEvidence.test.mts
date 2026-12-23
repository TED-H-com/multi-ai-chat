import assert from 'node:assert/strict';
import test from 'node:test';
import { AI_PROVIDERS } from '../src/shared/constants.ts';
import { encodeError } from '../src/shared/errors.ts';
import type { WorkflowCheckpoint } from '../src/shared/workflowCheckpoint.ts';
import { worker, waitUntil, completeRemaining } from './helpers/workerHarness.mts';

const reconnect = { action: 'GET_CONNECTIONS', payload: { clientId: 'panel-2', sessionId: 'session' } };

test('a cancelled restore cannot put its completed answer in a newer workflow', async t => {
  const first = worker({}, false);
  t.after(first.close);
  await first.ready;
  void first.send('coding');
  await waitUntil(() => first.sent.length === 1, 'first workflow checkpoint');

  const app = worker(first.local, false, {}, [], {
    session: first.session,
    resumeSnapshot: { state: 'response_complete', submission: 'submitted', response: 'answer from A' },
  });
  t.after(app.close);
  await app.ready;
  const probe = Promise.withResolvers<void>();
  let probing = false;
  app.holdDocumentProbes(() => {
    probing = true;
    return probe.promise;
  });
  await app.command(reconnect);
  await waitUntil(() => probing, 'restore document probe');
  app.holdDocumentProbes();
  const cancelled = await app.command({ action: 'CANCEL_WORKFLOW', payload: { ...reconnect.payload, workflowId: first.sent[0].workflowId } });
  assert.equal(cancelled.ok, true);
  const running = app.send('coding');
  await waitUntil(() => app.sent.length === 1, 'replacement workflow');
  const before = structuredClone(app.local.multiAiWorkflowCheckpoint);
  probe.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(structuredClone(app.local.multiAiWorkflowCheckpoint), before);
  assert.equal(app.broadcasts.some(message => message.payload === 'answer from A'), false);
  await completeRemaining(app, running);
});

type App = ReturnType<typeof worker>;

function checkpoint(app: App) {
  return app.local.multiAiWorkflowCheckpoint as WorkflowCheckpoint;
}

function reportState(app: App, request: App['sent'][number], state: string, submission: string) {
  const { provider, requestId, workflowId, tabId, documentId } = request;
  app.receive({ action: 'PROVIDER_REQUEST_STATE', provider, requestId, workflowId, payload: { state, submission } }, {
    tab: { id: tabId, url: AI_PROVIDERS[provider as keyof typeof AI_PROVIDERS].url }, documentId, frameId: 0,
  });
}

function recovery(app: App) {
  return app.broadcasts.find(message => message.action === 'STEP_RECOVERY_REQUIRED')?.payload;
}

test('failed pending and accepted writes cannot replay a submitted turn on restart', async t => {
  const rejected: string[] = [];
  const first = worker({}, false, {}, [], {
    beforeLocalSet(updates) {
      const state = (updates.multiAiWorkflowCheckpoint as WorkflowCheckpoint)?.current?.state;
      if (state === 'submission_pending' || state === 'submission_accepted') {
        rejected.push(state);
        throw new Error('QUOTA_BYTES exceeded');
      }
    },
  });
  t.after(first.close);
  await first.ready;
  void first.send('coding');
  await waitUntil(() => first.sent.length === 1, 'dispatch');
  const request = first.sent[0];
  reportState(first, request, 'prompt_inserted', 'not_submitted');
  reportState(first, request, 'submission_pending', 'uncertain');
  reportState(first, request, 'submission_accepted', 'submitted');
  await waitUntil(() => rejected.length === 2, 'both rejected writes');
  assert.deepEqual(rejected, ['submission_pending', 'submission_accepted']);
  assert.equal(checkpoint(first).current?.submission, 'uncertain');

  const app = worker(first.local, false, {}, [], { session: first.session });
  t.after(app.close);
  await app.ready;
  await app.command(reconnect);
  await waitUntil(() => recovery(app) || app.sent.length > 0, 'recovery after quota errors');
  assert.equal(app.sent.length, 0);
  assert.equal(recovery(app).retryAllowed, false);
  assert.equal(checkpoint(app).current?.submission, 'uncertain');
});

test('a replaced document cannot disprove a send after the last prompt-inserted report', async t => {
  const first = worker({}, false);
  t.after(first.close);
  await first.ready;
  void first.send('roundtable', undefined, { recovery: { enabled: true, policy: 'safe' } });
  await waitUntil(() => first.sent.length === 1, 'dispatch');
  const request = first.sent[0];
  assert.equal(checkpoint(first).current?.submission, 'uncertain');
  reportState(first, request, 'prompt_inserted', 'not_submitted');
  await waitUntil(() => checkpoint(first).current?.state === 'prompt_inserted', 'last persisted progress');
  assert.equal(checkpoint(first).current?.submission, 'uncertain');

  const app = worker(first.local, false, {}, [], { session: first.session });
  t.after(app.close);
  await app.ready;
  app.setDocumentId(request.tabId, 'new-document');
  await app.command(reconnect);
  await waitUntil(() => recovery(app) || app.sent.length > 0, 'decision after document replacement');
  assert.equal(app.sent.length, 0);
  assert.equal(recovery(app).retryAllowed, false);
  assert.equal(checkpoint(app).current?.submission, 'uncertain');
});

test('an idle script cannot authorize replay of a legacy prompt-inserted checkpoint', async t => {
  const first = worker({}, false);
  t.after(first.close);
  await first.ready;
  void first.send('coding');
  await waitUntil(() => first.sent.length === 1, 'dispatch');
  const legacy = structuredClone(checkpoint(first));
  legacy.current!.state = 'prompt_inserted';
  legacy.current!.submission = 'not_submitted';

  const app = worker({ multiAiWorkflowCheckpoint: legacy }, false, {}, [], { session: first.session });
  t.after(app.close);
  await app.ready;
  await app.command(reconnect);
  await waitUntil(() => recovery(app) || app.sent.length > 0, 'legacy request decision');
  assert.equal(app.sent.length, 0);
  assert.equal(recovery(app).retryAllowed, false);
});

test('provider delivery waits for durable dispatch risk and stops if that write fails', async t => {
  const app = worker({}, false, {}, [], {
    beforeLocalSet(updates) {
      const current = (updates.multiAiWorkflowCheckpoint as WorkflowCheckpoint)?.current;
      if (current?.submission === 'uncertain') throw new Error('QUOTA_BYTES exceeded');
    },
  });
  t.after(app.close);
  await app.ready;
  const running = app.send('coding');
  await waitUntil(() => app.sent.length > 0 || app.broadcasts.some(message => message.payload?.done), 'dispatch or stop');
  assert.equal(app.sent.length, 0);
  await running;
});

test('closing a resumed tab after acceptance preserves submitted evidence and disables Retry', async t => {
  const first = worker({}, false);
  t.after(first.close);
  await first.ready;
  void first.send('coding');
  await waitUntil(() => first.sent.length === 1, 'first send');
  const request = first.sent[0];
  const stored = structuredClone(checkpoint(first));
  stored.current!.state = 'prompt_inserted';
  stored.current!.submission = 'not_submitted';

  const app = worker({ multiAiWorkflowCheckpoint: stored }, false, {}, [], {
    session: first.session,
    resumeSnapshot: { state: 'prompt_inserted', submission: 'not_submitted' },
  });
  t.after(app.close);
  await app.ready;
  await app.command(reconnect);
  await waitUntil(() => app.pendingResponseCount() === 1 && checkpoint(app).current?.documentId === request.documentId, 'resumed request');
  reportState(app, request, 'submission_accepted', 'submitted');
  app.removeTab(request.tabId);
  await waitUntil(() => recovery(app), 'tab closed recovery');
  assert.equal(recovery(app).retryAllowed, false);
  assert.equal(checkpoint(app).current?.submission, 'submitted');
  assert.equal(checkpoint(app).failures.at(-1)?.submission, 'submitted');
  assert.equal((await app.command({ action: 'RESOLVE_STEP_RECOVERY', payload: { ...recovery(app), action: 'retry' } })).ok, false);
  assert.equal(app.sent.length, 0);
});

test('a failed document probe preserves accepted checkpoint evidence', async t => {
  const first = worker({}, false);
  t.after(first.close);
  await first.ready;
  void first.send('coding');
  await waitUntil(() => first.sent.length === 1, 'first send');
  const request = first.sent[0];
  reportState(first, request, 'submission_accepted', 'submitted');
  await waitUntil(() => checkpoint(first).current?.submission === 'submitted', 'accepted checkpoint');

  const app = worker(first.local, false, {}, [], { session: first.session });
  t.after(app.close);
  await app.ready;
  app.setDocumentId(request.tabId, undefined);
  await app.command(reconnect);
  await waitUntil(() => recovery(app), 'failed document probe recovery');
  assert.equal(checkpoint(app).current?.submission, 'submitted');
  assert.equal(checkpoint(app).failures.at(-1)?.submission, 'submitted');
  assert.equal(recovery(app).retryAllowed, false);
});

test('a late failure cannot erase acceptance from the resumed provider snapshot', async t => {
  const first = worker({}, false);
  t.after(first.close);
  await first.ready;
  void first.send('coding');
  await waitUntil(() => first.sent.length === 1, 'first send');

  const app = worker(first.local, false, {}, [], {
    session: first.session,
    resumeSnapshot: { state: 'submission_accepted', submission: 'submitted' },
  });
  t.after(app.close);
  await app.ready;
  await app.command(reconnect);
  await waitUntil(() => checkpoint(app).current?.state === 'submission_accepted', 'accepted snapshot');
  reportState(app, first.sent[0], 'recoverable_failure', 'not_submitted');
  await waitUntil(() => checkpoint(app).current?.state === 'recoverable_failure', 'weaker failure state');
  assert.equal(checkpoint(app).current?.submission, 'submitted');
});

test('a pending draft decision survives provider reload and requires a fresh manual Retry', async t => {
  const first = worker({}, false);
  t.after(first.close);
  await first.ready;
  void first.send('debate', undefined, { recovery: { enabled: false, policy: 'safe' } });
  await waitUntil(() => first.sent.length === 1, 'first send');
  const request = first.sent[0];
  const reason = encodeError('error.existing_draft', { provider: request.provider });
  reportState(first, request, 'existing_draft', 'not_submitted');
  first.fail(request, `[Error: ${reason}]`);
  await waitUntil(() => recovery(first), 'original draft decision');

  const app = worker(first.local, false, {}, [], { session: first.session });
  t.after(app.close);
  await app.ready;
  app.setDocumentId(request.tabId, 'reloaded-document');
  await app.command(reconnect);
  await waitUntil(() => recovery(app) || app.sent.length > 0, 'restored draft decision');
  assert.equal(app.sent.length, 0);
  const decision = recovery(app);
  assert.equal(decision.reason, reason);
  assert.equal(decision.retryAllowed, true);
  assert.equal(decision.failedRequestId, request.requestId);
  assert.notEqual(decision.recoveryId, recovery(first).recoveryId);
  assert.equal(checkpoint(app).failures.length, 1);
  assert.equal((await app.command({ action: 'RESOLVE_STEP_RECOVERY', payload: { ...recovery(first), action: 'retry' } })).ok, false);
  assert.equal((await app.command({ action: 'RESOLVE_STEP_RECOVERY', payload: { ...decision, action: 'retry' } })).ok, true);
  await waitUntil(() => app.sent.length === 1, 'user-authorized draft retry');
  assert.notEqual(app.sent[0].requestId, request.requestId);
  assert.equal(app.sent[0].payload.text, request.payload.text);
});

test('a legacy manual insertion failure still needs a decision after reload', async t => {
  const first = worker({}, false);
  t.after(first.close);
  await first.ready;
  void first.send('coding');
  await waitUntil(() => first.sent.length === 1, 'first send');
  const request = first.sent[0];
  first.fail(request, `[Error: ${encodeError('error.existing_draft', { provider: request.provider })}]`);
  await waitUntil(() => recovery(first), 'saved failure');
  const legacy = structuredClone(checkpoint(first));
  legacy.current!.state = 'recoverable_failure';

  const app = worker({ multiAiWorkflowCheckpoint: legacy }, false, {}, [], { session: first.session });
  t.after(app.close);
  await app.ready;
  await app.command(reconnect);
  await waitUntil(() => recovery(app) || app.sent.length > 0, 'legacy decision');
  assert.equal(app.sent.length, 0);
  assert.equal(recovery(app).retryAllowed, true);
  assert.equal(recovery(app).failureKind, 'prompt_insertion');
  assert.equal(checkpoint(app).failures.length, 1);
});

for (const mode of ['coding', 'roundtable'] as const) {
  for (const restart of [false, true]) {
    test(`${mode} allows two total insertion attempts ${restart ? 'across a restart' : 'without a restart'}`, async t => {
      const first = worker({}, false);
      t.after(first.close);
      await first.ready;
      void first.send(mode, undefined, { recovery: { enabled: true, policy: 'safe' } });
      await waitUntil(() => first.sent.length === 1, 'first attempt');
      const request = first.sent[0];
      const turnKey = checkpoint(first).current!.turnKey;
      const response = `[Error: ${encodeError('error.input_not_found', { provider: request.provider })}]`;
      assert.equal(checkpoint(first).current?.attempt, 1);

      let app = first;
      if (restart) {
        app = worker(first.local, false, {}, [], {
          session: first.session,
          resumeSnapshot: { state: 'recoverable_failure', submission: 'not_submitted', response },
        });
        t.after(app.close);
        await app.ready;
        await app.command(reconnect);
      } else {
        first.fail(request, response);
      }
      const retryIndex = restart ? 0 : 1;
      await waitUntil(() => app.sent.length > retryIndex, 'one automatic retry');
      const retry = app.sent[retryIndex];
      assert.equal(retry.payload.text, request.payload.text);
      assert.notEqual(retry.requestId, request.requestId);
      const attempt = checkpoint(app).current?.attempt;
      app.fail(retry, response);
      await waitUntil(() => app.sent.length > retryIndex + 1, 'next turn after the second failure');
      assert.notEqual(checkpoint(app).current?.turnKey, turnKey);
      assert.equal(attempt, 2);
      assert.equal(checkpoint(app).current?.attempt, 1);
      assert.deepEqual(Array.from(checkpoint(app).failures, failure => failure.attempt), [1, 2]);
      assert.equal(checkpoint(app).contributions.find(item => item.turnKey === turnKey)?.status, 'unavailable');
    });
  }
}

test('Strict recovery counts a failure only once when the worker restarts during backoff', async t => {
  const first = worker({}, false);
  t.after(first.close);
  await first.ready;
  void first.send('coding', undefined, { recovery: { enabled: true, policy: 'strict' } });
  await waitUntil(() => first.sent.length === 1, 'first attempt');
  const request = first.sent[0];
  const response = `[Error: ${encodeError('error.input_not_found', { provider: request.provider })}]`;
  first.fail(request, response);
  await waitUntil(() => first.broadcasts.some(message => message.payload?.key === 'workflow.recovering'), 'retry backoff');
  first.close();

  const app = worker(first.local, false, {}, [], {
    session: first.session,
    resumeSnapshot: { state: 'recoverable_failure', submission: 'not_submitted', response },
  });
  t.after(app.close);
  await app.ready;
  await app.command(reconnect);
  await waitUntil(() => app.sent.length === 1, 'resumed retry');
  const delivery = app.broadcasts.find(message => message.payload?.stage === 'delivery_requested');
  assert.equal(delivery.payload.attempt, 2);
  app.fail(app.sent[0], response);
  await waitUntil(() => recovery(app) || app.sent.length > 1, 'Strict recovery after two attempts');
  assert.equal(app.sent.length, 1);
  assert.equal(recovery(app).retryAllowed, true);
  assert.deepEqual(Array.from(checkpoint(app).failures, failure => failure.attempt), [1, 2]);
});

test('a submitted prompt saves its chat link when the reply fails after a worker restart', async t => {
  const first = worker({}, false);
  t.after(first.close);
  await first.ready;
  void first.send('coding');
  await waitUntil(() => first.sent.length === 1, 'dispatch');
  const request = first.sent[0];
  reportState(first, request, 'submission_accepted', 'submitted');
  await waitUntil(() => checkpoint(first).current?.submission === 'submitted', 'accepted checkpoint');

  const app = worker(first.local, false, {}, [], {
    session: first.session,
    resumeSnapshot: { state: 'generating', submission: 'submitted' },
  });
  t.after(app.close);
  await app.ready;
  const thread = new URL('/c/created-by-this-prompt', AI_PROVIDERS[request.provider as keyof typeof AI_PROVIDERS].url).href;
  app.updateTab(request.tabId, { url: thread });
  await app.command(reconnect);
  await waitUntil(() => app.pendingResponseCount() === 1, 'resumed request');
  const sender = { tab: { id: request.tabId, url: thread } };
  app.receive({ ...request, action: 'RESPONSE_CHUNK', payload: 'partial' }, sender);
  app.receive({ ...request, action: 'RESPONSE_DONE', payload: '[Error: quota]' }, sender);
  await waitUntil(() => !!recovery(app), 'decision after the failed reply');
  assert.equal(recovery(app).retryAllowed, false);
  assert.equal((await app.command({ action: 'GET_PROVIDER_URLS' }))[request.provider], thread);
});
