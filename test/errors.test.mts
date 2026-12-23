// 用 Node 內建的 node:test，沒有測試框架依賴。直接跑 TypeScript 原始碼，
// 需要 Node 22.18+ 的原生型別剝離。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { sep } from 'node:path';
import { encodeError, decodeError, ERROR_MARKER } from '../src/shared/errors.ts';
import { t } from '../src/shared/i18n.ts';
import { sourceLoader } from './helpers/sourceModule.mts';

const failureCodes = sourceLoader({}).load('src/shared/failureCodes.ts');
const FAILURE_KEYS = failureCodes.FAILURE_KEYS as ReadonlySet<string>;
const failureCode = failureCodes.failureCode as (reason: string) => string;

// 錯誤訊息必須活著穿過三層：content script 的 [Error: …] 信封、
// 背景 sendSystemError 的 Error: … 信封，中途還被包成 Error 物件再丟出。
// 任何一層弄壞編碼，使用者看到的就是一串 JSON 而不是翻譯後的訊息。

test('content script 的 [Error: …] 信封可以還原鍵值與參數', () => {
  const wire = `[Error: ${encodeError('error.no_response_text', { provider: 'claude' })}]`;
  assert.deepEqual(decodeError(wire), {
    key: 'error.no_response_text',
    params: { provider: 'claude' },
  });
});

test('背景 Error: … 信封可以還原數值參數', () => {
  const wire = `Error: ${encodeError('error.timeout', { provider: 'grok', seconds: 600 })}`;
  assert.deepEqual(decodeError(wire)?.params, { provider: 'grok', seconds: 600 });
});

test('detail 內含 } 或 ] 時不會提早切斷 JSON', () => {
  const detail = 'closed } and ] inside';
  const wire = `[Error: ${encodeError('error.send_failed', { provider: 'gemini', detail })}]`;
  assert.equal(decodeError(wire)?.params?.detail, detail);
});

test('未編碼的原生例外必須原樣放過，不能被吃掉', () => {
  assert.equal(decodeError('Error: TypeError: x is not a function'), null);
  assert.equal(decodeError('HackMD 401: Unauthorized'), null);
});

test('壞掉的 payload 回 null，讓呼叫端顯示原文而不是爆掉', () => {
  assert.equal(decodeError('i18n:{not json}'), null);
  assert.equal(decodeError('i18n:no-braces-at-all'), null);
});

test('沒有參數的鍵也要能還原', () => {
  assert.equal(decodeError(`Error: ${encodeError('error.no_target')}`)?.key, 'error.no_target');
});

test('ERROR_MARKER 與對話回放的過濾條件是同一個字元', () => {
  assert.equal(ERROR_MARKER, '⚠️');
});

test('診斷用的 failureCode 只保留擴充功能自己的錯誤鍵，不帶回答內容', () => {
  assert.equal(failureCode(`[Error: ${encodeError('error.timeout', { provider: 'grok', seconds: 5 })}]`), 'error.timeout');
  assert.equal(failureCode(`Error: ${encodeError('recovery.failure.prompt_insertion')}`), 'recovery.failure.prompt_insertion');
  for (const reason of [
    '[Error: i18n:{"key":"private answer text"}]',
    '[Error: i18n:{"key":"Example"}]',
    `[Error: i18n:{"key":"error.${'x'.repeat(96)}"}]`,
    '[Error: quota]',
  ]) {
    assert.equal(failureCode(reason), 'unstructured_provider_error', reason);
  }
});

test('failureCode 只收擴充功能真的會用的錯誤鍵，形狀像錯誤鍵的回答文字也不收', () => {
  for (const reason of [
    `[Error: ${encodeError('private.client.name')}]`,
    `[Error: ${encodeError('error.private_project_name')}]`,
  ]) {
    assert.equal(failureCode(reason), 'unstructured_provider_error', reason);
  }
});

test('FAILURE_KEYS 正好是原始碼會用的錯誤鍵，而且都有英文訊息', () => {
  // The list itself and the translations, which keep messages for keys that
  // older versions stored, do not count as uses.
  const root = new URL('../src/', import.meta.url);
  const used = new Set<string>();
  for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    if (!/\.tsx?$/.test(file) || file.endsWith('i18n.ts') || file.endsWith('failureCodes.ts')) continue;
    const source = readFileSync(new URL(file, root), 'utf8');
    for (const [, key] of source.matchAll(/encodeError\(\s*'([^']+)'/g)) used.add(key);
    for (const [, key] of source.matchAll(/'(error\.[a-z0-9_]+)'/g)) used.add(key);
  }
  assert.ok(used.size > 20);
  for (const key of used) assert.ok(FAILURE_KEYS.has(key), `${key} is missing from FAILURE_KEYS`);
  for (const key of FAILURE_KEYS) assert.ok(used.has(key), `nothing in the source uses ${key}`);
  for (const key of FAILURE_KEYS) assert.notEqual(t(key, undefined, 'en'), key, `${key} has no English message`);
});

test('只有背景 worker 載入診斷錯誤鍵清單，content script 和側邊欄不會帶到', () => {
  // Every content script and the panel import errors.ts. A module-level Set
  // is not tree-shaken, so the list must stay in a module only the worker uses.
  const root = new URL('../src/', import.meta.url);
  const importers = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter(file => /\.tsx?$/.test(file) && /from '[./]+(?:shared\/)?failureCodes'/.test(readFileSync(new URL(file, root), 'utf8')))
    .map(file => file.split(sep).join('/'));
  assert.deepEqual(importers, ['background/service-worker.ts']);
  assert.doesNotMatch(readFileSync(new URL('shared/errors.ts', root), 'utf8'), /error\.[a-z_]+'/);
});

