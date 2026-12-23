// Static checks for the promises in store/PRIVACY.md and the README
// "Permissions and privacy" section that no runtime test can observe:
// what the shipped code is able to contact, which permissions it declares and
// which bundles can touch the HackMD token. Each test names the sentence it guards.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript-legacy';
import { repoRoot } from './helpers/sourceModule.mts';

interface Manifest {
  permissions: string[];
  optional_permissions?: string[];
  host_permissions: string[];
  optional_host_permissions?: string[];
  minimum_chrome_version?: string;
  key?: string;
}

const read = (relative: string) => readFileSync(path.join(repoRoot, relative), 'utf8');
const manifest = JSON.parse(read('public/manifest.json')) as Manifest;

function files(directory: string, pattern: RegExp): string[] {
  return readdirSync(path.join(repoRoot, directory), { recursive: true, encoding: 'utf8' })
    .filter(name => pattern.test(name))
    .map(name => path.join(directory, name).split(path.sep).join('/'))
    .sort();
}

const sources = files('src', /\.tsx?$/).filter(file => !file.endsWith('.d.ts')).map(file => ({
  file,
  root: ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS),
}));

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  node.forEachChild(child => walk(child, visit));
}

function where(file: string, node: ts.Node): string {
  return `${file}:${node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
}

/** Name of the nearest named function or `const name = () => ...` around a node. */
function enclosingFunction(node: ts.Node): string | undefined {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isFunctionDeclaration(current) && current.name) return current.name.text;
    if ((ts.isArrowFunction(current) || ts.isFunctionExpression(current))
      && ts.isVariableDeclaration(current.parent) && ts.isIdentifier(current.parent.name)) return current.parent.name.text;
  }
  return undefined;
}

function hostsOf(patterns: readonly string[]): string[] {
  return patterns.map(pattern => new URL(pattern.replace(/\*$/, '')).hostname);
}

// Ways for page or extension code to reach a server or load code other than
// fetch. None of them may appear anywhere in src/.
const FORBIDDEN_GLOBALS = new Set([
  'XMLHttpRequest', 'WebSocket', 'EventSource', 'RTCPeerConnection', 'WebTransport',
  'importScripts', 'sendBeacon', 'eval', 'Worker', 'SharedWorker', 'Image',
]);
const RESOURCE_ELEMENTS = new Set(['script', 'iframe', 'frame', 'img', 'image', 'link', 'object', 'embed', 'audio', 'video', 'source']);

test('the only network request in the source is the HackMD publish call', () => {
  const fetches: string[] = [];
  const forbidden: string[] = [];
  for (const { file, root } of sources) {
    walk(root, node => {
      if (ts.isIdentifier(node) && node.text === 'fetch') {
        const call = node.parent;
        const url = ts.isCallExpression(call) && call.expression === node ? call.arguments[0] : undefined;
        fetches.push(`${enclosingFunction(node)} ${url && ts.isStringLiteral(url) ? url.text : '<not a literal call>'} ${file}`);
      }
      if (ts.isIdentifier(node) && FORBIDDEN_GLOBALS.has(node.text)) forbidden.push(`${node.text} at ${where(file, node)}`);
      if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Function') {
        forbidden.push(`new Function at ${where(file, node)}`);
      }
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        forbidden.push(`dynamic import at ${where(file, node)}`);
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
        && node.expression.name.text === 'createElement' && node.arguments[0] && ts.isStringLiteral(node.arguments[0])
        && RESOURCE_ELEMENTS.has(node.arguments[0].text.toLowerCase())) {
        forbidden.push(`createElement('${node.arguments[0].text}') at ${where(file, node)}`);
      }
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))
        && RESOURCE_ELEMENTS.has(node.tagName.getText())) {
        forbidden.push(`<${node.tagName.getText()}> at ${where(file, node)}`);
      }
    });
  }
  assert.deepEqual(fetches, ['handleHackMDPublish https://api.hackmd.io/v1/notes src/background/service-worker.ts']);
  assert.deepEqual(forbidden, []);
});

test('the source names no server outside the declared hosts except links the user clicks', () => {
  // Hosts the extension may contact: its declared host access plus published
  // note pages on hackmd.io (docs/provider-architecture.md). An <a href> in
  // the panel is a navigation the user starts, so it is listed separately.
  const allowed = new Set([...hostsOf(manifest.host_permissions), ...hostsOf(manifest.optional_host_permissions ?? []), 'hackmd.io']);
  const unexpected: string[] = [];
  const userLinks = new Set<string>();
  for (const { file, root } of sources) {
    walk(root, node => {
      if (!ts.isStringLiteral(node) && !ts.isNoSubstitutionTemplateLiteral(node)
        && !ts.isTemplateHead(node) && !ts.isTemplateMiddle(node) && !ts.isTemplateTail(node)) return;
      const attribute = node.parent;
      const anchorHref = ts.isJsxAttribute(attribute) && attribute.name.getText() === 'href'
        && ts.isJsxAttributes(attribute.parent) && attribute.parent.parent.tagName.getText() === 'a';
      for (const [, host] of node.text.matchAll(/\b(?:https?|wss?|ftp):\/\/([^/\s'"`*?#:]+)/g)) {
        if (anchorHref) userLinks.add(host);
        else if (!allowed.has(host)) unexpected.push(`${host} at ${where(file, node)}`);
      }
    });
  }
  assert.deepEqual(unexpected, []);
  // The Settings links (sponsor, author, HackMD token page) open only on click.
  assert.deepEqual([...userLinks].sort(), ['ai-sister.com', 'hackmd.io', 'ted-h.com']);
});

