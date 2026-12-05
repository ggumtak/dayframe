import assert from 'node:assert/strict';
import { test } from 'node:test';

import { WAKE } from './chain.ts';
import type { HabitTimeOfDay } from './habitMeta.ts';
import { habitDisplayOrder, habitGroups, habitTimeGroup, type HabitPlacementInfo, placeHabits } from './layout.ts';
import { type HabitSchedule, habitsTabView } from './schedule.ts';

type Info = HabitPlacementInfo & HabitSchedule;
const rows = (...ids: string[]) => ids.map((id) => ({ id }));
const infoFrom = (meta: Record<string, Info>) => (id: string) => meta[id];
const ids = (list: readonly { id: string }[]) => list.map((item) => item.id);
const groupsOf = (list: { id: string }[], meta: Record<string, Info>, shown: (habit: { id: string }) => boolean = () => true) =>
  habitGroups(placeHabits(list, infoFrom(meta)), shown).groups.map((group) => [group.key, ids(group.items)] as [HabitTimeOfDay, string[]]);

test('the owner\'s report: a habit set after an 오후 habit is listed in 오후 right after it, not in 언제든', () => {
  // The server lists the newest first; the follower (낮잠) was linked with the old picker, which stored 언제든.
  const meta: Record<string, Info> = {
    anki: { timeOfDay: 'afternoon' },
    anime: { timeOfDay: 'afternoon' },
    nap: { timeOfDay: 'anytime', after: 'anki' },
    laundry: {},
    evening: { timeOfDay: 'evening' },
  };
  assert.deepEqual(groupsOf(rows('laundry', 'anime', 'anki', 'evening', 'nap'), meta), [
    ['afternoon', ['anime', 'anki', 'nap']],
    ['evening', ['evening']],
    ['anytime', ['laundry']],
  ]);
});

test('several habits after one keep the owner\'s order, and chains of chains follow recursively', () => {
  const meta: Record<string, Info> = {
    a: { timeOfDay: 'morning' }, b: { after: 'a' }, c: { after: 'a' }, d: { after: 'b' }, e: { after: 'd' }, z: { timeOfDay: 'morning' },
  };
  // Owner order puts the followers anywhere; they still come after their parent, depth first.
  const placed = placeHabits(rows('e', 'c', 'z', 'd', 'b', 'a'), infoFrom(meta));
  assert.deepEqual(placed.map((entry) => [entry.habit.id, entry.group, entry.parent]), [
    ['z', 'morning', undefined],
    ['a', 'morning', undefined],
    ['c', 'morning', 'a'],
    ['b', 'morning', 'a'],
    ['d', 'morning', 'b'],
    ['e', 'morning', 'd'],
  ]);
});

test('a habit after waking up is in 아침 with the rest of its chain', () => {
  const meta: Record<string, Info> = { wake1: { after: WAKE, timeOfDay: 'anytime' }, next: { after: 'wake1' }, lunch: { timeOfDay: 'afternoon' } };
  assert.deepEqual(groupsOf(rows('lunch', 'next', 'wake1'), meta), [['morning', ['wake1', 'next']], ['afternoon', ['lunch']]]);
});

test('a follower whose habit is archived stays in that habit\'s group as a habit of its own', () => {
  const meta: Record<string, Info> = { old: { timeOfDay: 'evening' }, follower: { after: 'old', timeOfDay: 'anytime' }, x: {} };
  // `old` is archived: not listed, but still known (and its meta is kept).
  const placed = placeHabits(rows('x', 'follower'), infoFrom(meta), ['old']);
  assert.deepEqual(placed.map((entry) => [entry.habit.id, entry.group, entry.parent]), [['follower', 'evening', undefined], ['x', 'anytime', undefined]]);
  // Even without `known`, what is stored about it places the follower.
  assert.equal(habitTimeGroup('follower', infoFrom(meta), new Set()), 'evening');
});

test('a follower whose habit is deleted falls back to its own time of day, never to a made-up row', () => {
  const meta: Record<string, Info> = { follower: { after: 'gone', timeOfDay: 'afternoon' }, lone: { after: 'gone' } };
  const placed = placeHabits(rows('lone', 'follower'), infoFrom(meta));
  assert.deepEqual(placed.map((entry) => [entry.habit.id, entry.group]), [['follower', 'afternoon'], ['lone', 'anytime']]);
});

test('a follower whose habit is not listed today keeps that habit\'s group and place', () => {
  const meta: Record<string, Info> = {
    first: { timeOfDay: 'afternoon' },
    parent: { timeOfDay: 'afternoon', days: 'work' },
    child: { after: 'parent' },
    last: { timeOfDay: 'afternoon' },
  };
  const all = rows('first', 'parent', 'last', 'child');
  // A rest day: the parent is listed apart (오늘 아닌 습관), the child still in 오후 where the parent would be.
  const { main, apart } = habitsTabView(all, (habit) => meta[habit.id], '2026-12-05', 'rest', 'all');
  const placed = placeHabits(all, infoFrom(meta));
  const shownMain = new Set(ids(main));
  assert.deepEqual(groupsOf(all, meta, (habit) => shownMain.has(habit.id)), [['afternoon', ['first', 'child', 'last']]]);
  assert.deepEqual(ids(placed.filter((entry) => apart.some((habit) => habit.id === entry.habit.id)).map((entry) => entry.habit)), ['parent']);
});

