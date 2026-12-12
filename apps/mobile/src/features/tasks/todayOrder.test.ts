import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { TaskLinks } from './taskChain.ts';
import {
  arrangeToday, arrangeTodayEntries, leadSchedule, manualRank, orderAfterDrop, repositionInTodayOrder, syncHabitsInTodayOrder,
  type TodayArrangement, withSectionOrder,
} from './todayOrder.ts';

const rows = (...ids: string[]) => ids.map((id) => ({ id }));
const idsOf = (list: readonly { id: string }[]) => list.map((row) => row.id);
const auto = (over: Partial<TodayArrangement> = {}): TodayArrangement => ({
  mitIds: [], eveningIds: [], links: {}, manualIds: null, ...over,
});

test('dragging a Today section preserves the other sections and handles new tasks', () => {
  const ids = withSectionOrder(['past','current','A','B','evening'], ['B','A']);
  assert.deepEqual(ids, ['past','current','B','A','evening']);
  assert.deepEqual(['C','A','B'].map(id => ({ id })).sort(manualRank(ids)).map(t => t.id), ['B','A','C']);
});

test('automatic sorts put pinned MITs first in pin order and 저녁 last, keeping the sort in between', () => {
  const due = rows('a', 'b', 'mit2', 'eve', 'c', 'mit1');
  const list = arrangeToday(due, auto({ mitIds: ['mit1', 'mit2', 'gone'], eveningIds: ['eve'] }));
  assert.deepEqual(idsOf(list), ['mit1', 'mit2', 'a', 'b', 'c', 'eve']);
});

test('a task both pinned and marked 저녁 is shown once, with the pinned ones', () => {
  const list = arrangeToday(rows('a', 'both', 'eve'), auto({ mitIds: ['both'], eveningIds: ['both', 'eve'] }));
  assert.deepEqual(idsOf(list), ['both', 'a', 'eve']);
});

test('automatic sorts place a task right after the task it starts after', () => {
  const links: TaskLinks = { follower: { kind: 'task', id: 'lead' } };
  const list = arrangeToday(rows('follower', 'x', 'lead', 'y'), auto({ links }));
  assert.deepEqual(idsOf(list), ['x', 'lead', 'follower', 'y']);
});

test('without pins, 저녁 or links the automatic order is the sorted order', () => {
  assert.deepEqual(idsOf(arrangeToday(rows('c', 'a', 'b'), auto())), ['c', 'a', 'b']);
  assert.deepEqual(arrangeToday([], auto()), []);
});

test('after a drag the dropped order is kept exactly, wherever MIT and 저녁 tasks landed', () => {
  const arrangement = auto({ mitIds: ['mit'], eveningIds: ['eve'], links: { f: { kind: 'task', id: 'lead' } } });
  // What the owner sees with an automatic sort...
  const shown = arrangeToday(rows('lead', 'a', 'eve', 'f', 'mit'), arrangement);
  assert.deepEqual(idsOf(shown), ['mit', 'lead', 'f', 'a', 'eve']);
  // ...drags 저녁 to the top and the MIT to the bottom, and the follower above what it follows.
  const dropped = ['eve', 'f', 'lead', 'a', 'mit'];
  const saved = orderAfterDrop(['past1', ...idsOf(shown)], dropped);
  assert.deepEqual(saved, ['past1', ...dropped]);
  // The list comes back in exactly that order, however the sort had put `due`.
  const again = arrangeToday(rows('a', 'mit', 'lead', 'f', 'eve'), { ...arrangement, manualIds: saved });
  assert.deepEqual(idsOf(again), dropped);
});

test('in 직접 정렬, tasks added since the drag follow the saved ones, arranged automatically', () => {
  const list = arrangeToday(
    rows('new', 'b', 'newEve', 'a', 'newMit'),
    auto({ manualIds: ['a', 'b'], mitIds: ['newMit'], eveningIds: ['newEve'] }),
  );
  assert.deepEqual(idsOf(list), ['a', 'b', 'newMit', 'new', 'newEve']);
});

test('in 직접 정렬, a finished task simply leaves its slot', () => {
  const list = arrangeToday(rows('c', 'a'), auto({ manualIds: ['a', 'b', 'c'] }));
  assert.deepEqual(idsOf(list), ['a', 'c']);
});

