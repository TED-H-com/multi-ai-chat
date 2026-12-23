const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

const BLOCK_TAGS = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'DD',
  'DETAILS',
  'DIV',
  'DL',
  'DT',
  'FIGCAPTION',
  'FIGURE',
  'FOOTER',
  'HEADER',
  'MAIN',
  'NAV',
  'P',
  'SECTION',
]);
const OMITTED_TAGS = new Set(['BUTTON', 'NOSCRIPT', 'SCRIPT', 'STYLE', 'SVG', 'TEMPLATE']);
const TABLE_SECTION_TAGS = new Set(['TBODY', 'TFOOT', 'THEAD']);

interface SerializationContext {
  protectedBlocks: string[];
  preserveTextWhitespace: boolean;
  codeBlockSelectors: readonly string[];
}

interface SerializationOptions {
  preserveTextWhitespace?: boolean;
  codeBlockSelectors?: readonly string[];
}

// Which text to hand back when a response is finalized. Measured on ChatGPT: the stop button
// disappears while only 39 of the eventual 301 characters have been rendered, and the rest
// lands ~1s later. So the "still generating" signal can end before the last render commits,
// and shipping the text cached mid-stream truncates the answer — in the worst case down to
// its opening line. Streaming is append-only, so the longer of the two is the complete one.
export function longerResponseText(cached: string, fresh: string | null): string {
  return fresh && fresh.length > cached.length ? fresh : cached;
}

export type ResponseContentRoot = (response: Element) => Element | Element[];

export function extractResponseContent(
  response: Element,
  selectContentRoot: ResponseContentRoot = (root) => root,
): string | null {
  const contentRoot = selectContentRoot(response);
  const roots = Array.isArray(contentRoot) ? contentRoot : [contentRoot];
  const text = roots.map((root) => serializeResponseText(root)).filter(Boolean).join('\n\n');
  if (text) return text;

  // Generated media may live next to (rather than inside) the provider's Markdown root.
  // Search the stable outer turn so selecting a narrow text root never loses image output.
  const responseTag = typeof response.tagName === 'string' ? response.tagName.toUpperCase() : '';
  const assets = ['IMG', 'CANVAS', 'VIDEO'].includes(responseTag)
    ? [response]
    : Array.from(response.querySelectorAll?.('img, canvas, video') ?? []);
  for (const asset of assets) {
    const label = generatedMediaLabel(asset);
    if (label !== null) return label ? `[Image generated: ${label}]` : '[Image generated]';
  }
  return null;
}

// A loading placeholder can sit in a hidden or aria-hidden subtree. A picture
// that has the hidden attribute, or sits inside an element that has it, is
// never shown. An aria-hidden picture still counts when a role="img" wrapper
// outside any hidden subtree labels it for screen readers.
const HIDDEN_SUBTREE = '[aria-hidden="true"], [hidden]';
function generatedMediaLabel(asset: Element): string | null {
  if (asset.closest?.('[hidden]')) return null;
  if (!asset.closest?.(HIDDEN_SUBTREE)) return asset.getAttribute?.('alt')?.trim() ?? '';
  const wrapper = asset.closest?.('[role="img"]');
  const label = wrapper?.getAttribute('aria-label')?.trim();
  return wrapper && label && !wrapper.closest(HIDDEN_SUBTREE) ? label : null;
}

export function serializeResponseText(root: Element, options: SerializationOptions = {}): string {
  const context: SerializationContext = {
    protectedBlocks: [],
    preserveTextWhitespace: options.preserveTextWhitespace ?? false,
    codeBlockSelectors: options.codeBlockSelectors ?? [],
  };
  const serialized = normalizeDocument(serializeNode(root, context));
  // Replacer function, not a string: `$&`, `$'` and `` $` `` inside a code block would be
  // expanded by String.replace as substitution patterns, rewriting the code that gets restored.
  return context.protectedBlocks.reduce(
    (text, block, index) => text.replace(protectedToken(index), (_, offset: number) => {
      // The token already has its quote or list prefix. Repeat quote markers
      // and indent past the list marker on every subsequent line of code.
      const prefix = text.slice(text.lastIndexOf('\n', offset) + 1, offset);
      const continuation = prefix.replace(/[^ >]/g, ' ');
      return continuation ? block.split('\n').join(`\n${continuation}`) : block;
    }),
    serialized,
  );
}

