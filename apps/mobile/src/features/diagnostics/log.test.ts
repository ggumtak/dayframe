import assert from 'node:assert/strict';
import { test } from 'node:test';

import { appendEntry, describeError, type ErrorEntry, formatReport, makeEntry, MAX_ENTRIES, parseEntries, relativeTime, shortStack } from './log.ts';

const at = (iso: string): ErrorEntry => ({ at: iso, kind: 'error', message: 'm ' + iso });

test('the log keeps the last 50 entries, oldest dropped first', () => {
  let entries: ErrorEntry[] = [];
  for (let index = 0; index < MAX_ENTRIES + 5; index += 1) entries = appendEntry(entries, at(new Date(index * 120_000).toISOString()));
  assert.equal(entries.length, MAX_ENTRIES);
  assert.equal(entries[0].at, new Date(5 * 120_000).toISOString());
});

test('the same failure within a minute is kept once', () => {
  const first = makeEntry(new Error('boom'), 'write', new Date('2026-11-28T00:00:00Z'));
  const again = makeEntry(new Error('boom'), 'write', new Date('2026-11-28T00:00:30Z'));
  const later = makeEntry(new Error('boom'), 'write', new Date('2026-11-28T00:02:00Z'));
  const once = appendEntry([first], again);
  assert.equal(once.length, 1);
  assert.equal(appendEntry(once, later).length, 2);
});

test('errors are described with their status and code, and stacks are shortened', () => {
  const failure = Object.assign(new Error('Request failed'), { name: 'ApiFailure', status: 500, code: 'SERVER' });
  assert.equal(describeError(failure).message, 'ApiFailure: 500 SERVER Request failed');
  assert.equal(describeError('plain').message, 'plain');
  assert.equal(describeError({ a: 1 }).message, '{"a":1}');
  const stack = ['Error: boom', ...Array.from({ length: 10 }, (_, index) => '  at f' + index + ' (x.js:1:1)')].join('\n');
  assert.equal(shortStack(stack, 'boom')?.split('\n').length, 6);
  assert.ok(shortStack(stack, 'boom')?.startsWith('at f0'));
  assert.equal(shortStack(undefined), undefined);
});

test('stored text survives junk', () => {
  assert.deepEqual(parseEntries(null), []);
  assert.deepEqual(parseEntries('{'), []);
  assert.deepEqual(parseEntries('[{"at":"x","message":"y","kind":"error"},{"bad":1}]'), [{ at: 'x', message: 'y', kind: 'error' }]);
});

test('the copied report starts with versions and lists the newest entry first', () => {
  const report = formatReport([at('2026-11-27T00:00:00Z'), { ...at('2026-11-28T00:00:00Z'), screen: '/settings' }],
    ['앱 1.0.0 · 10000'], new Date('2026-11-28T01:00:00Z'));
  const lines = report.split('\n');
  assert.equal(lines[0], 'Dayframe 오류 기록');
  assert.equal(lines[1], '앱 1.0.0 · 10000');
  assert.ok(report.indexOf('2026-11-28T00:00:00Z [error] /settings') < report.indexOf('2026-11-27T00:00:00Z'));
});

test('relative times read the Korean way', () => {
  const now = Date.parse('2026-11-28T12:00:00Z');
  assert.equal(relativeTime(now - 10_000, now), '방금');
  assert.equal(relativeTime(now - 3 * 60_000, now), '3분 전');
  assert.equal(relativeTime(now - 2 * 3_600_000, now), '2시간 전');
  assert.equal(relativeTime(now - 4 * 86_400_000, now), '4일 전');
});
