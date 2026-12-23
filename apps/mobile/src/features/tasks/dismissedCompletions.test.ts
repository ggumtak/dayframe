import assert from 'node:assert/strict';
import test from 'node:test';

import {
  addDismissedKeys,
  completionDismissKey,
  parseDismissedCompletions,
  removeDismissedKeys,
  repeatedOccurrence,
} from './dismissedCompletionsModel.ts';

test('completionDismissKey combines task id and completed_at stably', () => {
  assert.equal(
    completionDismissKey('t1', '2026-11-30T07:34:00.000Z'),
    't1|2026-11-30T07:34:00.000Z',
  );
});

test('parseDismissedCompletions parses JSON strings, deduplicates, ignores invalid values, and caps length', () => {
  assert.deepEqual(parseDismissedCompletions(null), []);
  assert.deepEqual(parseDismissedCompletions('not-json'), []);
  assert.deepEqual(parseDismissedCompletions(JSON.stringify(['a|1', '', 123, 'a|1', 'b|2'])), ['a|1', 'b|2']);
  const many = Array.from({ length: 600 }, (_, i) => `t${i}|ts`);
  const parsed = parseDismissedCompletions(many);
  assert.equal(parsed.length, 500);
  assert.equal(parsed[0], 't100|ts');
  assert.equal(parsed[499], 't599|ts');
});

test('addDismissedKeys and removeDismissedKeys support undo cleanly', () => {
  const afterAdd = addDismissedKeys(['a|1'], ['b|2', 'a|1', 'c|3']);
  assert.deepEqual(afterAdd, ['a|1', 'b|2', 'c|3']);
  const afterUndo = removeDismissedKeys(afterAdd, ['b|2', 'c|3']);
  assert.deepEqual(afterUndo, ['a|1']);
});

test('an occurrence checked off, undone and checked off again counts once', () => {
  const row = (id: string, occurrence_due_at: string | null) => ({ task: { id }, occurrence_due_at });
  const rows = [row('t', '2026-12-22T15:00:00+00:00'), row('t', '2026-12-22T15:00:00.000Z'), row('t', '2026-12-21T15:00:00+00:00'),
    row('u', '2026-12-22T15:00:00+00:00'), row('u', null), row('u', null)];
  const met = new Set<string>();
  assert.deepEqual(rows.map(item => repeatedOccurrence(met, item)), [false, true, false, false, false, false]);
});
