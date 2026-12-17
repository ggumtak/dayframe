import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Temporal } from '@js-temporal/polyfill';

import type { Task } from '../../lib/shared.ts';
import type { NextOccurrence } from '../../lib/occurrences.ts';

import { type Commitment, keyOf } from './model.ts';
import { freeSlots, placeOnce, practiceTask, slotRange } from './schedule.ts';
import { type Book, current, update } from './state.ts';

const zone = 'Asia/Seoul';
const week = '2026-12-14';
const now = Temporal.Instant.from('2026-12-19T11:54:30+09:00');
const window = { zone, startHour: 4, dayStart: 9 * 60, dayEnd: 22 * 60 };
const next: NextOccurrence = (_r, _z, _a, after) => after.add({ hours: 24 }).toString();
const task = (id: string, date: string, minutes: number, extra = {}) => ({
  id, due_at: date + '+09:00', all_day: false, timezone: zone, duration_minutes: minutes, ...extra,
} as Task);
const item: Commitment = { kind: 'week', week, practiceId: 'p', text: 'private commitment',
  id: '87455424-9c57-4856-9d83-59aa4c89a632', createdAt: 4, updatedAt: 4 };

test('this week only, excludes current minute, recurring previews and spillovers, handles a five-minute gap', () => {
  const tasks = [task('a', '2026-12-19T12:05', 595), task('b', '2026-12-18T09:00', 60, {
    recurrence_rule: 'FREQ=DAILY', recurrence_local_time: '09:00:00',
  }), task('c', '2026-12-19T23:00', 675)];
  assert.deepEqual(freeSlots(week, 25, tasks, window, now, next).map(v => v.start), [615]);
  assert.deepEqual(freeSlots(week, 5, tasks, window, now, next).map(v => v.start), [720, 615]);
  assert.deepEqual(freeSlots(week, 25, tasks.slice(0, 2), window, now, next).map(v => v.start), [600]);
  assert.deepEqual(freeSlots(week, 5, undefined, window, now, next), []);
  const slot = freeSlots(week, 5, tasks, window, now, next)[0];
  assert.deepEqual(freeSlots(week, 5, tasks, window, now.add({ minutes: 7 }), next, slot), []);
  assert.deepEqual(freeSlots(week, 5, [...tasks, task('late', '2026-12-19T12:00', 10)], window, now, next, slot), []);
  assert.deepEqual(freeSlots(week, 5, tasks, { ...window, zone: 'UTC' }, now, next, slot), []);
});

test('logical day starts after midnight, no past/overflow placement or crossing weeks', () => {
  const full = { ...window, dayStart: 0, dayEnd: 1440 };
  const wall = Temporal.Instant.from('2026-12-20T01:45:00+09:00');
  assert.deepEqual(freeSlots(week, 25, [], full, wall, next).map(v => [v.day, v.start]), [['2026-12-20', 240]]);
  assert.deepEqual(freeSlots(week, 25, [], full, Temporal.Instant.from('2026-12-20T23:32:00+09:00'), next), []);
  assert.deepEqual(freeSlots(week, 5, [], full, Temporal.Instant.from('2026-12-21T01:00:00+09:00'), next), []);
});

test('midnight is never labelled noon, and a slot never promises 25 wall minutes across a time jump', () => {
  const full = { ...window, startHour: 0, dayStart: 0, dayEnd: 1440 };
  const late = Temporal.Instant.from('2026-12-20T23:48:09+09:00');
  const [last] = freeSlots(week, 5, [], full, late, next);
  assert.equal(last.start, 1435);
  assert.equal(slotRange(last, m => m === 1435 ? '오후 11:55' : '오후 12:00'), '오후 11:55 – 자정');
  const spring = Temporal.Instant.from('2026-03-08T01:40:10-05:00');
  const [after] = freeSlots('2026-03-02', 25, [], { ...full, zone: 'America/New_York' }, spring, next);
  assert.equal(after.start, 180);
});

test('same UUID through interruption, double tap and lost acknowledgement, no practice writing in calendar task', async () => {
  const slot = freeSlots(week, 25, [], window, now, next)[0];
  const created = new Map<string, unknown>();
  let disk = update(new Map(), undefined, item);
  let check = 0;
  const write = async (fn: (b: Book) => Book) => { disk = fn(disk); return disk; };
  const ops = {
    exists: (id: string) => created.has(id), valid: () => ++check !== 2,
    write, enqueue: (vars: ReturnType<typeof practiceTask>) => { assert.ok(!created.has(vars.id)); created.set(vars.id, vars.input); },
    flush: async () => true,
  };
  await assert.rejects(placeOnce(item, slot, ops)); // changed during disk write
  assert.equal(created.size, 0);
  const reserved = current(disk.get(keyOf(item))).items[0] as Commitment;
  assert.equal(reserved.plan?.minutes, 25);
  await assert.rejects(placeOnce(reserved, slot, { ...ops, flush: async () => false }));
  const after = current(disk.get(keyOf(item))).items[0] as Commitment;
  assert.ok(!after.plan?.queued);
  await placeOnce(after, slot, ops);
  assert.equal(created.size, 1);
  created.clear(); // interrupted before the mutation made it to disk
  await Promise.allSettled([placeOnce(after, slot, ops), placeOnce(after, slot, ops)]);
  assert.equal(created.size, 1);
  assert.deepEqual(created.get(item.id), { title: '이번 주 연습', due_at: slot.due, timezone: zone, duration_minutes: 25, all_day: false });
  assert.doesNotMatch(JSON.stringify([...created]), /private|notes/);
  const queued = current(disk.get(keyOf(item))).items[0] as Commitment;
  assert.equal(queued.plan?.queued, true);
  created.clear(); // the task left the open-task list after completion or deletion
  await placeOnce(queued, slot, ops);
  assert.equal(created.size, 0);
});
