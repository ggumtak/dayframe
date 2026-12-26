import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  EMPTY_DAILY_FOCUS,
  forLogicalDate,
  MAX_MIT_COUNT,
  parseDailyFocus,
  pruneMitState,
  replaceMitIds,
  restoreDailyMarks,
  toggleEvening,
  toggleMit,
} from './mit.ts';

test('parseDailyFocus handles missing, invalid, and valid JSON', () => {
  for (const raw of [null, undefined, '', 'bad', '{}', '{"date":"today"}']) {
    assert.deepEqual(parseDailyFocus(raw), EMPTY_DAILY_FOCUS, String(raw));
  }
  const stored = {
    date: '2026-11-25',
    mitIds: ['a', 'b', 'a', 'c', 'd', 123],
    eveningIds: ['x', 'x', 'y', ''],
  };
  assert.deepEqual(parseDailyFocus(JSON.stringify(stored)), {
    date: '2026-11-25',
    mitIds: ['a', 'b', 'c'],
    eveningIds: ['x', 'y'],
  });
});

test('toggleMit enforces max 3 tasks and allows toggling off', () => {
  const date = '2026-11-25';
  let state = EMPTY_DAILY_FOCUS;

  for (const id of ['t1', 't2', 't3']) {
    const res = toggleMit(state, date, id);
    assert.equal(res.full, undefined);
    state = res.state;
  }
  assert.equal(state.mitIds.length, MAX_MIT_COUNT);
  assert.deepEqual(state.mitIds, ['t1', 't2', 't3']);

  // Adding a 4th returns full: true and preserves the existing 3.
  const overflow = toggleMit(state, date, 't4');
  assert.equal(overflow.full, true);
  assert.deepEqual(overflow.state.mitIds, ['t1', 't2', 't3']);

  // Removing one makes room again.
  const removed = toggleMit(state, date, 't2');
  assert.equal(removed.full, undefined);
  assert.deepEqual(removed.state.mitIds, ['t1', 't3']);
  const added = toggleMit(removed.state, date, 't4');
  assert.equal(added.full, undefined);
  assert.deepEqual(added.state.mitIds, ['t1', 't3', 't4']);
});

test('MIT and evening lists auto-reset when logical date rolls over', () => {
  let state = toggleMit(EMPTY_DAILY_FOCUS, '2026-11-25', 't1').state;
  state = toggleEvening(state, '2026-11-25', 'e1');

  assert.deepEqual(forLogicalDate(state, '2026-11-25'), {
    date: '2026-11-25',
    mitIds: ['t1'],
    eveningIds: ['e1'],
  });
  assert.deepEqual(forLogicalDate(state, '2026-11-26'), {
    date: '2026-11-26',
    mitIds: [],
    eveningIds: [],
  });

  // Toggling on a new day discards yesterday's items cleanly.
  const nextDay = toggleMit(state, '2026-11-26', 't9');
  assert.deepEqual(nextDay.state, {
    date: '2026-11-26',
    mitIds: ['t9'],
    eveningIds: [],
  });
});

test('toggleEvening adds and removes task IDs independently of MITs', () => {
  const date = '2026-11-25';
  let state = toggleMit(EMPTY_DAILY_FOCUS, date, 't1').state;
  state = toggleEvening(state, date, 't1');
  state = toggleEvening(state, date, 't2');
  assert.deepEqual(state, { date, mitIds: ['t1'], eveningIds: ['t1', 't2'] });

  state = toggleEvening(state, date, 't1');
  assert.deepEqual(state, { date, mitIds: ['t1'], eveningIds: ['t2'] });
});