test('weekday-restricted parents and followers: each is listed on its own days, in the chain\'s group', () => {
  const meta: Record<string, Info> = {
    parent: { timeOfDay: 'evening', weekdays: [1, 3, 5] },
    child: { after: 'parent', weekdays: [2, 3] },
  };
  const all = rows('child', 'parent');
  const listed = (date: string) => {
    const { main } = habitsTabView(all, (habit) => meta[habit.id], date, 'work', 'all');
    const shown = new Set(ids(main));
    return groupsOf(all, meta, (habit) => shown.has(habit.id));
  };
  assert.deepEqual(listed('2026-12-02'), [['evening', ['parent', 'child']]]); // 수: both
  assert.deepEqual(listed('2026-12-01'), [['evening', ['child']]]); // 화: the child alone, still 저녁
  assert.deepEqual(listed('2026-12-04'), [['evening', ['parent']]]); // 금: the parent alone
});

test('the 출근하는 날 / 쉬는 날 view filter and 오늘 아닌 습관 keep the chain order', () => {
  const meta: Record<string, Info> = {
    work: { timeOfDay: 'morning', days: 'work' },
    workNext: { after: 'work', days: 'work' },
    rest: { timeOfDay: 'morning', days: 'rest' },
    restNext: { after: 'rest', days: 'rest' },
    every: {},
  };
  const all = rows('restNext', 'workNext', 'every', 'rest', 'work');
  const placed = placeHabits(all, infoFrom(meta));
  const view = (filter: 'all' | 'work' | 'rest') => {
    const { main, apart } = habitsTabView(all, (habit) => meta[habit.id], '2026-12-02', 'work', filter);
    const inMain = new Set(ids(main));
    const inApart = new Set(ids(apart));
    return {
      groups: groupsOf(all, meta, (habit) => inMain.has(habit.id)),
      apart: placed.filter((entry) => inApart.has(entry.habit.id)).map((entry) => entry.habit.id),
    };
  };
  assert.deepEqual(view('all'), { groups: [['morning', ['work', 'workNext']], ['anytime', ['every']]], apart: ['rest', 'restNext'] });
  assert.deepEqual(view('work'), { groups: [['morning', ['work', 'workNext']], ['anytime', ['every']]], apart: [] });
  assert.deepEqual(view('rest'), { groups: [['morning', ['rest', 'restNext']], ['anytime', ['every']]], apart: [] });
});

test('loops and self links are tolerated: every habit listed once, in its own group', () => {
  const meta: Record<string, Info> = {
    a: { after: 'b', timeOfDay: 'morning' }, b: { after: 'a', timeOfDay: 'morning' },
    c: { after: 'd', timeOfDay: 'evening' }, d: { after: 'c', timeOfDay: 'afternoon' },
    self: { after: 'self', timeOfDay: 'evening' },
    tail: { after: 'a' },
  };
  const placed = placeHabits(rows('tail', 'b', 'a', 'c', 'd', 'self'), infoFrom(meta));
  assert.deepEqual(placed.map((entry) => entry.habit.id).sort(), ['a', 'b', 'c', 'd', 'self', 'tail']);
  assert.deepEqual(placed.map((entry) => [entry.habit.id, entry.group]), [
    ['a', 'morning'], ['tail', 'morning'], ['b', 'morning'], ['d', 'afternoon'], ['c', 'evening'], ['self', 'evening'],
  ]);
});

test('every row is one habit: the same id twice is listed once, two habits with one name stay two rows', () => {
  const twins = [{ id: 'anki-1', name: '안키 25분' }, { id: 'anki-2', name: '안키 25분' }, { id: 'anki-1', name: '안키 25분' }];
  const meta: Record<string, Info> = { 'anki-1': { timeOfDay: 'afternoon' } };
  assert.deepEqual(ids(habitDisplayOrder(twins, infoFrom(meta))), ['anki-1', 'anki-2']);
});

test('with no time set anywhere there is one untitled card; nothing moves', () => {
  const list = rows('a', 'b');
  const { groups, timed } = habitGroups(placeHabits(list, () => undefined), () => true);
  assert.equal(timed, false);
  assert.deepEqual(groups.map((group) => [group.key, ids(group.items)]), [['anytime', ['a', 'b']]]);
});

test('an unknown stored time of day reads as 언제든', () => {
  const meta = { odd: { timeOfDay: 'noon' as unknown as HabitTimeOfDay } };
  assert.equal(habitTimeGroup('odd', infoFrom(meta), new Set(['odd'])), 'anytime');
});

test('archived middle step keeps live descendant right after live grandparent and exposes parent in habitGroups', () => {
  const meta: Record<string, Info> = {
    root: { timeOfDay: 'morning' },
    archivedMid: { after: 'root', timeOfDay: 'morning' },
    tail: { after: 'archivedMid', timeOfDay: 'morning' },
    other: { timeOfDay: 'morning' },
  };
  const placed = placeHabits(rows('tail', 'other', 'root'), infoFrom(meta), ['archivedMid']);
  assert.deepEqual(placed.map((entry) => [entry.habit.id, entry.group, entry.parent]), [
    ['other', 'morning', undefined],
    ['root', 'morning', undefined],
    ['tail', 'morning', 'root'],
  ]);
  const { groups } = habitGroups(placed, () => true);
  assert.deepEqual(groups[0].entries.map((entry) => [entry.habit.id, entry.parent]), [
    ['other', undefined],
    ['root', undefined],
    ['tail', 'root'],
  ]);
});
