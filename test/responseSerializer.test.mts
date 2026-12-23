import assert from 'node:assert/strict';
import test from 'node:test';
import { chatGptResponseContentRoot } from '../src/content/chatgptDom.ts';
import { grokResponseContentRoot } from '../src/content/grokDom.ts';
import { metaResponseContentRoot } from '../src/content/metaDom.ts';
import { extractResponseContent, longerResponseText, serializeResponseText } from '../src/content/responseSerializer.ts';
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

test('fenced blocks preserve indentation, blank lines and embedded fences without mixing languages', () => {
  const reply = element('div', [
    element('pre', [
      element('button', ['Copy']),
      element('code', ['  line 1  \r\n\r\n\r\n```\r\tline 2\n'], { class: 'hljs language-c++' }),
    ], { 'data-language': 'text' }),
    element('p', ['Output']),
    element('pre', ['  A  B']),
  ], { class: 'font-claude-response' });

  assert.equal(extractResponseContent(reply),
    '````c++\n  line 1  \n\n\n```\n\tline 2\n````\n\nOutput\n\n```\n  A  B\n```');
});

test('code language falls back to the pre label and rejects display text as a fence language', () => {
  const pre = element('pre', [element('code', ['x'], { 'data-lang': 'Copy code' })], { 'data-language': 'python' });
  assert.equal(serializeResponseText(pre), '```python\nx\n```');
  assert.equal(serializeResponseText(element('pre', ['y'], { 'data-language': 'js\nCopy' })), '```\ny\n```');
});

test('inline code retains literal spaces, folds newlines and fences backticks as data', () => {
  const text = element('p', [
    'Use ', element('code', ['a  +\n  b']), ' with ', element('code', ['`x`']),
    ' or ', element('code', [' y ']), element('code'), '.',
  ]);

  assert.equal(serializeResponseText(text), 'Use `a  + b` with `` `x` `` or `  y  `.');
});

test('links escape Markdown delimiters and keep bare or unlabelled URLs only once', () => {
  const url = 'https://example.org/doc';
  const links = element('p', [
    element('a', ['  Guide\t[A\\B] '], { href: 'https://example.org/a (b)' }),
    ' ', element('a', [url], { href: url }),
    ' ', element('a', [], { href: 'http://example.org' }),
  ]);

  assert.equal(serializeResponseText(links),
    '[Guide \\[A\\\\B\\]](https://example.org/a%20%28b%29) https://example.org/doc http://example.org/');
});

test('unsafe, relative and control-bearing destinations leave only the visible link label', () => {
  for (const href of ['javascript:alert(1)', 'data:text/plain,ignored', '/settings', 'https://ex\nample.org/']) {
    assert.equal(serializeResponseText(element('a', ['Details'], { href })), 'Details', href);
  }
});

test('tables preserve section order, escape cell delimiters and pad short rows to the widest row', () => {
  const table = element('table', [
    element('thead', [element('tr', [element('th', ['Path']), element('th', ['Notes'])])]),
    element('tbody', [
      element('tr', [
        element('td', ['C:\\bin|lib']),
        element('td', ['One', element('br'), 'two\t   words', element('button', ['Copy'])]),
        element('td', ['✅']),
      ]),
      element('tr'),
    ]),
    element('tfoot', [element('tr', [element('td', [element('strong', ['Total'])]), element('td', ['1'])])]),
  ]);

  assert.equal(serializeResponseText(table), [
    '| Path | Notes |  |',
    '| --- | --- | --- |',
    '| C:\\\\bin\\|lib | One two words | ✅ |',
    '| Total | 1 |  |',
  ].join('\n'));
});

test('Meta joins nonempty fragments once even when prose contains a code block', () => {
  const turn = element('div', [
    element('div', ['Example', element('pre', ['x'])], { class: 'ur-markdown' }),
    element('div', [element('button', ['Copy'])], { class: 'ur-markdown' }),
    element('div', [element('pre', ['preview'])], { hidden: '' }),
    element('pre', ['y']),
    element('p', ['Done'], { class: 'ur-markdown' }),
  ], { 'data-testid': 'assistant-message' });

  assert.equal(extractResponseContent(turn, metaResponseContentRoot),
    'Example\n\n```\nx\n```\n\n```\ny\n```\n\nDone');
});

test('Grok falls back to media outside empty Markdown and prefers text as soon as it arrives', () => {
  const turn = (text: string) => element('div', [
    element('div', [text], { class: 'response-content-markdown' }),
    element('img', [], { alt: '  雪山  ' }),
  ], { 'data-testid': 'assistant-message' });

  assert.equal(extractResponseContent(turn('  '), grokResponseContentRoot), '[Image generated: 雪山]');
  assert.equal(extractResponseContent(turn('Here it is'), grokResponseContentRoot), 'Here it is');
});

