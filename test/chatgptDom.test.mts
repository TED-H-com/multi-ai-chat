import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CHATGPT_FOLLOW_UP_LABELS,
  CHATGPT_INPUT_SELECTORS,
  CHATGPT_PROFILE_MENU_LABELS,
  CHATGPT_SEND_SELECTORS,
  CHATGPT_STOP_LABELS,
  CHATGPT_STOP_SELECTORS,
  isChatGptAccountControl,
  isChatGptComposerInput,
  isChatGptFollowUpControl,
  isChatGptSendControl,
  isChatGptStopClickTarget,
  isChatGptStopControl,
  isIncompleteChatGptAssistantTurn,
  isChatGptAssistantResponseTurn,
  chatGptResponseContentRoot,
} from '../src/content/chatgptDom.ts';
import { firstAcceptedCandidate } from '../src/content/elementSelection.ts';
import {
  CATALOG_FOLLOW_UP_LABELS,
  CATALOG_PROFILE_MENU_LABELS,
  CATALOG_STOP_LABELS,
  CHATGPT_CATALOG,
  CHATGPT_IDLE_ACTION_LABELS,
  CHATGPT_SETTINGS_BUTTON_LABELS,
} from './fixtures/chatgptCatalogLabels.ts';
import { matchesSelector } from './helpers/cssSelectors.mts';

interface FakeElement {
  id: string;
  tagName: string;
  visible: boolean;
  inExplicitComposer: boolean;
  inCurrentComposerForm: boolean;
  inForm: boolean;
  formHasComposerControl: boolean;
  formHasGenericSend: boolean;
  testId: string | null;
  // The selector of the dictation or recording bar that holds the element, if any.
  bar: string | null;
  attributes: Record<string, string>;
  closest(selectors: string): unknown;
  getAttribute(name: string): string | null;
}

function fakeElement(options: Partial<FakeElement> = {}): FakeElement {
  const element: FakeElement = {
    id: '',
    tagName: 'DIV',
    visible: true,
    inExplicitComposer: false,
    inCurrentComposerForm: false,
    inForm: false,
    formHasComposerControl: false,
    formHasGenericSend: false,
    testId: null,
    bar: null,
    attributes: {},
    closest: (selectors) => {
      if (element.bar && selectors.split(',').some(selector => selector.trim() === element.bar)) return {};
      if (selectors.includes('form[data-chatgpt-composer]') && element.inCurrentComposerForm) return {};
      if (selectors.includes('[data-testid*="composer"]')) {
        return element.inExplicitComposer ? {} : null;
      }
      if (selectors === 'form' && element.inForm) {
        return {
          querySelector: (query: string) => element.formHasComposerControl
            || (element.formHasGenericSend && query.includes('aria-label="Send"'))
            ? {}
            : null,
        };
      }
      return null;
    },
    getAttribute: (name) => name === 'data-testid' ? element.testId
      : name === 'id' ? element.id || null
        : element.attributes[name] ?? null,
  };
  return Object.assign(element, options);
}

test('ChatGPT input lookup skips a hidden legacy prompt and an unrelated ProseMirror', () => {
  const hiddenPrompt = fakeElement({ id: 'prompt-textarea', visible: false });
  const editFormEditor = fakeElement({ inForm: true, formHasGenericSend: true });
  const composerEditor = fakeElement({ inForm: true, formHasComposerControl: true });
  const candidates = new Map<string, readonly FakeElement[]>([
    ['#prompt-textarea', [hiddenPrompt]],
    ['.ProseMirror[contenteditable="true"]', [editFormEditor, composerEditor]],
  ]);

  const selected = firstAcceptedCandidate(
    CHATGPT_INPUT_SELECTORS,
    (selector) => candidates.get(selector) ?? [],
    (candidate) => candidate.visible && isChatGptComposerInput(candidate),
  );

  assert.strictEqual(selected, composerEditor);
  assert.equal(isChatGptComposerInput(editFormEditor), false);
});

test('the current ChatGPT composer form admits its editor but a marker-only editor stays unrecognized', () => {
  assert.equal(isChatGptComposerInput(fakeElement({
    inCurrentComposerForm: true,
    attributes: { 'data-composer-markdown': '', role: 'textbox' },
  })), true);
  assert.equal(isChatGptComposerInput(fakeElement({
    attributes: { 'data-composer-markdown': '', role: 'textbox' },
  })), false);
  assert.equal(isChatGptComposerInput(fakeElement({
    attributes: { role: 'textbox' },
  })), false);
});

