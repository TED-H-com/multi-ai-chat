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

// A textarea keeps its text exactly. Only a rich editor turns line breaks
// into layout, so only there may they differ from the prompt.
function isPlainInput(input: Element): boolean {
  return input.tagName === 'TEXTAREA' || input.tagName === 'INPUT';
}

export function composerMatchesPrompt(input: Element, expected: string): boolean {
  const actual = readComposerText(input);
  if (isPlainInput(input)) return actual.replace(/\r\n?/g, '\n').trim() === expected.replace(/\r\n?/g, '\n').trim();
  return collapseLineBreaks(actual).trim() === collapseLineBreaks(expected).trim();
}

/**
 * Whether a draft the page restored when its editor gained focus is the
 * prompt. Rich paragraphs may differ in line breaks, never in spacing or
 * indentation, including at either end. A textarea must match exactly.
 */
export function draftMatchesPrompt(input: Element, expected: string): boolean {
  const actual = readComposerText(input).replace(/\r\n?/g, '\n');
  const prompt = expected.replace(/\r\n?/g, '\n');
  if (isPlainInput(input)) return actual === prompt;
  const outerBreaks = /^\n+|\n+$/g;
  return collapseLineBreaks(actual).replace(outerBreaks, '') === collapseLineBreaks(prompt).replace(outerBreaks, '');
}

// A rich editor makes each line a paragraph. Pasting drops blank lines and
// innerText puts one between paragraphs, so a run of line breaks is layout
// wherever it appears, quoted text included. An empty paragraph may hold a
// lone non-breaking space. Spacing, indentation and the word boundary a line
// break makes still count.
function collapseLineBreaks(value: string): string {
  return value.replace(/\r\n?/g, '\n').replace(/^\u00A0$/gm, '').replace(/\n+/g, '\n');
}
