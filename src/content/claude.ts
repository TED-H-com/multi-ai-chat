import { createContentScript } from './base';
import { composerMatchesPrompt, readComposerText } from './composerText';

function isLaidOut(element: Element): boolean {
  if (!(element instanceof HTMLElement)) return true;
  const style = window.getComputedStyle(element);
  return style.display !== 'none' && style.visibility !== 'hidden' && element.getClientRects().length > 0;
}

function isVisible(element: Element): boolean {
  if (!isLaidOut(element)) return false;
  if (!(element instanceof HTMLElement)) return true;
  const { opacity } = window.getComputedStyle(element);
  return opacity === '' || Number(opacity) !== 0;
}

// The prompt needs a visible composer that accepts text.
function isUsableClaudeComposer(element: Element): boolean {
  if (!isClaudeComposer(element) || !isVisible(element)) return false;
  if ((element as HTMLInputElement).readOnly || element.getAttribute('aria-readonly') === 'true') return false;
  if ((element as HTMLInputElement).disabled || element.getAttribute('aria-disabled') === 'true') return false;
  return !element.closest('[inert], [aria-hidden="true"]');
}

// Ownership of controls counts every laid-out composer. One that is fading
// out, hidden from assistive technology or not taking text still owns them,
// including a ProseMirror editor that is no longer editable.
function ownsClaudeControls(element: Element): boolean {
  return isLaidOut(element) && (isClaudeComposer(element) || element.matches('.ProseMirror'));
}

function isClaudeComposer(element: Element): boolean {
  const editable = element.getAttribute('contenteditable') === 'true'
    || (element as HTMLElement).isContentEditable;
  if (!editable) return false;
  // Claude's supported composer is ProseMirror. The fieldset fallback covers
  // the normal composer wrapper without accepting an arbitrary page editor.
  return element.matches('.ProseMirror[contenteditable="true"], [contenteditable="true"].ProseMirror')
    || Boolean(element.closest('fieldset'));
}

// Claude labels its send control in the interface language. These are the
// known labels; an unknown language falls back to Enter in the editor.
const SEND_LABEL = /^(send( message)?|傳送訊息|送出|发送消息|送信|メッセージを送信|senden|nachricht senden|전송|메시지 보내기|envoyer( le message)?|enviar( mensaje| mensagem)?|invia( messaggio)?|kirim( pesan)?|संदेश भेजें)$/i;

// Exact response-specific translations are compatibility fallbacks. Do
// not extend generic Stop to voice recorders, dialogs or other editors.
const LOCALIZED_RESPONSE_LABELS = new Set([
  '応答を停止', '回答を停止', '応答を停止する', '回答を停止する',
  '응답 중지', '답변 중지', '응답 생성 중지', 'Antwort stoppen', 'Antwort anhalten',
  '停止回复', '停止回答', '停止回覆', 'Arrêter la réponse', 'Detener respuesta',
  'Detener la respuesta', 'Interromper resposta', 'Interrompi risposta',
]);

function isClaudeStopControl(button: Element): boolean {
  if (button.closest('[inert], [aria-hidden="true"], [role="dialog"], dialog') || opensMenu(button)) return false;
  const form = (button as HTMLButtonElement).form ?? button.closest('form');
  const scope = form ?? button.closest('fieldset');
  if (!scope) return !LOCALIZED_RESPONSE_LABELS.has(button.getAttribute('aria-label') ?? '');
  return Array.from(scope.querySelectorAll('.ProseMirror, fieldset div[contenteditable="true"]'))
    .some(ownsClaudeControls);
}

const STOP_BUTTON_SELECTORS = [
  ...Array.from(LOCALIZED_RESPONSE_LABELS, label => `button[aria-label="${label}"]`),
  'button[aria-label="Stop Response"]',
  'button[aria-label="Stop response"]',
  'button[aria-label="Stop"]',
  // 中文介面的 aria-label 不是英文，少了這兩行等於整個串流偵測只剩 data-is-streaming
  'button[aria-label="停止回應"]',
  'button[aria-label="停止"]',
];

function hasSendIdentity(element: Element): boolean {
  return element.getAttribute('data-testid') === 'send-button' || SEND_LABEL.test(element.getAttribute('aria-label') ?? '');
}

function isUnavailable(element: Element): boolean {
  return (element as HTMLButtonElement).disabled || element.getAttribute('aria-disabled') === 'true';
}

function opensMenu(element: Element): boolean {
  const popup = element.getAttribute('aria-haspopup');
  return Boolean(popup) && popup !== 'false';
}

function belongsToAnotherFormOrFieldset(element: Element, input: Element): boolean {
  const fieldset = element.closest('fieldset');
  const form = (element as HTMLButtonElement).form ?? element.closest('form');
  return Boolean((fieldset && !fieldset.contains(input)) || (form && !form.contains(input)));
}

function belongsToAnotherEditor(element: Element, input: Element, editors: readonly Element[]): boolean {
  // Inside the editor's own form a fieldset can group just the actions. There
  // only another editor shows that a control belongs to someone else.
  const form = (element as HTMLButtonElement).form ?? element.closest('form');
  if (form ? !form.contains(input) : belongsToAnotherFormOrFieldset(element, input)) return true;
  if (editors.length <= 1) return false;
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (editors.some(editor => parent.contains(editor))) return !parent.contains(input);
  }
  return false;
}