test('generic visible Stop controls outside the composer are ignored', () => {
  assert.equal(isChatGptStopControl(fakeElement()), false);
  assert.equal(isChatGptStopControl(fakeElement({ inExplicitComposer: true })), true);
  assert.equal(isChatGptStopControl(fakeElement({ testId: 'composer-stop-button' })), true);
});

test('generic Send controls outside the composer are ignored', () => {
  assert.equal(isChatGptSendControl(fakeElement()), false);
  assert.equal(isChatGptSendControl(fakeElement({ inExplicitComposer: true })), true);
  assert.equal(isChatGptSendControl(fakeElement({ testId: 'send-button' })), true);
});

test('an unanswered user turn is not mistaken for active assistant generation', () => {
  const turn = (role: 'user' | 'assistant', complete: boolean) => ({
    matches: () => false,
    querySelector: (selector: string) => {
      if (selector === '[data-message-author-role="assistant"]') return role === 'assistant' ? {} : null;
      if (selector === '[data-testid="copy-turn-action-button"]') return complete ? {} : null;
      return null;
    },
  });
  assert.equal(isIncompleteChatGptAssistantTurn(turn('user', false)), false);
  assert.equal(isIncompleteChatGptAssistantTurn(turn('assistant', false)), true);
  assert.equal(isIncompleteChatGptAssistantTurn(turn('assistant', true)), false);
});

test('ChatGPT conversation-turn fallback accepts assistant-owned turns, never user turns', () => {
  const turn = (role: 'user' | 'assistant') => ({
    matches: () => false,
    querySelector: (selector: string) => selector.includes('[data-message-author-role="assistant"]')
      && role === 'assistant' ? {} : null,
  });
  assert.equal(isChatGptAssistantResponseTurn(turn('assistant')), true);
  assert.equal(isChatGptAssistantResponseTurn(turn('user')), false);
});

test('ChatGPT response root isolates the assistant body from its outer turn', () => {
  const responseBody = { tagName: 'DIV' } as Element;
  const outer = {
    matches: (query: string) => query.includes('conversation-turn-'),
    querySelector: (query: string) => query.includes('assistant') ? responseBody : null,
  } as unknown as Element;
  assert.strictEqual(chatGptResponseContentRoot(outer), responseBody);
});

const labelled = (attributes: Record<string, string>) => ({ getAttribute: (name: string) => attributes[name] ?? null });

// A label list in chatgptDom.ts holds each label of its catalog messages exactly once.
function assertCatalogLabels(list: readonly string[], expected: readonly string[]) {
  assert.equal(new Set(list).size, list.length, 'a label is listed twice');
  assert.deepEqual([...list].sort(), [...expected].sort());
}

test('the ChatGPT catalog fixture holds startup defaults and all translated catalogs of build a74de5bc', () => {
  assert.equal(CHATGPT_CATALOG.build, 'a74de5bc');
  const locales = Object.keys(CHATGPT_CATALOG.catalogs);
  assert.equal(locales.length, 65);
  for (const locale of ['ja-JP', 'zh-TW', 'ko-KR', 'de-DE', 'fa', 'hi-Latn']) assert.ok(locales.includes(locale), locale);
  assert.equal(Object.keys(CHATGPT_CATALOG.messages).length, 14);
  for (const [id, byLocale] of Object.entries(CHATGPT_CATALOG.messages)) {
    if (id === 'composer.submitButtonTooltip.stop') assert.equal(byLocale.en, undefined);
    else assert.equal(typeof byLocale.en, 'string', id);
    // Only the Hinglish catalog lacks one message; ChatGPT shows the English label there.
    const missing = locales.filter(locale => typeof byLocale[locale] !== 'string');
    assert.deepEqual(missing, id === 'composer.dictation.submitInput' ? ['hi-Latn'] : [], id);
  }
  assert.equal(CHATGPT_CATALOG.messages['codex.profileFooter.openProfileMenu']['ja-JP'], 'プロフィールメニューを開く');
});

