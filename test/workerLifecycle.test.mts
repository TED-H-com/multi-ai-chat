import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeError } from '../src/shared/errors.ts';
import { createWorkflowCheckpoint } from '../src/shared/workflowCheckpoint.ts';
import { worker, waitUntil, completeRemaining } from './helpers/workerHarness.mts';

for (const failure of ['closed port', 'closed port after repair', 'missing acknowledgement']) {
  test(`manual recovery refuses Retry after a ${failure}`, async (t) => {
    const app = worker({}, false);
    t.after(app.close);
    await app.ready;
    app.holdSendAcknowledgements(() => {
      if (failure === 'missing acknowledgement') return undefined;
      if (failure === 'closed port after repair' && app.sent.length === 1) {
        throw new Error('Could not establish connection. Receiving end does not exist.');
      }
      throw new Error('The message port closed before a response was received.');
    });
    const running = app.send('debate');
    await waitUntil(() => app.broadcasts.some(m => m.action === 'STEP_RECOVERY_REQUIRED'), 'delivery recovery');
    const recovery = app.broadcasts.find(m => m.action === 'STEP_RECOVERY_REQUIRED')!.payload;
    assert.equal(decodeError(recovery.reason)?.key, 'error.send_unconfirmed');
    assert.equal(recovery.retryAllowed, false);
    assert.equal(app.broadcasts.find(m => m.payload?.stage === 'recovery_required')?.payload.submission, 'uncertain');
    assert.equal((app.local.multiAiWorkflowCheckpoint as any).current.submission, 'uncertain');
    const retry = await app.command({ action: 'RESOLVE_STEP_RECOVERY', payload: { ...recovery, action: 'retry', retryAllowed: true } });
    assert.equal(retry.ok, false);
    assert.equal((await app.command({ action: 'RESOLVE_STEP_RECOVERY', payload: { ...recovery, action: 'cancel' } })).ok, true);
    await running;
    assert.equal(app.sent.length, failure === 'closed port after repair' ? 2 : 1);
  });
}

test('manual recovery still allows Retry when document lookup failed before dispatch', async (t) => {
  const app = worker({}, false);
  t.after(app.close);
  await app.ready;
  const documentId = app.documentId(1);
  app.setDocumentId(1);
  const running = app.send('debate');
  await waitUntil(() => app.broadcasts.some(m => m.action === 'STEP_RECOVERY_REQUIRED'), 'document lookup recovery');
  const recovery = app.broadcasts.find(m => m.action === 'STEP_RECOVERY_REQUIRED')!.payload;
  assert.equal(app.sent.length, 0);
  assert.equal(recovery.retryAllowed, true);
  app.setDocumentId(1, documentId);
  assert.equal((await app.command({ action: 'RESOLVE_STEP_RECOVERY', payload: { ...recovery, action: 'retry' } })).ok, true);
  await completeRemaining(app, running);
  assert.equal(app.sent[0].provider, recovery.provider);
  assert.notEqual(app.sent[0].requestId, recovery.failedRequestId);
});

test('cancelling during the recovery diagnostic leaves no prompt or timer', async (t) => {
  const app = worker({}, false);
  t.after(app.close);
  await app.ready;
  let release: (() => void) | undefined;
  app.holdBroadcasts(message => {
    if (message.action === 'WORKFLOW_DIAGNOSTIC' && message.payload.stage === 'recovery_required') {
      return new Promise<void>(resolve => { release = resolve; });
    }
  });
  const running = app.send('debate');
  await waitUntil(() => app.sent.length === 1, 'first Debate request');
  app.fail(app.sent[0]);
  await waitUntil(() => !!release, 'held recovery diagnostic');
  const cancelled = await app.command({
    action: 'CANCEL_WORKFLOW',
    payload: { workflowId: app.sent[0].workflowId, sessionId: 'session', clientId: 'client' },
  });
  assert.equal(cancelled.ok, true);
  release!();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.pendingTimerCount(), 0);
  assert.equal(app.broadcasts.some(m => m.action === 'STEP_RECOVERY_REQUIRED'), false);
  await running;
  assert.equal((await app.command({ action: 'OPEN_LOGIN', provider: 'claude', payload: { fresh: true } })).ok, true);
});

