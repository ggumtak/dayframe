import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { HabitLog } from '../lib/shared.ts';

import { availableHistory, inheritHistory, markHistory, readHabitHistory, staleHistory } from './habitHistory.ts';

const day = '2026-12-17';
const log = (n: number): HabitLog => ({
  user_id: 'a', habit_id: 'water', log_date: new Date(Date.UTC(2026, 11, 17 - n)).toISOString().slice(0,10),
  status: 'completed', count: n ? 8 : 5, created_at: '',
});

test('a full history can go past the generic cap and requires the final page', async () => {
  const data = Array.from({ length: 5001 }, (_, i) => log(i));
  const rows = await readHabitHistory('water', async (offset, limit) => ({
    items: data.slice(offset, offset + limit), nextOffset: offset + limit < data.length ? offset + limit : null,
  }));
  assert.equal(rows.length, 5001);
  await assert.rejects(readHabitHistory('water', async offset => {
    if (offset) throw new Error('offline');
    return { items: data.slice(0,100), nextOffset: 100 };
  }), /offline/);
  for (const nextOffset of [0, 99, 101, undefined]) {
    await assert.rejects(readHabitHistory('water', async () => ({
      items: data.slice(0, 100), nextOffset: nextOffset as number,
    })), /Incomplete/);
  }
  await assert.rejects(readHabitHistory('water', async () => ({ items: [log(0)], nextOffset: 1 })));
  await assert.rejects(readHabitHistory('water', async () => ({ items: [log(0), log(0)], nextOffset: null })));
  await assert.rejects(readHabitHistory('water', async () => ({
    items: [{ ...log(0), count: NaN }], nextOffset: null,
  })));
  await assert.rejects(readHabitHistory('other', async () => ({ items: [log(0)], nextOffset: null })));
});

test('only a successful full live read permits automatic writes, including release of older dates', () => {
  const state = { data: [log(0)], status: 'success', fetchStatus: 'idle', fetchFailureCount: 0, isInvalidated: false };
  const auto = (patch: Partial<typeof state> = {}) => availableHistory({ ...state, ...patch }, day, true);
  assert.equal(auto(), undefined);
  markHistory(state.data);
  assert.equal(auto(), state.data);
  for (const patch of [{ status: 'pending' }, { status: 'error' }, { fetchFailureCount: 1 },
    { fetchStatus: 'paused' }, { fetchStatus: 'fetching' }, { isInvalidated: true }]) {
    assert.equal(auto(patch), undefined);
    assert.equal(availableHistory({ ...state, ...patch }, day), state.data);
  }
  staleHistory(state.data);
  assert.equal(availableHistory(state, day), state.data);
  assert.equal(auto(), undefined);
  const edited = [{ ...log(0), count: 6 }];
  inheritHistory(state.data, edited);
  assert.equal(availableHistory({ ...state, data: edited }, day)?.[0].count, 6);
  assert.equal(auto({ data: edited }), undefined);
  markHistory(edited);
  assert.equal(auto({ data: edited }), edited);
  const empty: HabitLog[] = [];
  markHistory(empty);
  assert.equal(auto({ data: empty }), empty);
});
