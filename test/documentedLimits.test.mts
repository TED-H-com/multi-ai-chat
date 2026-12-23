// Numeric limits and rules that README.md, store/PRIVACY.md and
// docs/provider-architecture.md promise to users. Each test checks both sides
// of a limit where the documents state an exact value.
import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { chooseAutonomousRecoveryAction, type AutonomousRecoveryPolicy, type SubmissionEvidence } from '../src/shared/autonomousRecovery.ts';
import { DEFAULT_DEBATE_ROLES } from '../src/shared/constants.ts';
import { commitActiveConversation, prepareNewConversation, toPersistPayload } from '../src/shared/conversationPersistence.ts';
import { replayAfterDiagnostic } from '../src/sidepanel/replay.ts';
import type { ChatMessage, Conversation } from '../src/shared/types.ts';
import { sourceLoader } from './helpers/sourceModule.mts';
import { waitUntil, worker } from './helpers/workerHarness.mts';

type ReplayBuilder = (messages: readonly ChatMessage[], options?: { includeAssistant?: boolean }) => string | undefined;
const buildReplay = sourceLoader({})
  .load('src/shared/conversationContinuity.ts').buildConversationReplayContext as ReplayBuilder;

function msg(id: string, role: ChatMessage['role'], content: string, rest: Partial<ChatMessage> = {}): ChatMessage {
  return { id, role, content, timestamp: 1, ...rest };
}

function conv(id: string, updatedAt: number, messages: ChatMessage[] = [msg(`${id}-q`, 'user', `Question ${id}`)]): Conversation {
  return { id, title: id, mode: 'free', messages, providerUrls: {}, createdAt: updatedAt, updatedAt };
}

const USER_OPEN = '--- Prior user message ---\n';
const USER_CLOSE = '\n--- End prior user message ---';

// Replay entries are separated by a blank line; each content here is one line.
function entries(context: string | undefined): { role: 'user' | 'ai'; content: string }[] {
  return (context ?? '').split('\n\n').map(entry => ({
    role: entry.startsWith(USER_OPEN) ? 'user' : 'ai',
    content: entry.split('\n')[1],
  }));
}

function singleUserContent(context: string | undefined): string {
  const match = /^--- Prior user message ---\n([\s\S]*)\n--- End prior user message ---$/.exec(context ?? '');
  assert.ok(match, 'expected exactly one user entry');
  return match[1];
}

test('history keeps the 30 most recent conversations when a chat is saved or created', () => {
  const saved = Array.from({ length: 30 }, (_, index) => conv(`saved-${index}`, 1_000 - index));
  const active = {
    id: 'newest', messages: [msg('q', 'user', 'A new question')], mode: 'free' as const,
    roles: DEFAULT_DEBATE_ROLES, providerUrls: {},
  };
  const committed = commitActiveConversation(saved, active, 'Untitled', 2_000);
  assert.deepEqual(committed.map(item => item.id), ['newest', ...saved.slice(0, 29).map(item => item.id)]);
  // Below the limit nothing is dropped.
  assert.equal(commitActiveConversation(saved.slice(0, 29), active, 'Untitled', 2_000).length, 30);

  const created = prepareNewConversation(saved, 'free', DEFAULT_DEBATE_ROLES, 'Untitled', () => 'fresh', 3_000);
  assert.deepEqual(created.conversations.map(item => item.id), ['fresh', ...saved.slice(0, 29).map(item => item.id)]);
});

test('a newest chat above the 7,500,000-byte target loses only its oldest messages and keeps the last two', () => {
  const older = conv('older', 1);
  // Five 2 MB messages: dropping the oldest two brings the chat under the target.
  const five = Array.from({ length: 5 }, (_, index) => msg(`m${index + 1}`, index % 2 ? 'ai' : 'user', String(index).repeat(2_000_000)));
  const trimmed = toPersistPayload([conv('newest', 2, five), older], 'newest').conversations;
  assert.deepEqual(trimmed.map(item => item.id), ['newest']);
  assert.deepEqual(trimmed[0].messages.map(item => item.id), ['m3', 'm4', 'm5']);

  // The last two stay even if they alone exceed the target.
  const huge = [msg('h1', 'user', 'short question'), msg('h2', 'user', 'x'.repeat(4_000_000)), msg('h3', 'ai', 'y'.repeat(4_000_000))];
  const kept = toPersistPayload([conv('huge', 3, huge)], 'huge').conversations;
  assert.deepEqual(kept[0].messages.map(item => item.id), ['h2', 'h3']);
});

test('replay holds at most 16 entries and fills them with your messages first', () => {
  const turns = Array.from({ length: 20 }, (_, index) => [
    msg(`u${index}`, 'user', `Question ${index}`),
    msg(`a${index}`, 'ai', `Answer ${index}`, { provider: 'claude' }),
  ]).flat();
  const replayed = entries(buildReplay(turns));
  assert.equal(replayed.length, 16);
  assert.deepEqual(replayed.map(entry => entry.content), Array.from({ length: 16 }, (_, index) => `Question ${index + 4}`));

  // With fewer user messages, the newest answers fill the remaining seats.
  const fewUsers = [
    ...Array.from({ length: 4 }, (_, index) => msg(`q${index}`, 'user', `Question ${index}`)),
    ...Array.from({ length: 20 }, (_, index) => msg(`r${index}`, 'ai', `Answer ${index}`, { provider: 'gemini' })),
  ];
  const mixed = entries(buildReplay(fewUsers));
  assert.equal(mixed.length, 16);
  assert.deepEqual(mixed.filter(entry => entry.role === 'user').map(entry => entry.content), ['Question 0', 'Question 1', 'Question 2', 'Question 3']);
  assert.deepEqual(mixed.filter(entry => entry.role === 'ai').map(entry => entry.content), Array.from({ length: 12 }, (_, index) => `Answer ${index + 8}`));
});