test('media-only roots get a fallback while an empty streaming shell has no answer', () => {
  assert.equal(extractResponseContent(element('canvas')), '[Image generated]');
  assert.equal(extractResponseContent(element('div', [element('video')])), '[Image generated]');
  assert.equal(extractResponseContent(element('div', [element('table'), element('button', ['Copy'])])), null);
});

test('a final read must grow past the cached length to replace it, even by one character', () => {
  assert.equal(longerResponseText('Yes', 'No!'), 'Yes');
  assert.equal(longerResponseText('Yes', 'Yes.'), 'Yes.');
});

test('a parent list item keeps instructions after its sublist in reading order', () => {
  const tasks = element('ul', [
    element('li', [
      element('p', ['Before deploying:']),
      element('ol', [element('li', ['Back up']), element('li', ['Verify backup'])]),
      element('p', ['Now deploy.']),
    ]),
    element('li', ['Monitor']),
  ]);

  assert.equal(serializeResponseText(tasks),
    '- Before deploying:\n  1. Back up\n  2. Verify backup\n\n  Now deploy.\n- Monitor');
});

test('aria-hidden list and table markup stays out of the answer even inside visible structures', () => {
  const hidden = { 'aria-hidden': 'true' };
  const reply = element('div', [
    element('ul', [
      element('li', ['Preview'], hidden),
      element('li', ['Result', element('ol', [element('li', ['Loading'])], hidden)]),
    ]),
    element('table', [
      element('thead', [element('tr', [
        element('th', ['Name', element('span', ['Sort'], hidden)]), element('th', ['Score']),
      ])]),
      element('tbody', [
        element('tr', [element('td', ['Old']), element('td', ['0'])], hidden),
        element('tr', [element('td', ['Current']), element('td', ['42'])]),
        element('tr', [element('td', ['Duplicate'], hidden), element('td', ['43'])]),
      ]),
    ]),
  ], { class: 'markdown' });

  assert.equal(extractResponseContent(reply), '- Result\n\n| Name | Score |\n| --- | --- |\n| Current | 42 |\n|  | 43 |');
});

test('link labels and inline code exclude decorative titles and hidden copies of the text', () => {
  const answer = element('p', [
    element('a', [
      element('span', ['Docs']),
      element('svg', [element('title', ['Open in new tab'])]),
    ], { href: 'https://example.org/docs' }),
    ' say to use ',
    element('code', [
      element('span', ['x']), '  +  ', element('span', ['y']),
      element('span', ['x + y'], { 'aria-hidden': 'true' }),
    ]),
  ]);

  assert.equal(serializeResponseText(answer), '[Docs](https://example.org/docs) say to use `x  +  y`');
});

test('code stays inside its quote or list item through the closing fence', () => {
  const answer = element('div', [
    element('blockquote', [element('pre', [element('code', ['if ok:\n    run()'], { 'data-lang': 'python' })])]),
    element('ol', [
      element('li', [element('pre', ['echo "$&"'])]),
      element('li', ['Check the output']),
    ]),
    element('p', ['End']),
  ], { class: 'font-claude-response' });

  assert.equal(extractResponseContent(answer), [
    '> ```python',
    '> if ok:',
    '>     run()',
    '> ```',
    '',
    '1. ```',
    '   echo "$&"',
    '   ```',
    '2. Check the output',
    '',
    'End',
  ].join('\n'));
});

test('decorative media in an aria-hidden subtree cannot become the generated answer', () => {
  const turn = (...assets: Element[]) => element('div', [
    element('div', [element('img', [], { alt: 'Loading' })], { 'aria-hidden': 'true' }),
    element('div', [], { class: 'response-content-markdown' }),
    ...assets,
  ], { 'data-testid': 'assistant-message' });

  assert.equal(extractResponseContent(turn(), grokResponseContentRoot), null);
  assert.equal(extractResponseContent(turn(element('img', [], { alt: 'Map' })), grokResponseContentRoot),
    '[Image generated: Map]');
});

test('a link or inline code whose visible text is aria-hidden keeps its explicit label', () => {
  const root = element('p', [
    'See ',
    element('a', [element('span', ['Guide'], { 'aria-hidden': 'true' })], { href: 'https://example.org/', 'aria-label': 'Guide' }),
    ' and run ',
    element('code', [element('span', ['npm test'], { 'aria-hidden': 'true' })], { 'aria-label': 'npm test' }),
    '.',
  ]);
  assert.equal(serializeResponseText(root), 'See [Guide](https://example.org/) and run `npm test`.');
  // Visible text still wins over the label, and an unlabelled icon link stays a bare URL.
  const visible = element('a', ['Guide', element('span', ['↗'], { 'aria-hidden': 'true' })], { href: 'https://example.org/', 'aria-label': 'Guide, opens in a new tab' });
  assert.equal(serializeResponseText(element('p', [visible])), '[Guide](https://example.org/)');
  const icon = element('a', [element('span', ['↗'], { 'aria-hidden': 'true' })], { href: 'https://example.org/' });
  assert.equal(serializeResponseText(element('p', [icon])), 'https://example.org/');
});

