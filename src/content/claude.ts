import { createContentScript } from './base';
import { composerMatchesPrompt, readComposerText } from './composerText';

function isVisible(element: Element): boolean {
  if (!(element instanceof HTMLElement)) return true;
  const style = window.getComputedStyle(element);
  return style.display !== 'none' && style.visibility !== 'hidden'
    && !(style.opacity !== '' && Number(style.opacity) === 0)
    && element.getClientRects().length > 0;
}

function isUsableClaudeComposer(element: Element): boolean {
  const editable = element.getAttribute('contenteditable') === 'true'
    || (element as HTMLElement).isContentEditable;
  if (!editable || !isVisible(element) || (element as HTMLInputElement).readOnly || element.getAttribute('aria-readonly') === 'true') return false;
  if ((element as HTMLInputElement).disabled || element.getAttribute('aria-disabled') === 'true') return false;
  if (element.closest('[inert], [aria-hidden="true"]')) return false;
  // Claude's supported composer is ProseMirror. The fieldset fallback covers
  // the normal composer wrapper without accepting an arbitrary page editor.
  return element.matches('.ProseMirror[contenteditable="true"], [contenteditable="true"].ProseMirror')
    || Boolean(element.closest('fieldset'));
}

function isClaudeSendControl(element: Element, input: Element): boolean {
  if (!element.matches('button') || !isVisible(element)) return false;
  if ((element as HTMLButtonElement).disabled || element.getAttribute('aria-disabled') === 'true') return false;
  const form = input.closest('form');
  const fieldset = input.closest('fieldset');
  if (element.closest('form') !== form || element.closest('fieldset') !== fieldset) return false;
  // An explicit form attribute can target another form even inside this composer.
  if (element.getAttribute('form') !== null && (!form || (element as HTMLButtonElement).form !== form)) return false;
  const owner = fieldset ?? form ?? input.closest('[data-testid*="composer"], [class*="composer"], [class*="input-area"]');
  if (!owner?.contains(element)) return false;
  const editors = owner.querySelectorAll('.ProseMirror, fieldset div[contenteditable="true"]');
  if (Array.from(editors).some(other => other !== input && isUsableClaudeComposer(other))) return false;
  const label = element.getAttribute('aria-label') ?? '';
  return element.getAttribute('data-testid') === 'send-button'
    || /^(send( message)?|傳送訊息|送出|送信|senden|전송)$/i.test(label)
    || (!label && Boolean(fieldset));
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
  ],
  sendButtonFilter: isClaudeSendControl,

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

  stopButtonSelectors: [
    'button[aria-label="Stop Response"]',
    'button[aria-label="Stop response"]',
    'button[aria-label="Stop"]',
    'button[aria-label="停止回應"]',
    'button[aria-label="停止"]',
  ],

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
    if (document.querySelector('button[aria-label="Stop Response"]')) return true;
    if (document.querySelector('button[aria-label="Stop response"]')) return true;
    if (document.querySelector('button[aria-label="Stop"]')) return true;
    // 中文介面的 aria-label 不是英文，少了這兩行等於整個串流偵測只剩 data-is-streaming
    if (document.querySelector('button[aria-label="停止回應"]')) return true;
    if (document.querySelector('button[aria-label="停止"]')) return true;
    return false;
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