test('a drop in one section (지난 일, a group) keeps the other rows where they are', () => {
  const visible = ['o1', 'o2', 't1', 't2', 't3'];
  assert.deepEqual(orderAfterDrop(visible, ['o2', 'o1']), ['o2', 'o1', 't1', 't2', 't3']);
  assert.deepEqual(orderAfterDrop(visible, ['t3', 't1', 't2']), ['o1', 'o2', 't3', 't1', 't2']);
});

test('a drop never loses or duplicates a row, even with a stale screen order', () => {
  assert.deepEqual(orderAfterDrop(['a', 'a', 'b'], ['b', 'a']), ['b', 'a']);
  assert.deepEqual(orderAfterDrop(['a'], ['b', 'a']), ['b', 'a']);
});

const habits = (...ids: string[]) => ids.map((id) => ({ id }));
const keysOf = (list: readonly { key: string }[]) => list.map((entry) => entry.key);

test('automatic sorts list the habit rows after the tasks, in their own order', () => {
  const entries = arrangeTodayEntries(rows('a', 'b'), habits('h1', 'h2'), null);
  assert.deepEqual(keysOf(entries), ['a', 'b', 'habit:h1', 'habit:h2']);
  assert.deepEqual(entries.map((entry) => entry.kind), ['task', 'task', 'habit', 'habit']);
  assert.deepEqual(arrangeTodayEntries([], [], null), []);
});

test('직접 정렬 interleaves tasks and habits exactly as dropped', () => {
  const saved = ['habit:h2', 'b', 'habit:h1', 'a'];
  assert.deepEqual(keysOf(arrangeTodayEntries(rows('a', 'b'), habits('h1', 'h2'), saved)), saved);
});

test('an order saved before habits joined the list (task ids only) still orders the tasks; habits follow', () => {
  const entries = arrangeTodayEntries(rows('a', 'b', 'c'), habits('h1'), ['c', 'a', 'b']);
  assert.deepEqual(keysOf(entries), ['c', 'a', 'b', 'habit:h1']);
  // The task-only order still sorts tasks the old way (manualRank ignores habit keys).
  assert.deepEqual(rows('a', 'b').sort(manualRank(['habit:h', 'b', 'a'])).map((row) => row.id), ['b', 'a']);
});

test('in 직접 정렬, rows the saved order does not know yet are appended, tasks first, then habits', () => {
  const entries = arrangeTodayEntries(rows('a', 'new'), habits('h1', 'hNew'), ['habit:h1', 'a']);
  assert.deepEqual(keysOf(entries), ['habit:h1', 'a', 'new', 'habit:hNew']);
});

test('a drop keeps the places of habits not shown today, and forgets tasks that are gone', () => {
  const previous = ['habit:x', 'a', 'gone', 'habit:alt', 'b', 'habit:h'];
  // Today: habit:alt is not scheduled; gone was completed. The owner drags habit:h to the top.
  const saved = orderAfterDrop(['a', 'b', 'habit:h'], ['habit:h', 'a', 'b'], previous);
  assert.deepEqual(saved, ['habit:x', 'habit:h', 'a', 'habit:alt', 'b']);
  // Tomorrow habit:alt is back between a and b.
  const entries = arrangeTodayEntries(rows('a', 'b'), habits('h', 'alt'), saved);
  assert.deepEqual(keysOf(entries), ['habit:h', 'a', 'habit:alt', 'b']);
  // Without a previous order nothing is added.
  assert.deepEqual(orderAfterDrop(['a', 'habit:h'], ['habit:h', 'a']), ['habit:h', 'a']);
});

test('a drop on another day keeps the order of today\'s tasks (one order for every day)', () => {
  // Today the owner arranged c, a, b; later, on tomorrow (x, y), drags y above x.
  let saved = orderAfterDrop(['a', 'b', 'c'], ['c', 'a', 'b'], []);
  const open = new Set(['a', 'b', 'c', 'x', 'y']);
  saved = orderAfterDrop(['x', 'y'], ['y', 'x'], saved, (key) => open.has(key));
  assert.deepEqual(saved, ['c', 'a', 'b', 'y', 'x']);
  assert.ok(['a', 'b', 'c'].every((key) => saved.includes(key)), 'today\'s tasks are remembered');
  // Today comes back in the order it was left in.
  assert.deepEqual(keysOf(arrangeTodayEntries(rows('a', 'b', 'c'), [], saved)), ['c', 'a', 'b']);
  // A task that is gone (completed) is forgotten at the next drop.
  open.delete('a');
  saved = orderAfterDrop(['x', 'y'], ['x', 'y'], saved, (key) => open.has(key));
  assert.ok(!saved.includes('a'));
  assert.deepEqual(keysOf(arrangeTodayEntries(rows('b', 'c'), [], saved)), ['c', 'b']);
});