test('a labelled image wrapper is generated media even when its picture is aria-hidden', () => {
  const turn = (media: Element) => element('div', [
    element('div', [], { class: 'response-content-markdown' }),
    media,
  ], { 'data-testid': 'assistant-message' });
  const picture = () => element('img', [], { 'aria-hidden': 'true' });
  assert.equal(extractResponseContent(turn(element('div', [picture()], { role: 'img', 'aria-label': 'Generated map' })), grokResponseContentRoot),
    '[Image generated: Generated map]');
  // A labelled wrapper inside a hidden loading placeholder is still decoration.
  const loading = element('div', [element('div', [picture()], { role: 'img', 'aria-label': 'Loading' })], { 'aria-hidden': 'true' });
  assert.equal(extractResponseContent(turn(loading), grokResponseContentRoot), null);
});

test('a code block reads its visible source, not an aria-hidden code preview beside it', () => {
  const root = element('div', [element('pre', [
    element('code', ['preview'], { 'aria-hidden': 'true' }),
    'first',
    element('br'),
    'second\n  third',
  ])]);
  assert.equal(serializeResponseText(root), '```\nfirst\nsecond\n  third\n```');
});

test('inline code that is only spaces stays a code span of the same spaces', () => {
  // CommonMark keeps every space of a code span made only of spaces, so
  // padding it would add two spaces to the code.
  for (const spaces of [' ', '   ']) {
    const root = element('p', ['Use ', element('code', [spaces]), ' as the separator.']);
    assert.equal(serializeResponseText(root), `Use \`${spaces}\` as the separator.`);
  }
  const tab = element('p', ['Use ', element('code', ['\t']), ' as the separator.']);
  assert.equal(serializeResponseText(tab), 'Use ` \t ` as the separator.');
});

test('a picture or labelled image wrapper in a hidden placeholder is not generated media', () => {
  const turn = (media: Element) => element('div', [
    element('div', [], { class: 'response-content-markdown' }),
    media,
  ], { 'data-testid': 'assistant-message' });
  const picture = () => element('img', [], { 'aria-hidden': 'true' });
  const placeholders = [
    element('div', [picture()], { role: 'img', 'aria-label': 'Loading', hidden: '' }),
    element('div', [element('div', [picture()], { role: 'img', 'aria-label': 'Loading' })], { hidden: '' }),
    element('div', [element('img', [], { alt: 'Loading' })], { hidden: '' }),
    element('div', [element('img', [], { hidden: '' })], { role: 'img', 'aria-label': 'Loading' }),
  ];
  for (const placeholder of placeholders) {
    assert.equal(extractResponseContent(turn(placeholder), grokResponseContentRoot), null);
  }
  // The real picture beside a hidden placeholder still counts.
  const real = element('div', [placeholders[0], element('img', [], { alt: 'Generated map' })]);
  assert.equal(extractResponseContent(turn(real), grokResponseContentRoot), '[Image generated: Generated map]');
});

test('a code block with a hidden preview keeps the line boundaries of its visible lines', () => {
  const preview = () => element('code', ['preview'], { 'aria-hidden': 'true' });
  const divs = element('pre', [
    preview(),
    element('div', [element('span', ['def f():'])]),
    element('div', [element('span', ['    return 1'])]),
  ]);
  assert.equal(serializeResponseText(element('div', [divs])), '```\ndef f():\n    return 1\n```');
  // Highlighters can also render each line as a block-level span.
  const spans = element('pre', [
    preview(),
    element('span', ['first'], { class: 'line' }),
    element('span', ['not shown'], { class: 'gone' }),
    element('span', ['second'], { class: 'line' }),
  ]);
  const scope = globalThis as { getComputedStyle?: unknown };
  const original = scope.getComputedStyle;
  const display: Record<string, string> = { line: 'block', gone: 'none' };
  scope.getComputedStyle = (node: Element) => ({ display: display[node.getAttribute('class') ?? ''] ?? 'inline' });
  // A line break that is not displayed does not split a line.
  const hiddenBreak = element('pre', [
    preview(),
    'one ',
    element('br', [], { class: 'gone' }),
    'line',
    element('br', []),
    'next',
  ]);
  try {
    assert.equal(serializeResponseText(element('div', [spans])), '```\nfirst\nsecond\n```');
    assert.equal(serializeResponseText(element('div', [hiddenBreak])), '```\none line\nnext\n```');
  } finally {
    scope.getComputedStyle = original;
  }
});