test('the ChatGPT profile menu labels are exactly the catalog labels of the signed-in account button', () => {
  assert.equal(CHATGPT_PROFILE_MENU_LABELS[0], 'Open profile menu');
  assertCatalogLabels(CHATGPT_PROFILE_MENU_LABELS, CATALOG_PROFILE_MENU_LABELS);
  // Issue #124 reported the Japanese label from a live page.
  assert.ok(CHATGPT_PROFILE_MENU_LABELS.includes('プロフィールメニューを開く'));
  // A signed-out page gives the same button one of these labels instead.
  for (const label of CHATGPT_SETTINGS_BUTTON_LABELS) {
    assert.equal(CHATGPT_PROFILE_MENU_LABELS.includes(label), false, label);
  }
});

test('a ChatGPT account control is the profile test ID or a profile menu label in any language', () => {
  assert.equal(isChatGptAccountControl(labelled({ 'data-testid': 'accounts-profile-button' })), true);
  for (const label of CHATGPT_PROFILE_MENU_LABELS) {
    assert.equal(isChatGptAccountControl(labelled({ 'aria-label': label })), true, label);
  }
  assert.equal(isChatGptAccountControl(labelled({ 'aria-label': ' プロフィールメニューを開く ' })), true);
  for (const label of [...CHATGPT_SETTINGS_BUTTON_LABELS, '']) {
    assert.equal(isChatGptAccountControl(labelled({ 'aria-label': label })), false, label);
  }
  assert.equal(isChatGptAccountControl(labelled({ 'aria-label': 'open profile menu' })), false);
  assert.equal(isChatGptAccountControl(labelled({ 'data-testid': 'profile-button' })), false);
  assert.equal(isChatGptAccountControl(labelled({})), false);
});

test('the ChatGPT Stop labels are exactly the catalog labels of the Stop state', () => {
  assert.equal(CHATGPT_STOP_LABELS[0], 'Stop');
  assertCatalogLabels(CHATGPT_STOP_LABELS, CATALOG_STOP_LABELS);
  // The same button shows one of these labels while no reply streams.
  for (const label of CHATGPT_IDLE_ACTION_LABELS) assert.equal(CHATGPT_STOP_LABELS.includes(label), false, label);
});

test('the ChatGPT composer primary action is Stop only under a Stop label in any language', () => {
  const primary = (label: string | null, options: Partial<FakeElement> = {}) => fakeElement({
    inCurrentComposerForm: true,
    attributes: { 'data-composer-primary-action': '', ...(label === null ? {} : { 'aria-label': label }) },
    ...options,
  });
  for (const label of CHATGPT_STOP_LABELS) assert.equal(isChatGptStopControl(primary(label)), true, label);
  assert.equal(isChatGptStopControl(primary(' 停止 ')), true);
  // Every other state of the same button, in every language.
  for (const label of [...CHATGPT_IDLE_ACTION_LABELS, ...CHATGPT_FOLLOW_UP_LABELS, 'stop', '']) {
    assert.equal(isChatGptStopControl(primary(label)), false, label);
  }
  assert.equal(isChatGptStopControl(primary(null)), false);
  // A Stop label outside the composer is someone else's control.
  assert.equal(isChatGptStopControl(primary('停止', { inCurrentComposerForm: false })), false);
  assert.equal(isChatGptStopControl(primary(null, { testId: 'stop-button' })), true);
});

test('a ChatGPT Stop label in the dictation or recording bar shows a reply in progress but is never clicked', () => {
  const primary = (label: string, bar: string | null) => fakeElement({
    tagName: 'BUTTON',
    inCurrentComposerForm: true,
    bar,
    attributes: { 'data-composer-primary-action': '', type: 'button', 'aria-label': label },
  });
  for (const label of CHATGPT_STOP_LABELS) {
    assert.equal(isChatGptStopClickTarget(primary(label, null)), true, label);
    for (const bar of ['[data-dictation-recording-controls]', '[data-testid="audio-attachment-recording"]']) {
      assert.equal(isChatGptStopControl(primary(label, bar)), true, `${bar} ${label}`);
      assert.equal(isChatGptStopClickTarget(primary(label, bar)), false, `${bar} ${label}`);
    }
  }
  // Every other label is no Stop anywhere, and older builds' test IDs still are.
  for (const label of [...CHATGPT_IDLE_ACTION_LABELS, ...CHATGPT_FOLLOW_UP_LABELS]) {
    assert.equal(isChatGptStopClickTarget(primary(label, null)), false, label);
  }
  assert.equal(isChatGptStopClickTarget(fakeElement({ testId: 'stop-button' })), true);
});

