import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript-legacy';

interface AdapterConfig {
  provider: string;
  preserveExistingDraft?: boolean;
  sendConfirmation?: string;
  immediateSendAfterInsertion?: boolean;
  responseTracking?: string;
  inputSelectors: string[];
  sendButtonSelectors: string[];
  responseSelectors: string[];
  loginDetector: () => boolean | null;
  isThinking?: () => boolean;
  inputFilter?: (element: Element) => boolean;
  sendButtonFilter?: (element: Element, input: Element) => boolean;
  stopButtonSelectors?: string[];
  stopButtonFilter?: (element: Element) => boolean;
}

function captureAdapter(provider: string): AdapterConfig {
  const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
  const context = vm.createContext({
    HTMLElement: class {}, HTMLInputElement: class {}, HTMLTextAreaElement: class {},
    window: {}, document: {}, setTimeout, clearTimeout,
  });
  const cache = new Map<string, Record<string, unknown>>();
  let config: AdapterConfig | undefined;
  const load = (file: string): Record<string, unknown> => {
    const cached = cache.get(file);
    if (cached) return cached;
    const module = { exports: {} as Record<string, unknown> };
    cache.set(file, module.exports);
    const source = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const run = vm.runInContext(`(function(require, module, exports) {${source}\n})`, context, { filename: file });
    run((relative: string) => relative === './base'
      ? { createContentScript: (value: AdapterConfig) => { config = value; } }
      : load(path.resolve(path.dirname(file), `${relative}.ts`)), module, module.exports);
    return module.exports;
  };
  load(path.join(root, `src/content/${provider}.ts`));
  assert.ok(config, `${provider} must register a content adapter`);
  return config;
}

test('every provider adapter implements the shared send, response, and readiness contract', () => {
  for (const provider of ['chatgpt', 'gemini', 'grok', 'meta', 'claude']) {
    const config = captureAdapter(provider);
    assert.equal(config.provider, provider);
    assert.ok(config.inputSelectors.length > 0, `${provider} input selectors`);
    assert.ok(config.sendButtonSelectors.length > 0, `${provider} send selectors`);
    assert.ok(config.responseSelectors.length > 0, `${provider} response selectors`);
    assert.equal(typeof config.loginDetector, 'function', `${provider} readiness detector`);
    assert.equal(typeof config.isThinking, 'function', `${provider} streaming detector`);
    assert.equal(typeof config.inputFilter, 'function', `${provider} scoped input filter`);
    assert.equal(typeof config.sendButtonFilter, 'function', `${provider} scoped send filter`);
    assert.ok((config.stopButtonSelectors?.length ?? 0) > 0, `${provider} stop selectors`);
  }
});

test('Claude rejects unrelated editors and send buttons that belong to another form or fieldset', () => {
  const config = captureAdapter('claude');
  const own = { contains: () => true };
  const foreign = { contains: () => false };
  const element = (options: {
    prose?: boolean; fieldset?: object; form?: object; owner?: object; button?: boolean; label?: string;
  } = {}) => ({
    isContentEditable: true,
    disabled: false,
    form: options.owner,
    getAttribute: (name: string) => name === 'contenteditable' ? 'true'
      : name === 'aria-label' ? options.label ?? null : null,
    matches: (selector: string) => options.button ? selector === 'button'
      : Boolean(options.prose && selector.includes('ProseMirror')),
    closest: (selector: string) => selector === 'fieldset' ? options.fieldset ?? null
      : selector === 'form' ? options.form ?? null : null,
  }) as unknown as Element;
  assert.equal(config.inputFilter?.(element({ prose: true })), true);
  assert.equal(config.inputFilter?.(element({ fieldset: own })), true);
  assert.equal(config.inputFilter?.(element()), false);
  const input = element({ fieldset: own });
  assert.equal(config.sendButtonFilter?.(element({ button: true, fieldset: own }), input), true);
  assert.equal(config.sendButtonFilter?.(element({ button: true, fieldset: own, label: 'Attach files' }), input), false);
  assert.equal(config.sendButtonFilter?.(element({ button: true, fieldset: own, label: 'Send message' }), input), true);
  assert.equal(config.sendButtonFilter?.(element({ button: true }), input), false);
  // Send is not required to sit inside the editor's own wrapper.
  assert.equal(config.sendButtonFilter?.(element({ button: true, label: 'Send message' }), input), true);
  assert.equal(config.sendButtonFilter?.(element({ button: true, label: 'Send message' }), element({ prose: true })), true);
  assert.equal(config.sendButtonFilter?.(element({ button: true, form: own, label: 'Send message' }), input), true);
  // A control inside another fieldset or form, or bound to one by its form attribute, is not ours.
  assert.equal(config.sendButtonFilter?.(element({ button: true, fieldset: foreign, label: 'Send message' }), input), false);
  assert.equal(config.sendButtonFilter?.(element({ button: true, form: foreign, label: 'Send message' }), input), false);
  assert.equal(config.sendButtonFilter?.(element({ button: true, fieldset: own, owner: foreign, label: 'Send message' }), input), false);
});

test('Gemini sends its verified first click without a background-tab timer, while ChatGPT tracks remounted responses semantically', () => {
  const gemini = captureAdapter('gemini');
  const chatgpt = captureAdapter('chatgpt');
  assert.equal(gemini.sendConfirmation, 'single-activation');
  assert.equal(gemini.immediateSendAfterInsertion, true);
  assert.equal(chatgpt.responseTracking, 'semantic-latest');
});

test('multi-provider API abstraction ensures required properties are present', () => {
  for (const provider of ['chatgpt', 'gemini', 'grok', 'meta', 'claude']) {
    const config = captureAdapter(provider);
    assert.equal(config.provider, provider);
    assert.ok(config.inputSelectors, `${provider} inputSelectors is missing`);
    assert.ok(config.sendButtonSelectors, `${provider} sendButtonSelectors is missing`);
    assert.ok(config.responseSelectors, `${provider} responseSelectors is missing`);
    assert.ok(config.loginDetector, `${provider} loginDetector is missing`);
  }
});

test('ChatGPT and Meta preserve existing drafts and never retry an ambiguous click', () => {
  for (const provider of ['chatgpt', 'meta']) {
    const config = captureAdapter(provider);
    assert.equal(config.preserveExistingDraft, true);
    assert.equal(config.sendConfirmation, 'single-activation');
  }
});

test('ChatGPT stops a reply with the composer Stop, never with the send button of a dictation or recording bar', () => {
  const config = captureAdapter('chatgpt');
  // The composer's primary action while a reply streams, as ChatGPT web build 47fe67c7
  // renders it: in the composer form, or as the send button of one of its recording bars,
  // which takes the same label.
  const stop = (label: string, bar?: string) => ({
    id: '',
    getAttribute: (name: string) => ({ 'data-composer-primary-action': '', type: 'button', 'aria-label': label } as Record<string, string>)[name] ?? null,
    closest: (selector: string) => selector.includes('form[data-chatgpt-composer]')
      || (bar !== undefined && selector.split(',').some(part => part.trim() === bar)) ? {} : null,
  }) as unknown as Element;
  for (const label of ['停止', 'Stop']) {
    assert.equal(config.stopButtonFilter?.(stop(label)), true, label);
    for (const bar of ['[data-dictation-recording-controls]', '[data-testid="audio-attachment-recording"]']) {
      assert.equal(config.stopButtonFilter?.(stop(label, bar)), false, `${bar} ${label}`);
    }
  }
});