test('pruneMitState drops removed or completed IDs and preserves reference when unchanged', () => {
  const date = '2026-11-25';
  let state = toggleMit(EMPTY_DAILY_FOCUS, date, 't1').state;
  state = toggleMit(state, date, 't2').state;
  state = toggleEvening(state, date, 't2');
  state = toggleEvening(state, date, 't3');

  // Unchanged returns the same reference.
  assert.equal(pruneMitState(state, date, new Set(['t1', 't2', 't3', 't4'])), state);

  // Missing IDs are pruned.
  assert.deepEqual(pruneMitState(state, date, ['t1', 't3']), {
    date,
    mitIds: ['t1'],
    eveningIds: ['t3'],
  });

  // Stale date is reset even if IDs are still valid.
  assert.deepEqual(pruneMitState(state, '2026-11-26', new Set(['t1', 't2', 't3'])), {
    date: '2026-11-26',
    mitIds: [],
    eveningIds: [],
  });
});

test('replaceMitIds applies a reviewed list once, keeps the evening list and caps at three', () => {
  const date = '2026-12-21';
  const state = { date, mitIds: ['x'], eveningIds: ['e1', 'e2'] };
  const next = replaceMitIds(state, date, ['a', 'b', 'a', 'c', 'd']);
  assert.deepEqual(next, { date, mitIds: ['a', 'b', 'c'], eveningIds: ['e1', 'e2'] });
  // Applying the same list again is a no-op with the same reference (a retry never writes twice).
  assert.equal(replaceMitIds(next, date, ['a', 'b', 'c']), next);
  // An empty selection is a real choice and clears only the priorities.
  assert.deepEqual(replaceMitIds(next, date, []), { date, mitIds: [], eveningIds: ['e1', 'e2'] });
  // Yesterday's state never leaks into the new day.
  assert.deepEqual(replaceMitIds(state, '2026-12-22', ['a']), { date: '2026-12-22', mitIds: ['a'], eveningIds: [] });
  assert.equal(replaceMitIds(state, date, ['a', 'b', 'c', 'd']).mitIds.length, MAX_MIT_COUNT);
});

test('undo keeps B ahead of C when the peer also removed A', () => {
  const date = '2026-12-24';
  const current = { date, mitIds: ['c'], eveningIds: [] };
  assert.deepEqual(restoreDailyMarks(current, date, 'mitIds', ['b'], ['a', 'b', 'c']).mitIds, ['b', 'c']);
});

test('undo of a daily mark puts back what was there, whatever happened since, and never touches another day', () => {
  const date = '2026-12-24';
  const day = (mitIds: string[], eveningIds: string[] = []) => ({ date, mitIds, eveningIds });
  // Pinned, then unpinned by hand (or on another device): undo leaves it unpinned.
  const unpinned = day(['a']);
  assert.equal(restoreDailyMarks(unpinned, date, 'mitIds', ['b'], ['a']), unpinned);
  assert.deepEqual(restoreDailyMarks(day(['a', 'b', 'c']), date, 'mitIds', ['b'], ['a']), day(['a', 'c']));
  // Taken off, then put back: undo keeps it once, and otherwise returns it to its place.
  const again = day(['b', 'a']);
  assert.deepEqual(restoreDailyMarks(again, date, 'mitIds', ['a'], ['a', 'b']).mitIds.length, 2);
  assert.deepEqual(restoreDailyMarks(day(['b', 'c'], ['e']), date, 'mitIds', ['a'], ['a', 'b']), day(['a', 'b', 'c'], ['e']));
  // Never more than three, and picks made since are not pushed out.
  assert.deepEqual(restoreDailyMarks(day(['b', 'c', 'd']), date, 'mitIds', ['a'], ['a', 'b']).mitIds.toSorted(), ['b', 'c', 'd']);
  assert.deepEqual(restoreDailyMarks(day([], ['x']), date, 'eveningIds', ['x', 'y'], ['y']), day([], ['y']));
  // After the day has changed, yesterday's undo leaves the new day's picks alone.
  const next = { date: '2026-12-25', mitIds: ['n'], eveningIds: [] };
  assert.equal(restoreDailyMarks(next, date, 'mitIds', ['a'], ['a']), next);
});
