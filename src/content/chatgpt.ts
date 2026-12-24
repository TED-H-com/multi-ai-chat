import { composerMatchesPrompt, readComposerText } from './composerText';
import { createContentScript } from './base';
import {
  CHATGPT_ACCOUNT_SELECTOR,
  CHATGPT_INPUT_SELECTORS,
  CHATGPT_LOGGED_OUT_SELECTORS,
  CHATGPT_PRIMARY_ACTION_SELECTOR,
  CHATGPT_SEND_SELECTORS,
  CHATGPT_STOP_SELECTORS,
  CHATGPT_USER_MESSAGE_SELECTORS,
  CHATGPT_RESPONSE_SELECTORS,
  isChatGptAccountControl,
  isChatGptSendControl,
  isChatGptAssistantResponseTurn,
  chatGptResponseContentRoot,
  isChatGptFollowUpControl,
  isChatGptStopClickTarget,
  isChatGptStopControl,
  isIncompleteChatGptAssistantTurn,
  isUsableChatGptComposerInput,
} from './chatgptDom';

function hasVisibleElement(
  selectors: readonly string[],
  filter: (element: Element) => boolean = () => true,
): boolean {
  return selectors.some((selector) => Array.from(document.querySelectorAll(selector)).some((element) => {
    if (filter(element) === false) return false;
    if (!(element instanceof HTMLElement)) return true;
    const style = window.getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden'
      && !(style.opacity !== '' && Number(style.opacity) === 0)
      && element.getClientRects().length > 0;
  }));
}

function hasChatGptLoggedOutEvidence(): boolean {
  return hasVisibleElement(CHATGPT_LOGGED_OUT_SELECTORS);
}

// Status checks run on every DOM change, and finding the account control means
// reading every labeled button. The control stays mounted while the conversation
// changes, so check the one found last before scanning again.
let lastAccountControl: Element | null = null;

function hasChatGptAccountControl(): boolean {
  if (lastAccountControl?.isConnected && isChatGptAccountControl(lastAccountControl)) return true;
  lastAccountControl = Array.from(document.querySelectorAll(CHATGPT_ACCOUNT_SELECTOR))
    .find(isChatGptAccountControl) ?? null;
  return lastAccountControl !== null;
}

function chatGptLoginStatus(): boolean | null {
  // Guests also have a composer. Require account UI as well as an editable input,
  // and reserve Sign in for explicit login/signup evidence.
  if (hasChatGptLoggedOutEvidence()) return false;
  // The account menu can remain mounted inside a collapsed sidebar.
  if (hasChatGptAccountControl()
    && hasVisibleElement(CHATGPT_INPUT_SELECTORS, isUsableChatGptComposerInput)) return true;
  // Hydration, SPA remounts and unrecognized markup are unknown, not a logout.
  return null;
}

createContentScript({
  provider: 'chatgpt',

  // ChatGPT's prompt input (contenteditable div in 2026)
  inputSelectors: CHATGPT_INPUT_SELECTORS,
  requireVisibleInput: true,
  preserveExistingDraft: true,
  sendConfirmation: 'single-activation',
  sendConfirmationTimeoutMs: 30_000,
  inputFilter: isUsableChatGptComposerInput,
  readInputText: readComposerText,
  inputMatchesPrompt: composerMatchesPrompt,

  sendButtonSelectors: CHATGPT_SEND_SELECTORS,
  sendButtonFilter: isChatGptSendControl,
  userMessageSelectors: CHATGPT_USER_MESSAGE_SELECTORS,
  userMessageTracking: 'semantic-count',
  requireSameComposerForClearConfirmation: true,

  // Response container — ChatGPT uses multiple assistant messages
  // (thinking messages + final response all share the same structure)
  responseSelectors: CHATGPT_RESPONSE_SELECTORS,
  responseFilter: (candidate) => !candidate.matches('[data-testid^="conversation-turn-"]')
    || isChatGptAssistantResponseTurn(candidate),
  responseContentRoot: chatGptResponseContentRoot,
  // ChatGPT can remount the latest assistant turn while it transitions from
  // streaming to complete. Compare semantic turn growth/text rather than DOM
  // element identity so a visible remounted response is still collected.
  responseTracking: 'semantic-latest',

  stopButtonSelectors: CHATGPT_STOP_SELECTORS,
  // Never the send button of a dictation or recording bar, which reads Stop during a reply.
  stopButtonFilter: isChatGptStopClickTarget,

  loginDetector: chatGptLoginStatus,
  // The same answer as chatGptLoginStatus() === false, without the account and
  // composer checks that it would repeat on each status report.
  loggedOutDetector: hasChatGptLoggedOutEvidence,

  // Detect if ChatGPT is still generating/thinking/searching
  // Key insight: when ChatGPT is still working, a "stop" button is visible
  isThinking: () => {
    // Check for stop/cancel button — if it exists, ChatGPT is still working
    if (hasVisibleElement(CHATGPT_STOP_SELECTORS, isChatGptStopControl)) return true;
    // Where text typed during a reply can be queued, the same button is Queue or Steer
    // once the composer holds text. Where it can only steer the reply, the button keeps
    // its Send label instead, so check the reply itself below.
    if (hasVisibleElement([CHATGPT_PRIMARY_ACTION_SELECTOR], isChatGptFollowUpControl)) return true;
    // Build d9464da6 defaults animateMarkdown to isStreaming. Only count
    // the latest visible assistant body. Earlier replies can retain animation
    // markup, and a newer user bubble starts a different turn.
    const bodies = document.querySelectorAll('[data-markdown-text-style="assistant-message"], [data-user-message-bubble]');
    const latest = bodies[bodies.length - 1];
    if (latest?.matches('[data-markdown-text-style="assistant-message"][data-markdown-animated]')
      && latest.getClientRects().length && !latest.closest('[hidden], [aria-hidden="true"], [inert]')) return true;
    // The stop button is only mounted while tokens are actively arriving: it is removed before
    // the last render commits, and it can vanish entirely between the phases of a multi-step
    // answer (search, reasoning). On its own it lets a pause longer than doneDelay read as
    // "finished". A turn only grows a copy button once its message is complete (no hover
    // needed), so use that to cover the gaps the stop button leaves.
    // Note: this pins us to ChatGPT's copy-turn-action-button testid. If it is renamed we wait
    // until the background 600s timeout and surface an error — loud beats silently shipping
    // half an answer into the next provider's prompt.
    const turns = document.querySelectorAll('[data-testid^="conversation-turn-"]');
    const lastTurn = turns[turns.length - 1];
    return Boolean(lastTurn && isIncompleteChatGptAssistantTurn(lastTurn));
  },

  // ChatGPT needs longer done delay because of multi-step thinking
  doneDelay: 3000,
  chunkDebounce: 800,
});
