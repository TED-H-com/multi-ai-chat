import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { decodeError } from '../src/shared/errors.ts';
import { worker } from './helpers/workerHarness.mts';

const panel = { sessionId: 'session', clientId: 'client' };
const content = { tab: { id: 1, url: 'https://chatgpt.com/' } };
const reconnect = { action: 'GET_CONNECTIONS', payload: { ...panel, clientId: 'reopened' } };

async function start(t: TestContext, mode: 'free' | 'debate') {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const app = worker({}, false);
  t.after(app.close);
  await app.ready;
  const running = app.send(mode, ['chatgpt']);
  await setImmediate();
  assert.equal(app.sent.length, 1);
  return { app, running, request: app.sent[0] };
}

test('a content tab and a stale panel cannot stop the current panel’s workflow', async t => {
  const { app, running, request } = await start(t, 'free');
  const payload = { ...panel, workflowId: request.workflowId };
  const stop = { action: 'CANCEL_WORKFLOW', payload };
  assert.equal((await app.command(stop, content)).ok, false);
  assert.equal((await app.command({ ...stop, payload: { ...payload, sessionId: 'older-chat' } })).ok, false);
  await app.command(reconnect);
  await setImmediate();
  assert.equal((await app.command(stop)).ok, false);
  assert.equal(app.stops.length, 0);
  app.complete(request, 'Still here');
  await running;
  assert.ok(app.broadcasts.some(message => message.action === 'RESPONSE_DONE'
    && message.requestId === request.requestId && message.payload === 'Still here'));
  assert.ok(app.broadcasts.some(message => message.payload?.clientId === 'reopened'
    && message.payload.done && !message.payload.cancelled));
});

test('Stop cancels a queued send without stopping the workflow already in progress', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const saving = Promise.withResolvers<void>();
  const app = worker({}, false, {}, [], { beforeLocalSet: () => saving.promise });
  t.after(app.close);
  await app.ready;
  const original = { ...panel, workflowId: crypto.randomUUID() };
  const running = app.send('free', ['chatgpt'], original);
  await setImmediate();
  const payload = { ...panel, workflowId: crypto.randomUUID() };
  const queued = app.send('free', ['grok'], payload);
  assert.equal((await app.command({ action: 'CANCEL_WORKFLOW', payload })).ok, true);
  saving.resolve();
  await setImmediate();
  assert.deepEqual(app.sent.map(message => message.workflowId), [original.workflowId]);
  assert.equal(app.stops.length, 0);
  app.complete(app.sent[0], 'Original answer');
  await Promise.all([running, queued]);
  assert.ok(app.broadcasts.some(message => message.payload === 'Original answer'));
  assert.equal((await app.command({ action: 'CANCEL_WORKFLOW', payload })).ok, false);
});

test('switching chats stops the active request and ignores its late reply', async t => {
  const { app, running, request } = await start(t, 'free');
  const result = await app.command({ action: 'RESET_PROVIDER_SESSIONS', payload: { providers: ['chatgpt'] } });
  assert.equal(result.ok, true);
  assert.deepEqual(app.stops.map(message => message.requestId), [request.requestId]);
  assert.deepEqual(app.navigated, [request.tabId]);
  app.complete(request, 'From the previous chat');
  await running;
  assert.equal(app.broadcasts.some(message => message.payload === 'From the previous chat'), false);
  assert.ok(app.broadcasts.some(message => message.payload?.workflowId === request.workflowId
    && message.payload.done && message.payload.cancelled));
  assert.deepEqual(structuredClone(await app.command({ action: 'GET_PROVIDER_URLS' })), {});
});

for (const presented of [false, true]) {
  const outcome = presented ? 'recovery_timeout' : 'recovery_unavailable';
  test(`a recovery deadline reports ${outcome} based on the current panel’s receipt`, async t => {
    const { app, running, request } = await start(t, 'debate');
    app.fail(request);
    await setImmediate();
    const receipt = (payload: unknown) => ({ action: 'STEP_RECOVERY_PRESENTED', payload });
    const original = app.broadcasts.find(message => message.action === 'STEP_RECOVERY_REQUIRED').payload;
    assert.equal((await app.command(receipt(original))).ok, true);
    await app.command(reconnect);
    await setImmediate();
    const current = app.broadcasts.find(message => message.action === 'STEP_RECOVERY_REQUIRED'
      && message.payload.clientId === 'reopened').payload;
    assert.equal((await app.command(receipt({ ...current, recoveryId: original.recoveryId }))).ok, false);
    assert.equal((await app.command(receipt(current), content)).ok, false);
    if (presented) assert.equal((await app.command(receipt(current))).ok, true);

    t.mock.timers.tick(240_000 - 1);
    await setImmediate();
    assert.equal(app.stops.length, 0);
    assert.equal(app.broadcasts.some(message => message.provider === 'system'), false);
    t.mock.timers.tick(1);
    await running;
    const failure = app.broadcasts.find(message => message.provider === 'system');
    assert.equal(decodeError(failure.payload)?.key, `error.${outcome}`);
    assert.deepEqual(app.stops.map(message => message.requestId), [request.requestId]);
    assert.equal(app.sent.length, 1);
    assert.equal((await app.command(receipt(current))).ok, false);
  });
}