function isClaudeSendControl(element: Element, input: Element): boolean {
  if (!element.matches('button') || !isVisible(element)) return false;
  if (isUnavailable(element)) return false;
  // A button owned by a form or fieldset that does not hold this editor submits
  // something else. The form property also follows an explicit form attribute.
  // A button outside any such wrapper is left to the shared ownership check,
  // which rejects only a control that provably belongs to another editor.
  if (belongsToAnotherFormOrFieldset(element, input)) return false;
  const fieldset = element.closest('fieldset');
  // An unlabelled button in the fieldset is its submit button. The catch-all
  // selector also finds buttons whose label is empty; those must be submit buttons.
  const label = element.getAttribute('aria-label');
  return hasSendIdentity(element)
    || (Boolean(fieldset) && (label === null || (!label && element.getAttribute('type') === 'submit')));
}

createContentScript({
  provider: 'claude',

  inputSelectors: [
    // ProseMirror editor used by Claude
    '.ProseMirror[contenteditable="true"]',
    '[contenteditable="true"].ProseMirror',
    'div.ProseMirror',
    // Fallback
    'fieldset div[contenteditable="true"]',
  ],
  requireVisibleInput: true,
  inputFilter: isUsableClaudeComposer,
  preserveExistingDraft: true,
  readInputText: readComposerText,
  inputMatchesPrompt: composerMatchesPrompt,
  sendConfirmation: 'single-activation',
  responseTracking: 'semantic-latest',
  userMessageSelectors: ['[data-testid="user-message"]'],
  userMessageTracking: 'semantic-count',

  sendButtonSelectors: [
    'button[aria-label="Send Message"]',
    'button[aria-label="Send message"]',
    'button[aria-label="Send"]',
    'button[data-testid="send-button"]',
    'button[aria-label="傳送訊息"]',
    'button[aria-label="送出"]',
    'button[aria-label="送信"]',
    'button[aria-label="Senden"]',
    'button[aria-label="전송"]',
    'fieldset button[type="submit"]',
    // Any other known label. The filter rejects every button that is not Send.
    'fieldset button[aria-label]',
  ],
  sendButtonFilter: isClaudeSendControl,
  // A disabled Send control means sending is unavailable (a usage limit, an
  // upload in progress). So does a disabled button in this editor's fieldset
  // that is not a menu, because it may be Send under a label we do not know.
  // Otherwise the control was merely not identified, and Enter in the
  // verified editor sends the same prompt.
  enterSendsWithoutControl: (input) => {
    const fieldset = input.closest('fieldset');
    const editors = Array.from(document.querySelectorAll('.ProseMirror, fieldset div[contenteditable="true"]'))
      .filter(ownsClaudeControls);
    return !Array.from(document.querySelectorAll('button')).some(button => isUnavailable(button)
      && isVisible(button) && !belongsToAnotherEditor(button, input, editors)
      && (hasSendIdentity(button) || (Boolean(fieldset?.contains(button)) && !opensMenu(button))));
  },

  responseSelectors: [
    // Current transcript engine. Select the answer body, excluding the outer
    // assistant row's accessibility heading, actions, version and timestamp.
    '[data-testid="assistant-message"] [data-transcript-engine-root]',
    '[data-testid="assistant-message"] [data-perf-reply-text]',
    // Claude response containers (actual class: font-claude-response)
    '.font-claude-response',
    '[data-is-streaming] .font-claude-response',
    // Fallback
    '.font-claude-message',
  ],

  stopButtonSelectors: STOP_BUTTON_SELECTORS,
  stopButtonFilter: isClaudeStopControl,

  loginDetector: () => {
    // Missing markup can mean loading, navigation or usage gating, not logout.
    return Array.from(document.querySelectorAll('.ProseMirror, fieldset div[contenteditable="true"]'))
      .some(isUsableClaudeComposer) ? true : null;
  },

  // Detect if Claude is still generating (streaming indicator or stop button)
  isThinking: () => {
    // data-is-streaming="true" on response container (NOT just [data-is-streaming] — "false" also matches)
    if (document.querySelector('[data-is-streaming="true"]')) return true;
    // Stop button visible during generation
    return Array.from(document.querySelectorAll(STOP_BUTTON_SELECTORS.join(', ')))
      .some(button => isClaudeStopControl(button) && isVisible(button));
  },

  // Custom input for ProseMirror — it needs special handling
  injectInput: async (el: Element, text: string) => {
    const editor = el as HTMLElement;
    editor.focus();
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(editor);
    selection?.removeAllRanges();
    selection?.addRange(range);
    const clipboard = new DataTransfer();
    clipboard.setData('text/plain', text);
    editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true }));
    await Promise.resolve();

    if (!matches(editor.textContent ?? '', text)) {
      editor.focus();
      range.selectNodeContents(editor);
      selection?.removeAllRanges();
      selection?.addRange(range);
      document.execCommand('insertText', false, text);
      editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      await Promise.resolve();
    }

    if (!matches(editor.textContent ?? '', text)) {
      editor.replaceChildren();
      const paragraph = document.createElement('p');
      paragraph.textContent = text;
      editor.appendChild(paragraph);
      editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    }
  },

  doneDelay: 5000,
  chunkDebounce: 500,
});

function matches(actual: string, expected: string): boolean {
  return actual.replace(/\s+/g, '') === expected.replace(/\s+/g, '');
}