function isOmitted(element: Element): boolean {
  return OMITTED_TAGS.has(tagName(element)) || attribute(element, 'aria-hidden') === 'true';
}

function serializeNode(node: Node, context: SerializationContext): string {
  if (node.nodeType === TEXT_NODE) return context.preserveTextWhitespace ? node.textContent ?? '' : normalizeText(node.textContent ?? '');
  const element = node as Element;
  if (node.nodeType !== ELEMENT_NODE && node.nodeType !== undefined) return '';
  if (typeof element.tagName !== 'string') return '';
  if (isOmitted(element)) return '';
  if (!element.childNodes) return context.preserveTextWhitespace ? element.textContent ?? '' : normalizeText(element.textContent ?? '');

  const tag = tagName(element);
  if (context.codeBlockSelectors.some((selector) => element.matches?.(selector))) {
    const pre = firstDescendantByTag(element, 'PRE');
    if (pre) return block(protectCodeBlock(pre, context));
  }
  if (tag === 'BR') return '\n';
  if (tag === 'HR') return block('---');
  if (tag === 'PRE') return block(protectCodeBlock(element, context));
  if (tag === 'TABLE') return block(tableToMarkdown(element));
  if (tag === 'UL' || tag === 'OL') return block(serializeList(element, tag === 'OL', context, 0));
  if (tag === 'BLOCKQUOTE') return block(serializeBlockquote(element, context));
  if (/^H[1-6]$/.test(tag)) {
    const content = serializeChildren(element, context).trim();
    return content ? block(`${'#'.repeat(Number(tag[1]))} ${content}`) : '';
  }

  if (tag === 'CODE') return inlineCode(visibleTextOrLabel(element, plainText(element)));
  if (tag === 'A') return serializeLink(element);
  const content = serializeChildren(element, context);
  if (tag === 'STRONG' || tag === 'B') return wrapInline(content, '**');
  if (tag === 'EM' || tag === 'I') return wrapInline(content, '*');
  if (tag === 'DEL' || tag === 'S' || tag === 'STRIKE') return wrapInline(content, '~~');
  if (tag === 'IMG' || tag === 'CANVAS' || tag === 'VIDEO') return '';
  if (tag === 'LI') return block(content);
  return BLOCK_TAGS.has(tag) ? block(content) : content;
}

function serializeChildren(element: Element, context: SerializationContext): string {
  let output = '';
  for (const child of Array.from(element.childNodes ?? [])) output += serializeNode(child, context);
  return output;
}

function serializeBlockquote(element: Element, context: SerializationContext): string {
  const content = normalizeDocument(serializeChildren(element, context));
  if (!content) return '';
  return content
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');
}

function serializeList(element: Element, ordered: boolean, context: SerializationContext, depth: number): string {
  const items = directChildElements(element).filter((child) => tagName(child) === 'LI' && !isOmitted(child));
  const start = ordered ? Number.parseInt(attribute(element, 'start') ?? '1', 10) : 1;
  const first = Number.isFinite(start) ? start : 1;
  return items
    .map((item, index) => serializeListItem(item, ordered ? `${first + index}.` : '-', context, depth))
    .filter(Boolean)
    .join('\n');
}

function serializeListItem(item: Element, marker: string, context: SerializationContext, depth: number): string {
  const indent = '  '.repeat(depth);
  const continuationIndent = `${indent}${' '.repeat(marker.length + 1)}`;
  const output: string[] = [];
  let content = '';
  // A paragraph can follow a nested list within the same item. Emit each run
  // of prose where it occurs and give only the first run the item's marker.
  const flushContent = () => {
    const [first, ...rest] = normalizeDocument(content).split('\n');
    content = '';
    if (!output.length) output.push(`${indent}${marker}${first ? ` ${first}` : ''}`);
    else if (first) output.push('', `${continuationIndent}${first}`);
    for (const line of rest) output.push(`${continuationIndent}${line}`);
  };

  for (const child of Array.from(item.childNodes ?? [])) {
    if (child.nodeType === ELEMENT_NODE) {
      const childElement = child as Element;
      const childTag = tagName(childElement);
      if (childTag === 'UL' || childTag === 'OL') {
        if (isOmitted(childElement)) continue;
        const nestedList = serializeList(childElement, childTag === 'OL', context, depth + 1);
        if (nestedList) {
          flushContent();
          output.push(nestedList);
        }
        continue;
      }
    }
    content += serializeNode(child, context);
  }

  flushContent();
  return output.join('\n');
}