test('replay passes a 2,500-character message whole and shortens a longer one to at most 2,500 characters', () => {
  const exact = `${'a'.repeat(1_250)}${'b'.repeat(1_250)}`;
  assert.equal(singleUserContent(buildReplay([msg('exact', 'user', exact)])), exact);

  const longer = `${'c'.repeat(1_300)}${'d'.repeat(1_201)}`;
  const shortened = singleUserContent(buildReplay([msg('longer', 'user', longer)]));
  assert.ok(shortened.length <= 2_500, `${shortened.length} characters`);
  assert.notEqual(shortened, longer);
  assert.match(shortened, /^c{1000}[\s\S]*…[\s\S]*d{1000}$/);
});

test('replay fits 12,000 characters including labels and separators, and drops an entry beyond that', () => {
  const overhead = USER_OPEN.length + USER_CLOSE.length;
  const count = 5;
  const contentTotal = 12_000 - count * overhead - (count - 1) * 2;
  const sizes = Array.from({ length: count }, (_, index) => Math.floor(contentTotal / count) + (index === count - 1 ? contentTotal % count : 0));
  assert.ok(sizes.every(size => size <= 2_500));
  const messages = sizes.map((size, index) => msg(`u${index}`, 'user', String(index).repeat(size)));

  const full = buildReplay(messages);
  assert.equal(full?.length, 12_000);
  assert.equal(entries(full).length, count);

  // One more character: the oldest entry goes and the newest four remain whole.
  const over = buildReplay([{ ...messages[0], content: `${messages[0].content}0` }, ...messages.slice(1)]);
  assert.ok((over?.length ?? 0) <= 12_000);
  assert.deepEqual(entries(over).map(entry => entry.content), messages.slice(1).map(message => message.content));
});

test('an extracted answer clears the provider replay flag even without send evidence', () => {
  assert.deepEqual(replayAfterDiagnostic(['claude', 'gemini'], { provider: 'claude', stage: 'response_extracted' }), ['gemini']);
  assert.deepEqual(replayAfterDiagnostic(['claude', 'gemini'], { provider: 'claude', stage: 'response_error', submission: 'uncertain' }), ['claude', 'gemini']);
});

test('automatic recovery never repeats an insertion failure once Send may have been accepted', () => {
  const policies: AutonomousRecoveryPolicy[] = ['safe', 'strict', 'best-effort'];
  const evidence: SubmissionEvidence[] = ['uncertain', 'submitted'];
  for (const policy of policies) {
    for (const submission of evidence) {
      for (const attempts of [0, 1]) {
        const action = chooseAutonomousRecoveryAction({
          settings: { enabled: true, policy },
          failureKind: 'prompt_insertion',
          reason: 'i18n:{"key":"error.input_injection_failed"}',
          submission,
          attempts,
        });
        assert.notEqual(action, 'retry', `${policy} ${submission} attempt ${attempts}`);
      }
    }
  }
  // Only a confirmed-unsent insertion failure gets the one automatic retry.
  assert.equal(chooseAutonomousRecoveryAction({
    settings: { enabled: true, policy: 'safe' },
    failureKind: 'prompt_insertion',
    reason: 'i18n:{"key":"error.input_injection_failed"}',
    submission: 'not_submitted',
    attempts: 1,
  }), 'retry');
});

for (const [elapsed, open] of [[239_999, true], [240_000, false]] as const) {
  test(`a manual recovery decision is ${open ? 'still accepted' : 'closed'} ${elapsed} ms after it opens`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const app = worker({}, false);
    t.after(app.close);
    await app.ready;
    const running = app.send('debate');
    await waitUntil(() => app.sent.length === 1, 'opening argument');
    app.fail(app.sent[0]);
    await waitUntil(() => app.broadcasts.some(message => message.action === 'STEP_RECOVERY_REQUIRED'), 'manual recovery');
    const recovery = app.broadcasts.find(message => message.action === 'STEP_RECOVERY_REQUIRED')!.payload;

    t.mock.timers.tick(elapsed);
    await setImmediate();
    const decision = await app.command({ action: 'RESOLVE_STEP_RECOVERY', payload: { ...recovery, action: 'cancel' } });
    assert.equal(decision.ok, open);
    await running;
    // Either way the run ends without contacting the next provider.
    assert.equal(app.sent.length, 1);
  });
}

test('a HackMD publish request is abandoned after 20 seconds', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // Node's mock timers do not drive AbortSignal.timeout. Give the worker a
  // signal with the same contract that the mocked clock controls.
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException('The operation timed out.', 'TimeoutError')), ms);
    return controller.signal;
  });
  let requests = 0;
  const app = worker({}, true, {}, [], {
    fetch: (async (_url: unknown, init?: RequestInit) => {
      requests++;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
      });
    }) as typeof fetch,
  });
  t.after(app.close);
  await app.ready;
  let reply: { ok: boolean; error?: string } | undefined;
  void app.command({ action: 'PUBLISH_HACKMD', payload: { token: 'local', title: 'Example', content: 'test' } })
    .then(result => { reply = result; });
  await waitUntil(() => requests === 1, 'HackMD request');

  t.mock.timers.tick(19_999);
  await setImmediate();
  assert.equal(reply, undefined);
  t.mock.timers.tick(1);
  await waitUntil(() => reply !== undefined, 'timed-out publish');
  assert.equal(reply?.ok, false);
  assert.equal(requests, 1);
});
