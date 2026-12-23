import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { decodeError } from '../src/shared/errors.ts';
import type { AIProvider, DebateRoles } from '../src/shared/types.ts';
import { worker } from './helpers/workerHarness.mts';

type App = ReturnType<typeof worker>;

function selectStandby(app: App, standbyProvider: AIProvider) {
  return app.command({ action: 'SET_STANDBY_PROVIDER', payload: { standbyProvider } });
}

function updates(app: App) {
  return app.broadcasts.filter(message => message.action === 'PROVIDER_SELECTION_UPDATE');
}

function recipients(app: App) {
  return app.sent.map(message => message.provider as AIProvider).sort((a, b) => a.localeCompare(b));
}

test('a partial Free selection and custom Debate roles follow a swap across restart and back', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const original = ['claude', 'grok'];
  const app = worker({ freeTargets: original });
  t.after(app.close);
  await app.ready;
  app.grantMetaHostAccess(true);
  const change = await selectStandby(app, 'claude');
  assert.equal(change.ok, true);
  assert.equal(change.standbyProvider, 'claude');
  assert.deepEqual([...change.freeTargets], ['meta', 'grok']);
  assert.deepEqual(structuredClone(updates(app).map(message => message.payload)), [
    { standbyProvider: 'claude', freeTargets: ['meta', 'grok'] },
  ]);

  const reopened = worker(structuredClone(app.local), true, {}, [], { metaHostPermitted: true });
  t.after(reopened.close);
  await reopened.ready;
  await reopened.send('free', reopened.local.freeTargets as string[]);
  assert.deepEqual(recipients(reopened), ['grok', 'meta']);
  const roles: DebateRoles = { pro: 'gemini', con: 'grok', judge: 'chatgpt', summary: 'claude' };
  await reopened.send('debate', undefined, { roles });
  assert.deepEqual(reopened.sent.slice(2).map(message => message.provider), ['gemini', 'grok', 'chatgpt', 'meta']);

  assert.equal((await selectStandby(reopened, 'meta')).ok, true);
  assert.deepEqual(structuredClone(reopened.local.freeTargets), original);
  await reopened.send('debate', undefined, { roles: { ...roles, summary: 'meta' } });
  assert.deepEqual(reopened.sent.slice(6).map(message => message.provider), ['gemini', 'grok', 'chatgpt', 'claude']);
  assert.deepEqual(reopened.navigations, []);
  assert.deepEqual(reopened.created, []);
});

test('queued swaps preserve unchecked targets and use the last committed standby for substitution', async t => {
  const save = Promise.withResolvers<void>();
  const app = worker({ freeTargets: ['chatgpt', 'gemini'] }, true, {}, [], {
    metaHostPermitted: true,
    beforeLocalSet(update) {
      if (update.standbyProvider === 'claude') return save.promise;
    },
  });
  t.after(app.close);
  await app.ready;
  const first = selectStandby(app, 'claude');
  const second = selectStandby(app, 'gemini');
  const sending = app.send('free', ['gemini', 'claude', 'meta']);
  await setImmediate();
  assert.equal(updates(app).length, 0);
  assert.equal(app.sent.length, 0);
  save.resolve();
  assert.deepEqual([...(await first).freeTargets], ['chatgpt', 'gemini']);
  assert.deepEqual([...(await second).freeTargets], ['chatgpt', 'claude']);
  await sending;
  assert.equal(app.local.standbyProvider, 'gemini');
  assert.deepEqual(structuredClone(app.local.freeTargets), ['chatgpt', 'claude']);
  assert.deepEqual(recipients(app), ['claude', 'meta']);
});

test('a failed standby write leaves storage, the panel and live dispatch on the previous selection', async t => {
  let full = true;
  const app = worker({ standbyProvider: 'meta', freeTargets: ['claude'] }, true, {}, [], {
    metaHostPermitted: true,
    beforeLocalSet(update) {
      if (full && update.standbyProvider) throw new Error('QUOTA_BYTES');
    },
  });
  t.after(app.close);
  await app.ready;
  const failure = await selectStandby(app, 'claude');
  assert.equal(failure.ok, false);
  assert.match(failure.error, /QUOTA_BYTES/);
  assert.equal(app.local.standbyProvider, 'meta');
  assert.deepEqual(app.local.freeTargets, ['claude']);
  assert.equal(updates(app).length, 0);
  await app.send('free', ['claude', 'meta']);
  assert.deepEqual(app.sent.map(message => message.provider), ['claude']);

  full = false;
  assert.equal((await selectStandby(app, 'claude')).ok, true);
  await app.send('free', ['claude', 'meta']);
  assert.deepEqual(app.sent.map(message => message.provider), ['claude', 'meta']);
  assert.deepEqual(structuredClone(app.local.freeTargets), ['meta']);
});

test('Meta access revoked while a standby change waits for tab creation prevents activation', async t => {
  const opening = Promise.withResolvers<void>();
  const app = worker({ standbyProvider: 'meta', freeTargets: ['chatgpt'] }, true, {}, [], {
    metaHostPermitted: true,
    beforeCreate: () => opening.promise,
  });
  t.after(app.close);
  await app.ready;
  const fresh = app.command({ action: 'OPEN_LOGIN', provider: 'claude', payload: { fresh: true } });
  const change = selectStandby(app, 'chatgpt');
  await setImmediate();
  app.grantMetaHostAccess(false);
  app.permissions.onRemoved.listeners[0]();
  opening.resolve();
  assert.equal((await fresh).ok, true);
  const denied = await change;
  assert.equal(denied.ok, false);
  assert.equal(decodeError(denied.error)?.key, 'settings.meta_permission_denied');
  assert.equal(updates(app).length, 0);
  assert.equal(app.local.standbyProvider, 'meta');
  assert.deepEqual(app.local.freeTargets, ['chatgpt']);
  await app.send('free', ['chatgpt', 'meta']);
  assert.deepEqual(app.sent.map(message => message.provider), ['chatgpt']);
});