test('repositionInTodayOrder moves a habit and its subtree right after its new parent', () => {
  // User report: moved after anytime routine, then re-linked after afternoon routine -> must escape anytime!
  const order = ['t1', 'habit:anytime', 'habit:nap', 'habit:stretch', 't2', 'habit:anki'];
  const moved = repositionInTodayOrder(order, 'habit:nap', 'habit:anki', ['habit:stretch']);
  assert.deepEqual(moved, ['t1', 'habit:anytime', 't2', 'habit:anki', 'habit:nap', 'habit:stretch']);
  // Inserts a newly linked key directly after an existing parent even if not yet in order.
  assert.deepEqual(
    repositionInTodayOrder(['t1', 'habit:anki', 't2'], 'habit:fresh', 'habit:anki'),
    ['t1', 'habit:anki', 'habit:fresh', 't2'],
  );
});

test('repositionInTodayOrder removes stale keys when unlinked or when parent is absent', () => {
  const order = ['t1', 'habit:anytime', 'habit:nap', 'habit:stretch', 't2'];
  assert.deepEqual(repositionInTodayOrder(order, 'habit:nap', null, ['habit:stretch']), ['t1', 'habit:anytime', 't2']);
  assert.deepEqual(repositionInTodayOrder(order, 'habit:nap', 'habit:notInOrder', ['habit:stretch']), ['t1', 'habit:anytime', 't2']);
  // Never fabricates a manual order out of an empty order.
  assert.deepEqual(repositionInTodayOrder([], 'habit:nap', 'habit:anki'), []);
});

test('syncHabitsInTodayOrder updates habit slots in-place without disturbing tasks', () => {
  const order = ['t1', 'habit:b', 't2', 'habit:a', 'habit:c', 't3'];
  assert.deepEqual(
    syncHabitsInTodayOrder(order, ['a', 'c', 'b', 'notPresent']),
    ['t1', 'habit:a', 't2', 'habit:c', 'habit:b', 't3'],
  );
  assert.deepEqual(syncHabitsInTodayOrder(['t1', 't2'], ['a', 'b']), ['t1', 't2']);
});

test('automatic arrangeTodayEntries places tasks linked to a habit (and their task chain) directly after that habit', () => {
  const links: TaskLinks = {
    afterH1: { kind: 'habit', id: 'h1' },
    afterT: { kind: 'task', id: 'afterH1' },
    afterH1Second: { kind: 'habit', id: 'h1' },
    afterMissingHabit: { kind: 'habit', id: 'gone' },
  };
  const entries = arrangeTodayEntries(
    rows('free1', 'afterT', 'afterH1', 'afterH1Second', 'free2', 'afterMissingHabit'),
    habits('h1', 'h2'),
    null,
    links,
  );
  assert.deepEqual(keysOf(entries), [
    'free1', 'free2', 'afterMissingHabit',
    'habit:h1', 'afterH1', 'afterT', 'afterH1Second',
    'habit:h2',
  ]);
});

test('the schedule lead is a single checkable row and leaves the data order intact', () => {
  const source = rows('early', 'next', 'last');
  const lead = leadSchedule(source, source[1], auto());
  assert.deepEqual(idsOf(lead), ['next', 'early', 'last']);
  assert.deepEqual(idsOf(source), ['early', 'next', 'last']);
  assert.equal(lead[0], source[1]);
  assert.equal(leadSchedule(source, null, auto()), source);
  assert.equal(leadSchedule(source, { id: 'absent' }, auto()), source);
});

test('manual choices, time groups, pinned items and linked steps keep their place', () => {
  const source = rows('a', 'b', 'c');
  for (const opts of [
    auto({ manualIds: [] }), auto({ eveningIds: ['b'] }), auto({ mitIds: ['a'] }),
    auto({ links: { b: { kind: 'habit', id: 'h' } } }), auto({ links: { c: { kind: 'task', id: 'b' } } }),
  ]) assert.equal(leadSchedule(source, source[1], opts), source);
});
