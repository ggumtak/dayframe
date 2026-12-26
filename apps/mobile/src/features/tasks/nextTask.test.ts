import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { HabitTimeOfDay } from '../habits/meta.ts';
import { eveningLast, eveningTasks } from '../today/evening.ts';

import { startQueue } from './nextTask.ts';
import type { ChainStatus, TaskLinks } from './taskChain.ts';
import { arrangeToday, arrangeTodayEntries } from './todayOrder.ts';

const rows = (...ids: string[]) => ids.map((id) => ({ id }));
const ids = (list: readonly { id: string }[]) => list.map((row) => row.id);
const follows = (id: string) => ({ kind: 'task' as const, id });
const waits = (...list: string[]) => new Map<string, ChainStatus>(list.map((id) => [id, 'waiting']));

test('a waiting task is started after what it waits for, or not at all', () => {
  assert.deepEqual(ids(startQueue(rows('b', 'a', 'c'), { b: follows('a') }, waits('b'))), ['a', 'b', 'c']);
  // Already after it: the order on screen stays.
  assert.deepEqual(ids(startQueue(rows('a', 'c', 'b'), { b: follows('a') }, waits('b'))), ['a', 'c', 'b']);
  // An open habit is not in the list, so the task and what follows it stay out.
  assert.deepEqual(ids(startQueue(rows('a', 'b', 'c'), { a: { kind: 'habit', id: 'h' }, b: follows('a') }, waits('a', 'b'))), ['c']);
  assert.deepEqual(ids(startQueue(rows('a', 'b'), { a: { kind: 'habit', id: 'h' } }, new Map([['a', 'ready']]))), ['a', 'b']);
  // A loop never hangs and never starts.
  assert.deepEqual(ids(startQueue(rows('a', 'b', 'c'), { a: follows('b'), b: follows('a') }, waits('a', 'b'))), ['c']);
});

test('no day shows or starts a waiting task before what it waits for', () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 3000; round++) {
    const due = rows(...Array.from({ length: 7 }, (_, i) => 't' + i)).sort(() => random(3) - 1);
    const habits = rows('h0', 'h1', 'h2');
    const slots: HabitTimeOfDay[] = ['morning', 'afternoon', 'evening'];
    const groups = new Map(habits.map((habit) => [habit.id, slots[random(3)]]));
    const links: TaskLinks = {};
    for (let i = 1; i < 7; i++) {
      const pick = random(3);
      if (pick === 1) links['t' + i] = follows('t' + random(i));
      if (pick === 2) links['t' + i] = { kind: 'habit', id: 'h' + random(3) };
    }
    const evening = new Set(ids(due).filter(() => !random(4)));
    const late = eveningTasks(due, links, (task) => evening.has(task.id), (id) => groups.get(id) === 'evening');
    const order = { mitIds: [], eveningIds: late, links, manualIds: null };
    const keys = eveningLast(arrangeTodayEntries(arrangeToday(due, order), habits, null, links), new Set(late), groups).map((entry) => entry.key);
    assert.equal(new Set(keys).size, 10);
    const chain = waits(...Object.keys(links));
    const queue = ids(startQueue(due, links, chain));
    for (const [id, link] of Object.entries(links)) {
      const parent = link.kind === 'habit' ? 'habit:' + link.id : link.id;
      assert.ok(keys.indexOf(parent) < keys.indexOf(id), JSON.stringify({ keys, links, evening: [...evening] }));
      if (queue.includes(id)) assert.ok(link.kind === 'task' && queue.indexOf(link.id) < queue.indexOf(id) && queue.includes(link.id));
    }
  }
});