test('only the Publish button starts a HackMD upload', () => {
  // PRIVACY.md: "If, and only if, you click Publish, the current conversation is sent to HackMD".
  const uploads: string[] = [];
  const triggers: string[] = [];
  const commandLiterals: string[] = [];
  for (const { file, root } of sources) {
    walk(root, node => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'publishToHackMD') {
        uploads.push(`${file} ${enclosingFunction(node)}`);
      }
      if (ts.isIdentifier(node) && node.text === 'publishConversation' && !ts.isVariableDeclaration(node.parent)) {
        // Accept only a reference inside the onClick of the button labelled t('app.publish').
        let attribute: ts.Node | undefined = node.parent;
        while (attribute && !ts.isJsxAttribute(attribute)) attribute = attribute.parent;
        const element = attribute?.parent?.parent;
        const label = element && ts.isJsxOpeningElement(element) ? element.parent.getText() : '';
        triggers.push(attribute && ts.isJsxAttribute(attribute) && attribute.name.getText() === 'onClick'
          && element && ts.isJsxOpeningElement(element) && element.tagName.getText() === 'button'
          && label.includes("t('app.publish')") ? 'Publish button onClick' : `other use at ${where(file, node)}`);
      }
      if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && node.text === 'PUBLISH_HACKMD') {
        commandLiterals.push(`${file} ${ts.isLiteralTypeNode(node.parent) ? '<type>' : enclosingFunction(node) ?? '<message listener>'}`);
      }
    });
  }
  assert.deepEqual(uploads, ['src/sidepanel/App.tsx publishConversation']);
  assert.deepEqual(triggers, ['Publish button onClick']);
  assert.deepEqual(commandLiterals.sort(), [
    'src/background/service-worker.ts <message listener>',
    'src/shared/hackmd.ts publishToHackMD',
    'src/shared/types.ts <type>',
  ]);
});

test('stored data uses chrome.storage.local or in-memory session storage, never sync', () => {
  // PRIVACY.md: settings, conversations and the token "are stored with chrome.storage.local on your device".
  const areas = new Set<string>();
  for (const { root } of sources) {
    walk(root, node => {
      if (ts.isPropertyAccessExpression(node) && node.expression.getText() === 'chrome.storage') areas.add(node.name.text);
    });
  }
  assert.deepEqual([...areas].sort(), ['local', 'session']);
});

test('the shipped bundles keep the same network, code-loading and token boundaries', () => {
  const bundles = files('dist', /\.js$/).map(file => ({ file, code: read(file) }));
  assert.ok(bundles.some(bundle => bundle.file === 'dist/background.js'));
  const contentBundles = bundles.filter(bundle => bundle.file.startsWith('dist/content/'));
  assert.equal(contentBundles.length, 5);

  const fetchCalls = bundles.flatMap(({ file, code }) => [...code.matchAll(/\bfetch\s*\(([^,)]*)/g)].map(match => `${file} ${match[1]}`));
  assert.deepEqual(fetchCalls, ['dist/background.js "https://api.hackmd.io/v1/notes"']);
  for (const { file, code } of bundles) {
    assert.doesNotMatch(code, /\b(?:XMLHttpRequest|WebSocket|EventSource|RTCPeerConnection|WebTransport|importScripts|sendBeacon)\b/, file);
    assert.doesNotMatch(code, /\beval\s*\(|\bnew\s+Function\s*\(/, file);
  }
  // Content scripts run inside provider pages. They never touch extension
  // storage or the HackMD token; only the panel reads the token.
  for (const { file, code } of contentBundles) {
    assert.doesNotMatch(code, /\bstorage\b/, file);
    assert.doesNotMatch(code, /hackmd/i, file);
  }
  assert.deepEqual(bundles.filter(bundle => bundle.code.includes('hackmd_token')).map(bundle => bundle.file), ['dist/sidepanel.js']);
});

/** Backticked names in a Markdown fragment. */
function codeSpans(markdown: string): string[] {
  return [...markdown.matchAll(/`([^`]+)`/g)].map(match => match[1]);
}

test('the manifest declares exactly the permissions and hosts that README and PRIVACY explain', () => {
  const declared = [...manifest.permissions, ...hostsOf(manifest.host_permissions), ...hostsOf(manifest.optional_host_permissions ?? [])].sort();
  const readme = read('README.md');
  const table = readme.slice(readme.indexOf('## Permissions and privacy'));
  const rows = table.split('\n').filter(line => line.startsWith('| ') && !line.startsWith('| Access') && !line.startsWith('|---'));
  // The first column names a permission or host; the "Provider hosts" row lists its hosts in the second.
  const readmeNames = rows.flatMap(row => {
    const [, access, why] = row.split('|');
    return access.includes('`') ? codeSpans(access) : codeSpans(why);
  });
  const privacy = read('store/PRIVACY.md');
  const privacyNames = codeSpans(privacy.slice(privacy.indexOf('## Permissions, briefly'), privacy.indexOf('## Changes')));
  assert.deepEqual([...new Set(readmeNames)].sort(), declared);
  assert.deepEqual([...new Set(privacyNames)].sort(), declared);
  assert.deepEqual(manifest.optional_permissions ?? [], []);

  // The packaged manifest is the documented one. README: "The manifest has no fixed key", "Chrome 114+".
  assert.deepEqual(JSON.parse(read('dist/manifest.json')), manifest);
  assert.equal('key' in manifest, false);
  assert.equal(manifest.minimum_chrome_version, '114');
});