function tableToMarkdown(table: Element): string {
  const rows = tableRows(table)
    .map((row) => directChildElements(row).filter((cell) => ['TH', 'TD'].includes(tagName(cell))).map(tableCellText))
    .filter((row) => row.length > 0);
  if (rows.length === 0) return '';

  const width = Math.max(...rows.map((row) => row.length));
  const normalizedRows = rows.map((row) => [...row, ...Array.from({ length: width - row.length }, () => '')]);
  const line = (cells: readonly string[]) => `| ${cells.join(' | ')} |`;
  const [header, ...body] = normalizedRows;
  return [line(header), line(Array.from({ length: width }, () => '---')), ...body.map(line)].join('\n');
}

function tableRows(table: Element): Element[] {
  const rows: Element[] = [];
  const visit = (container: Element) => {
    for (const child of directChildElements(container)) {
      if (isOmitted(child)) continue;
      const tag = tagName(child);
      if (tag === 'TR') rows.push(child);
      else if (TABLE_SECTION_TAGS.has(tag)) visit(child);
    }
  };
  visit(table);
  return rows;
}

function tableCellText(cell: Element): string {
  // Keep the column so later values still line up with their headings.
  if (isOmitted(cell)) return '';
  const text = plainText(cell, ' ').replace(/\s+/g, ' ').trim();
  return text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
}

// Read literal text without reintroducing omitted descendants via textContent.
// Table cells separate fragments, while inline tokens can span adjacent nodes.
function plainText(element: Element, padding = ''): string {
  let output = '';
  for (const child of Array.from(element.childNodes ?? [])) {
    if (child.nodeType === TEXT_NODE) {
      output += child.textContent ?? '';
      continue;
    }
    const childElement = child as Element;
    if (child.nodeType !== ELEMENT_NODE || typeof childElement.tagName !== 'string') continue;
    if (isOmitted(childElement)) continue;
    if (tagName(childElement) === 'BR') output += ' ';
    else output += padding + plainText(childElement, padding) + padding;
  }
  return output;
}

const OMITTED_SELECTOR = [...Array.from(OMITTED_TAGS, (tag) => tag.toLowerCase()), '[aria-hidden="true"]'].join(', ');

// Read code node by node so a hidden code preview stays out, keeping the line
// boundaries that <br> and block-level lines render, as innerText would.
function codeText(element: Element): string {
  let output = '';
  const endLine = () => {
    if (output && !output.endsWith('\n')) output += '\n';
  };
  for (const child of Array.from(element.childNodes ?? [])) {
    if (child.nodeType === TEXT_NODE) {
      output += child.textContent ?? '';
      continue;
    }
    const childElement = child as Element;
    if (child.nodeType !== ELEMENT_NODE || typeof childElement.tagName !== 'string') continue;
    if (isOmitted(childElement)) continue;
    if (tagName(childElement) === 'BR') {
      output += '\n';
      continue;
    }
    const display = typeof getComputedStyle === 'function' ? getComputedStyle(childElement).display : '';
    if (display === 'none') continue;
    const isBlock = display ? !/^(?:inline|contents|ruby|table-cell)/.test(display) : BLOCK_TAGS.has(tagName(childElement));
    if (isBlock) endLine();
    output += childElement.querySelector?.(OMITTED_SELECTOR)
      ? codeText(childElement)
      : (childElement as HTMLElement).innerText ?? childElement.textContent ?? '';
    if (isBlock) endLine();
  }
  return output;
}

