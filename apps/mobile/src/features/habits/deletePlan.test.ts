import assert from 'node:assert/strict';
import { test } from 'node:test';

import { WAKE } from './chain.ts';
import { descendantIds, planHabitDelete, planUnarchiveHabit } from './deletePlan.ts';
import type { HabitPlacementInfo } from './layout.ts';

test('descendantIds collects multi-level followers depth-first and survives cycles', () => {
  const meta: Record<string, HabitPlacementInfo> = {
    root: { timeOfDay: 'morning' },
    a: { after: 'root' },
    b: { after: 'a' },
    c: { after: 'root' },
    other: { timeOfDay: 'evening' },
  };
  assert.deepEqual(descendantIds('root', meta), ['a', 'b', 'c']);
  assert.deepEqual(descendantIds('a', meta), ['b']);
  assert.deepEqual(descendantIds('other', meta), []);

  const loop: Record<string, HabitPlacementInfo> = {
    x: { after: 'y' },
    y: { after: 'x' },
    z: { after: 'y' },
  };
  assert.deepEqual(descendantIds('x', loop), ['y', 'z']);
});

test('deleting a root habit unlinks direct children and refreshes timeOfDay for full descendant subtree', () => {
  const meta: Record<string, HabitPlacementInfo> = {
    anki: { timeOfDay: 'afternoon' },
    nap: { after: 'anki', timeOfDay: 'anytime' },
    stretch: { after: 'nap', timeOfDay: 'anytime' },
    unrelated: { timeOfDay: 'evening' },
  };
  assert.deepEqual(planHabitDelete('anki', meta, ['anki', 'nap', 'stretch', 'unrelated']), {
    nap: { after: undefined, timeOfDay: 'afternoon' },
    stretch: { timeOfDay: 'afternoon' },
  });
});

test('deleting a middle habit splices direct children to its parent and propagates timeOfDay to grandchildren', () => {
  const meta: Record<string, HabitPlacementInfo> = {
    wake1: { after: WAKE, timeOfDay: 'morning' },
    mid: { after: 'wake1', timeOfDay: 'anytime' },
    child: { after: 'mid', timeOfDay: 'anytime' },
    grand: { after: 'child', timeOfDay: 'anytime' },
  };
  assert.deepEqual(planHabitDelete('mid', meta, ['wake1', 'mid', 'child', 'grand']), {
    child: { after: 'wake1', timeOfDay: 'morning' },
    grand: { timeOfDay: 'morning' },
  });
});

test('deleting a habit directly after WAKE promotes direct children to WAKE in morning', () => {
  const meta: Record<string, HabitPlacementInfo> = {
    water: { after: WAKE },
    stretch: { after: 'water', timeOfDay: 'anytime' },
    journal: { after: 'stretch', timeOfDay: 'anytime' },
  };
  assert.deepEqual(planHabitDelete('water', meta, ['water', 'stretch', 'journal']), {
    stretch: { after: WAKE, timeOfDay: 'morning' },
    journal: { timeOfDay: 'morning' },
  });
});

test('deleting a habit in a 2-cycle or 3-cycle never creates a self-loop or residual cycle', () => {
  const twoCycle: Record<string, HabitPlacementInfo> = {
    a: { after: 'b', timeOfDay: 'afternoon' },
    b: { after: 'a', timeOfDay: 'morning' },
  };
  assert.deepEqual(planHabitDelete('a', twoCycle, ['a', 'b']), {
    b: { after: undefined, timeOfDay: 'morning' },
  });

  const threeCycle: Record<string, HabitPlacementInfo> = {
    a: { after: 'b', timeOfDay: 'evening' },
    b: { after: 'c', timeOfDay: 'evening' },
    c: { after: 'a', timeOfDay: 'evening' },
  };
  assert.deepEqual(planHabitDelete('a', threeCycle, ['a', 'b', 'c']), {
    c: { after: undefined, timeOfDay: 'evening' },
    b: { timeOfDay: 'evening' },
  });
});

test('deleting a habit with no followers returns empty updates', () => {
  const meta: Record<string, HabitPlacementInfo> = {
    solo: { timeOfDay: 'evening' },
  };
  assert.deepEqual(planHabitDelete('solo', meta, ['solo']), {});
});

test('planUnarchiveHabit cleans dangling or still-archived parent links and breaks cycles', () => {
  const meta: Record<string, HabitPlacementInfo> = {
    root: { timeOfDay: 'afternoon' },
    archivedParent: { after: 'root', timeOfDay: 'afternoon' },
    restored: { after: 'archivedParent', timeOfDay: 'anytime' },
    orphan: { after: 'deleted-id', timeOfDay: 'evening' },
    wakeChild: { after: 'archivedWake', timeOfDay: 'morning' },
    archivedWake: { after: WAKE, timeOfDay: 'morning' },
  };
  // Splices past still-archived parent up to live root.
  assert.deepEqual(planUnarchiveHabit('restored', meta, new Set(['root'])), {
    after: 'root',
    timeOfDay: 'afternoon',
  });
  // Already pointing at a live parent: no repair needed.
  assert.equal(planUnarchiveHabit('restored', meta, new Set(['root', 'archivedParent'])), null);
  // Pointing at a deleted parent clears `after` while preserving timeOfDay.
  assert.deepEqual(planUnarchiveHabit('orphan', meta, new Set(['root'])), {
    after: undefined,
    timeOfDay: 'evening',
  });
  // Promotes up to WAKE when intermediate wake parent is archived.
  assert.deepEqual(planUnarchiveHabit('wakeChild', meta, new Set(['root'])), {
    after: WAKE,
    timeOfDay: 'morning',
  });
  // Breaks a self-loop cleanly.
  assert.deepEqual(planUnarchiveHabit('loop', { loop: { after: 'loop', timeOfDay: 'morning' } }, new Set(['loop'])), {
    after: undefined,
    timeOfDay: 'morning',
  });
});
