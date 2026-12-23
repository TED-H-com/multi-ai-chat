import assert from 'node:assert/strict';
import test from 'node:test';
import { chatGptResponseContentRoot } from '../src/content/chatgptDom.ts';
import { extractResponseContent, serializeResponseText } from '../src/content/responseSerializer.ts';
import { element } from './helpers/responseDom.mts';

test('ChatGPT keeps heading levels, line breaks and paragraph boundaries inside the assistant turn', () => {
  const markdown = element('div', [
    element('h1', [' 設定 ']),
    element('p', ['東京\t  →\r\n大阪  ', element('br'), 'مرحبا 👩🏽‍💻']),
    element('p', [element('br')]),
    element('hr'),
    element('h6', ['Details']),
    element('p', ['Ready']),
  ], { class: 'markdown prose' });
  const turn = element('article', [
    'Thought for 12s',
    element('div', [markdown], { 'data-message-author-role': 'assistant' }),
    'Rate this reply',
  ], { 'data-testid': 'conversation-turn-4' });

  assert.equal(extractResponseContent(turn, chatGptResponseContentRoot),
    '# 設定\n\n東京 → 大阪\nمرحبا 👩🏽‍💻\n\n---\n\n###### Details\n\nReady');
});

test('Gemini omits page controls, non-answer markup and aria-hidden subtrees between words', () => {
  const answer = element('div', [
    'Try ',
    element('button', [element('span', ['Copy code'])]),
    element('script', ['init()']),
    element('noscript', ['Enable JavaScript']),
    element('style', ['.answer {}']),
    element('svg', [element('title', ['Share'])]),
    element('template', ['Loading']),
    element('span', [element('b', ['duplicate'])], { 'aria-hidden': 'true' }),
    element('span', ['again'], { 'aria-hidden': 'false' }),
  ], { class: 'model-response-text' });

  assert.equal(extractResponseContent(answer), 'Try again');
});

test('inline emphasis leaves word separators outside the markers and skips empty runs', () => {
  const paragraph = element('p', [
    'Use', element('strong', [' the ', element('em', ['new']), ' version ']),
    'or', element('del', [' revert']), '.', element('b', [' ']), element('i', ['Why?']),
  ]);
  assert.equal(serializeResponseText(paragraph), 'Use **the *new* version** or ~~revert~~. *Why?*');
});

test('Claude quotes every line, including the blank line between quoted paragraphs', () => {
  const reply = element('div', [
    element('blockquote', [
      element('p', ['First', element('br'), 'second']),
      element('p', [element('strong', ['Third'])]),
    ]),
    element('blockquote', [element('button', ['Copy'])]),
    element('p', ['Outside']),
  ], { 'data-transcript-engine-root': '' });

  assert.equal(extractResponseContent(reply), '> First\n> second\n>\n> **Third**\n\nOutside');
});

test('nested lists keep separate markers, continuation lines and independent numbering', () => {
  const steps = element('ol', [
    element('li', [
      element('p', ['Build', element('br'), 'locally']),
      element('ul', [
        element('li', ['Linux', element('br'), 'or macOS']),
        element('li', ['Windows', element('ol', [element('li', ['Install']), element('li', ['Restart'])])]),
      ]),
    ]),
    '\n',
    element('li', ['Test']),
  ]);

  assert.equal(serializeResponseText(steps), [
    '1. Build',
    '   locally',
    '  - Linux',
    '    or macOS',
    '  - Windows',
    '    1. Install',
    '    2. Restart',
    '2. Test',
  ].join('\n'));
});

test('preserving literal whitespace still normalizes line endings and excess blank lines', () => {
  const text = element('p', ['  Keep\t"a  b"  \r\n   二\r\r\rEnd   ']);
  assert.equal(serializeResponseText(text), 'Keep "a b" 二 End');
  assert.equal(serializeResponseText(text, { preserveTextWhitespace: true }), 'Keep\t"a  b"\n   二\n\nEnd');
});
