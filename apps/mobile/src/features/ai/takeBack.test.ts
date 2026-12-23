import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type DayTypeState, EMPTY_DAY_TYPE_STATE } from '../../../../../packages/shared/dayTypes.ts';
import { takeBackFields, takeBackIn, takeBackOrder, takeBackWeek } from './takeBack.ts';

interface Look { color: string; icon: string; pinned?: boolean }

test("a list's look: only the changed fields go back, and only where they still stand", () => {
  const before: Look = { color: 'red', icon: 'hash' }, after: Look = { color: 'blue', icon: 'hash', pinned: true };
  assert.deepEqual(takeBackFields(after, before, after), { value: before, whole: true });
  assert.deepEqual(takeBackFields({ ...after, icon: 'star' }, before, after), { value: { color: 'red', icon: 'star' }, whole: true });
  assert.deepEqual(takeBackFields({ ...after, color: 'green' }, before, after), { value: { color: 'green', icon: 'hash' }, whole: false });
});

test("a list's look: an entry the chat made goes, unless it was changed or deleted since", () => {
  const after: Look = { color: 'blue', icon: 'hash' };
  assert.deepEqual(takeBackFields(after, undefined, after), { value: undefined, whole: true });
  assert.deepEqual(takeBackFields({ ...after, pinned: true }, undefined, after), { value: { ...after, pinned: true }, whole: false });
  assert.deepEqual(takeBackFields<Look>(undefined, { color: 'red', icon: 'hash' }, after), { value: undefined, whole: false });
});

test('the usual week: days and dates changed since stay', () => {
  const state = (more: Partial<DayTypeState>): DayTypeState => ({ ...EMPTY_DAY_TYPE_STATE, ...more });
  // 2026-03-02 is a Monday. Its own 쉬는 날 became redundant when every Monday did.
  const before = state({ week: { 3: 'rest' }, kinds: { '2026-03-02': 'rest' } }), after = state({ week: { 1: 'rest', 2: 'rest', 3: 'rest' } });
  assert.deepEqual(takeBackWeek(after, before, after), { value: before, whole: true });
  const later = { ...after, week: { 1: 'rest', 2: 'x', 3: 'rest', 5: 'rest' }, kinds: { '2026-03-06': 'work' }, custom: [{ id: 'x', label: '비번' }] } as unknown as DayTypeState;
  const taken = takeBackWeek(later, before, after);
  assert.deepEqual([taken.value.week, taken.value.kinds, taken.whole],
    [{ 2: 'x', 3: 'rest', 5: 'rest' }, { '2026-03-06': 'work', '2026-03-02': 'rest' }, false]);
  assert.equal(taken.value.custom, later.custom);
  const monday = { ...after, kinds: { '2026-03-02': 'work' } } as DayTypeState;
  assert.deepEqual(takeBackWeek(monday, before, after).value.kinds, { '2026-03-02': 'work' });
});

test('the usual week: a kind deleted since does not come back', () => {
  const before = { ...EMPTY_DAY_TYPE_STATE, week: { 1: 'gone' }, custom: [{ id: 'gone', label: '비번' }] } as unknown as DayTypeState;
  const after = { ...before, week: { 1: 'rest' } } as DayTypeState, now = { ...after, custom: [] };
  assert.deepEqual(takeBackWeek(now, before, after), { value: now, whole: false });
});

test('an order goes back, around what was added or removed since', () => {
  const before = ['a', 'b', 'c'], after = ['c', 'a', 'b'];
  assert.deepEqual(takeBackOrder(after, before, after), { value: before, whole: true });
  assert.deepEqual(takeBackOrder(['c', 'new', 'a', 'b'], before, after), { value: ['a', 'new', 'b', 'c'], whole: true });
  assert.deepEqual(takeBackOrder(['c', 'b'], before, after), { value: ['b', 'c'], whole: true });
  assert.deepEqual(takeBackOrder(after, [], after), { value: [], whole: true }, 'there was no own order');
});

test('an order moved by hand since stays', () => {
  const now = ['b', 'c', 'a'];
  assert.deepEqual(takeBackOrder(now, ['a', 'b', 'c'], ['c', 'a', 'b']), { value: now, whole: false });
  let stored = now;
  assert.equal(takeBackIn({ get: () => stored, set: (value) => { stored = value; } }, (order) => takeBackOrder(order, ['a', 'b', 'c'], ['c', 'a', 'b'])), false);
  assert.equal(stored, now);
});
