import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { TaskLinks } from './taskChain.ts';
import { arrangeToday, manualRank, orderAfterDrop, type TodayArrangement, withSectionOrder } from './todayOrder.ts';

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