for (const operation of ['start', 'restore']) {
  for (const area of ['session', 'local']) {
    test(`a ${area} quota error during workflow ${operation} releases the workflow and allows connection changes`, async (t) => {
      const scope = { workflowId: crypto.randomUUID(), sessionId: 'session', clientId: 'client' };
      const checkpoint = createWorkflowCheckpoint({
        ...scope, mode: 'debate', text: 'Hello', recovery: { enabled: false, policy: 'safe' },
      });
      const restoring = operation === 'restore';
      const key = area === 'session' ? 'multiAiActiveWorkflow' : 'multiAiWorkflowCheckpoint';
      let rejected = false;
      const app = worker(restoring ? { multiAiWorkflowCheckpoint: checkpoint } : {}, false, {}, [], {
        session: restoring ? { multiAiActiveWorkflow: { ...scope, startedAt: checkpoint.createdAt } } : {},
        metaHostPermitted: true,
        beforeStorageSet(storage, updates) {
          if (storage === area && key in updates) {
            rejected = true;
            throw new Error('QUOTA_BYTES exceeded');
          }
        },
      });
      t.after(app.close);
      await app.ready;
      if (restoring) {
        await app.command({ action: 'GET_CONNECTIONS', payload: { sessionId: scope.sessionId, clientId: 'reopened' } });
        await waitUntil(() => rejected && !app.session.multiAiActiveWorkflow && !app.local.multiAiWorkflowCheckpoint, 'restore rollback');
        assert.ok(app.broadcasts.some(m => m.provider === 'system' && /QUOTA_BYTES/.test(m.payload)));
        assert.ok(app.broadcasts.some(m => m.action === 'WORKFLOW_STATUS' && m.payload.done && m.payload.clientId === 'reopened'));
      } else {
        const result = await app.send('debate', undefined, scope);
        assert.equal(result.ok, false);
        assert.match(result.error, /QUOTA_BYTES/);
      }
      assert.equal(rejected, true);
      assert.equal(app.sent.length, 0);
      assert.equal(app.session.multiAiActiveWorkflow, undefined);
      assert.equal(app.local.multiAiWorkflowCheckpoint, undefined);
      assert.equal((await app.command({ action: 'OPEN_LOGIN', provider: 'claude', payload: { fresh: true } })).ok, true);
      assert.equal((await app.command({ action: 'SET_STANDBY_PROVIDER', payload: { standbyProvider: 'grok' } })).ok, true);
      const cancel = await app.command({ action: 'CANCEL_WORKFLOW', payload: { ...scope, clientId: restoring ? 'reopened' : scope.clientId } });
      assert.equal(cancel.ok, false);
    });
  }
}

test('a delayed restore rollback keeps the replacement workflow active', async (t) => {
  const checkpoint = createWorkflowCheckpoint({
    workflowId: crypto.randomUUID(), sessionId: 'session', clientId: 'client',
    mode: 'debate', text: 'Hello', recovery: { enabled: false, policy: 'safe' },
  });
  const app = worker({ multiAiWorkflowCheckpoint: checkpoint }, false, {}, [], {
    beforeStorageSet(_area, updates) {
      if ((updates.multiAiActiveWorkflow as any)?.workflowId === checkpoint.workflowId) throw new Error('QUOTA_BYTES exceeded');
    },
  });
  t.after(app.close);
  await app.ready;
  let release: (() => void) | undefined;
  app.holdSessionGets(() => new Promise<void>(resolve => { release = resolve; }));
  await app.command({ action: 'GET_CONNECTIONS', payload: { sessionId: 'session', clientId: 'reopened' } });
  await waitUntil(() => !!release, 'restore rollback reading the marker');
  const workflowId = crypto.randomUUID();
  const running = app.send('free', ['chatgpt'], { workflowId });
  await new Promise(resolve => setImmediate(resolve));
  app.holdSessionGets();
  release!();
  await waitUntil(() => app.sent.length === 1, 'replacement request');
  assert.equal(app.sent[0].workflowId, workflowId);
  assert.equal((app.session.multiAiActiveWorkflow as any).workflowId, workflowId);
  assert.equal((app.local.multiAiWorkflowCheckpoint as any).workflowId, workflowId);
  await completeRemaining(app, running);
});
