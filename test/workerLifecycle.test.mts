import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeError } from '../src/shared/errors.ts';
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