function protectCodeBlock(element: Element, context: SerializationContext): string {
  const codeElement = firstDescendantByTag(element, 'CODE');
  const codeRoot = codeElement ?? element;
  // Syntax highlighters can put each line in a block span without newline text
  // nodes. innerText retains those line boundaries and indentation. It would
  // also read a hidden code preview, so a block with one is read node by node.
  const text = !codeElement && element.querySelector?.('code')
    ? codeText(element)
    : (codeRoot as HTMLElement).innerText || codeRoot.textContent || '';
  const code = text.replace(/\r\n?/g, '\n');
  const language = (codeElement ? codeLanguage(codeElement) : '') || codeLanguage(element);
  const longestFence = Math.max(0, ...Array.from(code.matchAll(/`+/g), (match) => match[0].length));
  const fence = '`'.repeat(Math.max(3, longestFence + 1));
  const blockText = `${fence}${language ? language : ''}\n${code}${code.endsWith('\n') ? '' : '\n'}${fence}`;
  const index = context.protectedBlocks.push(blockText) - 1;
  return protectedToken(index);
}

function inlineCode(value: string): string {
  const code = value.replace(/\s*\n\s*/g, ' ');
  if (!code) return '';
  const longestFence = Math.max(0, ...Array.from(code.matchAll(/`+/g), (match) => match[0].length));
  const fence = '`'.repeat(Math.max(1, longestFence + 1));
  // CommonMark strips one space from each end of a padded span, except a
  // span made only of spaces, which therefore needs no padding.
  const needsPadding = !/^ +$/.test(code) && /^\s|\s$|^`|`$/.test(code);
  return `${fence}${needsPadding ? ' ' : ''}${code}${needsPadding ? ' ' : ''}${fence}`;
}

// Use an explicit label only when the visible text is all aria-hidden.
// Without a label, keep the text: inline code can be just a space.
function visibleTextOrLabel(element: Element, text: string): string {
  return text.trim() ? text : attribute(element, 'aria-label')?.trim() || text;
}

function serializeLink(element: Element): string {
  const label = normalizeText(visibleTextOrLabel(element, plainText(element))).trim();
  const href = safeHttpUrl(attribute(element, 'href'));
  if (!label) return href ?? '';
  if (!href || label === href) return label;
  const escapedLabel = label.replace(/(\\|\[|\])/g, '\\$1');
  const escapedHref = href.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s/g, '%20');
  return `[${escapedLabel}](${escapedHref})`;
}

function safeHttpUrl(value: string | undefined): string | undefined {
  if (!value || Array.from(value).some((character) => character.charCodeAt(0) <= 31)) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function codeLanguage(element: Element): string {
  const className = attribute(element, 'class') ?? '';
  const classMatch = className.match(/(?:^|\s)language-([\w+-]+)/i);
  const candidate = classMatch?.[1] ?? attribute(element, 'data-language') ?? attribute(element, 'data-lang') ?? '';
  return /^[\w+-]+$/.test(candidate) ? candidate : '';
}

function firstDescendantByTag(element: Element, wantedTag: string): Element | undefined {
  for (const child of directChildElements(element)) {
    if (isOmitted(child)) continue;
    if (tagName(child) === wantedTag) return child;
    const descendant = firstDescendantByTag(child, wantedTag);
    if (descendant) return descendant;
  }
  return undefined;
}

function directChildElements(element: Element): Element[] {
  return Array.from(element.childNodes ?? []).filter(
    (child): child is Element => child.nodeType === ELEMENT_NODE && typeof (child as Element).tagName === 'string',
  );
}

function wrapInline(content: string, marker: string): string {
  const leading = content.match(/^\s*/)?.[0] ?? '';
  const trailing = content.match(/\s*$/)?.[0] ?? '';
  const core = content.slice(leading.length, content.length - trailing.length);
  return core ? `${leading}${marker}${core}${marker}${trailing}` : content;
}

function block(content: string): string {
  const normalized = content.replace(/^\n+|\n+$/g, '');
  return normalized ? `\n\n${normalized}\n\n` : '';
}

function normalizeText(value: string): string {
  return value.replace(/[\t\r\n ]+/g, ' ');
}

function normalizeDocument(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => (line.trim() ? line.replace(/[\t ]+$/g, '') : ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function attribute(element: Element, name: string): string | undefined {
  try {
    return element.getAttribute?.(name) ?? undefined;
  } catch {
    return undefined;
  }
}

function tagName(element: Element): string {
  return element.tagName.toUpperCase();
}

function protectedToken(index: number): string {
  return `\uE000MAC_PRE_${index}\uE001`;
}