test('a ChatGPT primary action is Send only as a submit button, whatever its label', () => {
  const primary = (type: 'submit' | 'button', label: string) => fakeElement({
    tagName: 'BUTTON',
    inCurrentComposerForm: true,
    attributes: { 'data-composer-primary-action': '', type, 'aria-label': label },
  });
  for (const label of [...CHATGPT_IDLE_ACTION_LABELS, ...CHATGPT_STOP_LABELS]) {
    assert.equal(isChatGptSendControl(primary('button', label)), false, label);
  }
  assert.equal(isChatGptSendControl(primary('submit', 'Send')), true);
  assert.equal(isChatGptSendControl(primary('submit', '送信')), true);
  // A primary action without a type is a plain button.
  assert.equal(isChatGptSendControl(fakeElement({
    tagName: 'BUTTON', inCurrentComposerForm: true, attributes: { 'data-composer-primary-action': '', 'aria-label': 'Send' },
  })), false);
});

// The composer primary action in each of its states,
// looked up the way the content engine does: candidates by selector, then the filter.
test('the ChatGPT Send and Stop lookups take the composer primary action only in its own state', () => {
  const primary = (type: 'submit' | 'button', label: string, options: Partial<FakeElement> = {}) => fakeElement({
    tagName: 'BUTTON',
    inCurrentComposerForm: true,
    attributes: { 'data-composer-primary-action': '', type, 'aria-label': label },
    ...options,
  });
  const lookup = (selectors: readonly string[], filter: (element: FakeElement) => boolean, page: readonly FakeElement[]) =>
    firstAcceptedCandidate(selectors, selector => page.filter(element => matchesSelector(element, selector)), filter);
  const findSend = (...page: FakeElement[]) => lookup(CHATGPT_SEND_SELECTORS, isChatGptSendControl, page);
  const findStop = (...page: FakeElement[]) => lookup(CHATGPT_STOP_SELECTORS, isChatGptStopControl, page);
  // What a cancel clicks, which may be fewer controls than those that show a reply in progress.
  const findStopTarget = (...page: FakeElement[]) => lookup(CHATGPT_STOP_SELECTORS, isChatGptStopClickTarget, page);

  for (const [send, stop] of [['送信', '停止'], ['Send', 'Stop'], ['보내기', '중지'], ['Senden', 'Stoppen']]) {
    const sending = primary('submit', send);
    const stopping = primary('button', stop);
    assert.strictEqual(findSend(sending), sending, send);
    assert.strictEqual(findStop(stopping), stopping, stop);
    assert.strictEqual(findStopTarget(stopping), stopping, stop);
    assert.strictEqual(findSend(stopping), null, stop);
    assert.strictEqual(findStop(sending), null, send);
  }
  // States that are neither, in Japanese and in English, where the older label selectors
  // also find them: voice on an empty composer, dictation, and the plain button of the
  // placeholder composer shown while a chat starts.
  for (const other of [
    primary('button', '音声会話を開始'), primary('button', '音声入力を終了して送信'), primary('button', '送信'),
    primary('button', 'Start Voice'), primary('button', 'Finish dictation and submit'), primary('button', 'Send'),
    primary('button', 'Send prompt'),
  ]) {
    assert.strictEqual(findSend(other), null, other.attributes['aria-label']);
    assert.strictEqual(findStop(other), null, other.attributes['aria-label']);
  }
  // The filter refuses those, and outside English no Send selector takes them either:
  // the primary action is a Send candidate by itself only as a submit button.
  for (const label of ['送信', '停止', '音声会話を開始']) {
    const plain = primary('button', label);
    assert.equal(CHATGPT_SEND_SELECTORS.some(selector => matchesSelector(plain, selector)), false, label);
  }
  // The send buttons of the dictation and recording bars are labeled like the composer's
  // action: Send while no reply streams, and Stop while one does. Neither is ever clicked
  // as Send or as Stop, but Stop on either still shows the reply in progress.
  for (const bar of ['[data-dictation-recording-controls]', '[data-testid="audio-attachment-recording"]']) {
    for (const label of ['停止', 'Stop']) {
      const barSend = primary('button', label, { bar });
      assert.strictEqual(findStop(barSend), barSend, `${bar} ${label}`);
      assert.strictEqual(findStopTarget(barSend), null, `${bar} ${label}`);
      const stopping = primary('button', label);
      assert.strictEqual(findStopTarget(barSend, stopping), stopping, `${bar} ${label}`);
    }
    for (const label of ['送信', 'Send']) assert.strictEqual(findSend(primary('button', label, { bar })), null, `${bar} ${label}`);
  }
  // The Send lookup does take Queue and Steer, which submit the composer's text as Send
  // would. The engine checks isThinking just before it clicks, and that refuses them.
  for (const label of ['キューに追加', 'Steer']) {
    const followUp = primary('submit', label);
    assert.strictEqual(findSend(followUp), followUp, label);
    assert.equal(isChatGptFollowUpControl(followUp), true, label);
  }
  // A pending upload relabels the Send state, and a reply in progress turns Stop into
  // Queue or Steer once the composer holds text; neither is Stop.
  for (const label of ['ファイルのアップロードは保留中です', 'キューに追加', '今すぐ反映']) {
    assert.strictEqual(findStop(primary('submit', label)), null, label);
  }
  // Outside the composer, a primary action belongs to another feature.
  assert.strictEqual(findSend(primary('submit', '送信', { inCurrentComposerForm: false })), null);
  assert.strictEqual(findStop(primary('button', '停止', { inCurrentComposerForm: false })), null);
  // Older builds marked both controls with test IDs.
  const legacySend = fakeElement({ tagName: 'BUTTON', testId: 'send-button' });
  const legacyStop = fakeElement({ tagName: 'BUTTON', testId: 'stop-button' });
  assert.strictEqual(findSend(legacySend), legacySend);
  assert.strictEqual(findStop(legacyStop), legacyStop);
});

