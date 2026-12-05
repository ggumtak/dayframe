import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  addDone, doneKey, isSettled, MIN_FOCUS_SECONDS, parsePending, PENDING_KEEP_MS, plannedSeconds, prunePending, reconcileCheckpoint,
} from './pending.ts';

const ids = () => {
  let n = 0;
  return () => `focus-${++n}`;
};

test('a finished routine is kept once, with its focus id fixed when first kept', () => {
  const routine = { id: 'read', startedAt: 0, endedAt: 25 * 60_000, seconds: 1500 };
  const quick = { id: 'water', startedAt: 0, endedAt: 30_000, seconds: 0 };
  const round = { id: 'study', startedAt: 0, endedAt: 25 * 60_000, seconds: 1500, round: true };
  const queue = addDone([], [routine, quick, round], ids());
  assert.deepEqual(queue.map((entry) => [entry.focusId, entry.checked, entry.focusDone]), [
    ['focus-1', false, false],
    // Shorter than a minute: only the check-in.
    ['', false, true],
    // A 뽀모도로 round: only the focus time.
    ['focus-2', true, false],
  ]);
  // Read again (the process died before the engine let go of it): nothing is added, the ids stay.
  const again = addDone(queue, [routine, round], ids());
  assert.equal(again.length, 3);
  assert.deepEqual(again.map((entry) => entry.focusId), ['focus-1', '', 'focus-2']);
  // The routine's check-in entry and a round over the same stretch are different entries.
  assert.notEqual(doneKey(routine), doneKey(round));
  assert.equal(MIN_FOCUS_SECONDS, 60);
});

test('an entry leaves the queue once every part is through, or when it is too old', () => {
  const [entry] = addDone([], [{ id: 'read', startedAt: 0, endedAt: 600_000, seconds: 600 }], ids());
  assert.equal(isSettled(entry), false);
  assert.equal(prunePending([{ ...entry, checked: true }], 700_000).length, 1);
  assert.equal(prunePending([{ ...entry, checked: true, focusStarted: true, focusDone: true }], 700_000).length, 0);
  assert.equal(prunePending([entry], 600_000 + PENDING_KEEP_MS).length, 0);
});

test('the planned length stays inside the server bounds', () => {
  assert.equal(plannedSeconds({ id: 'a', startedAt: 0, endedAt: 90_000, seconds: 0 }), 90);
  assert.equal(plannedSeconds({ id: 'a', startedAt: 0, endedAt: 90_000, seconds: 30 }), 60);
  assert.equal(plannedSeconds({ id: 'a', startedAt: 0, endedAt: 90_000, seconds: 40_000 }), 28_800);
});

test('the stored queue survives a round trip and drops what is malformed', () => {
  const queue = addDone([], [{ id: 'read', startedAt: 0, endedAt: 600_000, seconds: 600 }], ids());
  assert.deepEqual(parsePending(JSON.stringify(queue)), queue);
  assert.deepEqual(parsePending(JSON.stringify([{ id: 'read' }, null, 3])), []);
  assert.deepEqual(parsePending('not json'), []);
  assert.deepEqual(parsePending(null), []);
});

test('reconcileCheckpoint never duplicates or drops remaining entries across settled, partial, and deleted steps', () => {
  const initial = addDone([], [
    { id: 'a', startedAt: 0, endedAt: 100_000, seconds: 100 },
    { id: 'deleted', startedAt: 100_000, endedAt: 200_000, seconds: 100 },
    { id: 'b', startedAt: 200_000, endedAt: 300_000, seconds: 100 },
  ], ids());
  const now = 400_000;
  // Step 0 partially settled (checked, focus pending offline).
  const processed = [{ ...initial[0], checked: true }];
  assert.deepEqual(reconcileCheckpoint(processed, initial, 0, now).map((e) => e.id), ['a', 'deleted', 'b']);
  // Step 1 deleted (not pushed to processed): cleanly dropped while keeping step 0 and unprocessed step 2.
  assert.deepEqual(reconcileCheckpoint(processed, initial, 1, now).map((e) => e.id), ['a', 'b']);
  // Step 2 fully settled: pruned immediately, leaving only step 0.
  processed.push({ ...initial[2], checked: true, focusStarted: true, focusDone: true });
  assert.deepEqual(reconcileCheckpoint(processed, initial, 2, now).map((e) => e.id), ['a']);
});

test('synthetic break steps are never added to or read back from the pending queue', () => {
  const queue = addDone(
    [],
    [
      { id: 'jp', startedAt: 0, endedAt: 1_500_000, seconds: 1500, round: true },
      { id: '__break__:0', startedAt: 1_500_000, endedAt: 1_800_000, seconds: 300 },
      { id: 'read', startedAt: 1_800_000, endedAt: 3_300_000, seconds: 1500, round: true },
      { id: '__break__:1', startedAt: 3_300_000, endedAt: 3_600_000, seconds: 300 },
    ],
    ids(),
  );
  assert.deepEqual(queue.map((entry) => entry.id), ['jp', 'read']);

  const storedWithBreak = [
    ...queue,
    {
      id: '__break__:9',
      startedAt: 0,
      endedAt: 300_000,
      seconds: 300,
      key: '__break__:9:habit:0:300000',
      focusId: 'focus-99',
      checked: false,
      focusStarted: false,
      focusDone: false,
    },
  ];
  assert.deepEqual(parsePending(JSON.stringify(storedWithBreak)).map((entry) => entry.id), ['jp', 'read']);
});
