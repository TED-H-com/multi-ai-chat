/** Read visual paragraph boundaries rather than concatenating rich-editor blocks. */
export function readComposerText(input: Element): string {
  if (input.tagName === 'TEXTAREA' || input.tagName === 'INPUT') return (input as HTMLTextAreaElement).value;
  const editor = input as HTMLElement;
  return editor.innerText || editor.textContent || '';
}

/**
 * Whether an editor holds text a person could have typed. Some editors keep a
 * zero-width character in an empty paragraph, which trim() leaves in place.
 */
export function hasDraftText(value: string): boolean {
  return /[^\s\u200B-\u200D\u2060\uFEFF]/.test(value);
}

export function composerMatchesPrompt(input: Element, expected: string): boolean {
  return collapseLineBreaks(readComposerText(input)).trim() === collapseLineBreaks(expected).trim();
}

/**
 * Whether a draft the page restored when its editor gained focus is the
 * prompt. Rich paragraphs may differ in line breaks, never in spacing or
 * indentation, including at either end. A textarea must match exactly.
 */
export function draftMatchesPrompt(input: Element, expected: string): boolean {
  const actual = readComposerText(input).replace(/\r\n?/g, '\n');
  const prompt = expected.replace(/\r\n?/g, '\n');
  if (input.tagName === 'TEXTAREA' || input.tagName === 'INPUT') return actual === prompt;
  const outerBreaks = /^\n+|\n+$/g;
  return collapseLineBreaks(actual).replace(outerBreaks, '') === collapseLineBreaks(prompt).replace(outerBreaks, '');
}

// Rich editors add layout breaks between paragraphs. Collapse only formatting
// line breaks: preserve horizontal whitespace, word boundaries and quoted source.
function collapseLineBreaks(value: string): string {
  const normalized = value.replace(/\r\n?/g, '\n');
  const literals = /"(?:\\.|[^"\\])*"|(?<![\p{L}\p{N}_])'(?:\\.|[^'\\])*'(?![\p{L}\p{N}_])/gu;
  let result = '';
  let end = 0;
  for (const match of normalized.matchAll(literals)) {
    result += normalized.slice(end, match.index).replace(/\n+/g, '\n') + match[0];
    end = match.index + match[0].length;
  }
  return result + normalized.slice(end).replace(/\n+/g, '\n');
}