test('the ChatGPT follow-up labels are exactly the catalog labels of the queue and steer states', () => {
  assert.deepEqual(CHATGPT_FOLLOW_UP_LABELS.slice(0, 2), ['Queue', 'Steer']);
  assertCatalogLabels(CHATGPT_FOLLOW_UP_LABELS, CATALOG_FOLLOW_UP_LABELS);
  for (const label of ['キューに追加', '今すぐ反映', '加入佇列', '引導']) assert.ok(CHATGPT_FOLLOW_UP_LABELS.includes(label), label);
  // A label shared with an idle state would block every prompt, and one shared with Stop
  // would let cancelling a run click the button that sends the composer's text.
  for (const label of [...CHATGPT_IDLE_ACTION_LABELS, ...CHATGPT_STOP_LABELS]) {
    assert.equal(CHATGPT_FOLLOW_UP_LABELS.includes(label), false, label);
  }
});

test('a ChatGPT primary action that queues or steers shows a reply in progress in any language', () => {
  const primary = (type: 'submit' | 'button', label: string, options: Partial<FakeElement> = {}) => fakeElement({
    tagName: 'BUTTON',
    inCurrentComposerForm: true,
    attributes: { 'data-composer-primary-action': '', type, 'aria-label': label },
    ...options,
  });
  for (const label of CHATGPT_FOLLOW_UP_LABELS) {
    assert.equal(isChatGptFollowUpControl(primary('submit', label)), true, label);
    assert.equal(isChatGptStopControl(primary('submit', label)), false, label);
  }
  for (const label of [' キューに追加 ', 'Стани у ред', 'Стави у ред']) {
    assert.equal(isChatGptFollowUpControl(primary('submit', label)), true);
  }
  for (const label of [...CHATGPT_IDLE_ACTION_LABELS, ...CHATGPT_STOP_LABELS, 'queue', '']) {
    assert.equal(isChatGptFollowUpControl(primary('submit', label)), false, label);
  }
  // Only the Send state's submit button turns into Queue or Steer.
  assert.equal(isChatGptFollowUpControl(primary('button', 'キューに追加')), false);
  assert.equal(isChatGptFollowUpControl(primary('submit', 'キューに追加', { inCurrentComposerForm: false })), false);
  assert.equal(isChatGptFollowUpControl(fakeElement({
    tagName: 'BUTTON', inCurrentComposerForm: true, attributes: { type: 'submit', 'aria-label': 'キューに追加' },
  })), false);
});
