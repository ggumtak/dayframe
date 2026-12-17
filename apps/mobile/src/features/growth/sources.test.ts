import assert from 'node:assert/strict';
import { test } from 'node:test';

import { QueryClient, QueryObserver, replaceEqualDeep } from '@tanstack/react-query';

import { inheritHistory, staleHistory, trackHabitHistory } from '../../data/habitHistory.ts';
import { keys } from '../../data/keys.ts';
import type { FocusSession, HabitLog } from '../../lib/shared.ts';
import { comparison, fileSessionCount, journal, resumeFrom, weekOf } from './journal.ts';
import type { Entry, Practice } from './model.ts';
import { checkedHistory, collect, listens, sessionSelector, type Sources, sourceRow } from './sources.ts';
import { type Book, exportPages, update } from './state.ts';

const day = '2026-12-17';
const ts = Date.parse(day + 'T12:00:00+09:00');
const p: Practice = { kind: 'practice', name: '기타', id: 'p', updatedAt: ts - 1, createdAt: ts - 1 };
const habit = { kind: 'habit' as const, id: 'h', since: ts - 1 };
const base = update(new Map(), undefined, { ...p, link: habit });
const log = { log_date: day, habit_id: 'h', status: 'completed', count: 1, created_at: new Date(ts).toISOString() } as HabitLog;
const session = { id: 's', task_id: null, habit_id: 'h', status: 'completed', started_at: new Date(ts).toISOString(),
  ended_at: new Date(ts + 300_000).toISOString() } as FocusSession;
function sources(sessions: FocusSession[] = [], logs?: HabitLog[], known = true): Sources {
  return { zone: 'Asia/Seoul', start: 4, now: ts + 500000, sessions,
    histories: new Map(logs ? [['h', { logs, covers: () => known }]] : []) };
}
const entries = (b: Book) => journal(b).byPractice.get('p') ?? [];

test('no linked practice: no observer, no row, no promise or write for ordinary focus and habit checks', () => {
  const data = sources([session], [log]);
  for (const b of [new Map(), update(new Map(), undefined, p),
    update(new Map(), undefined, { ...p, link: habit, state: 'paused' })]) {
    assert.equal(listens(journal(b)), false);
    assert.equal(sourceRow(journal(b), day, habit), undefined);
    assert.equal(sourceRow(journal(b), day, null, 's'), undefined);
    assert.strictEqual(collect(b, data), b);
  }
  const other = { kind: 'habit' as const, id: 'other' };
  const unlinked = sources([{ ...session, habit_id: other.id,
    get started_at(): string { throw Error('unlinked focus should not even do date arithmetic'); },
  }]);
  unlinked.histories = new Map([['other', { logs: [{ ...log, habit_id: other.id }], covers: () => true }]]);
  assert.strictEqual(collect(base, unlinked), base);
  assert.equal(sourceRow(journal(base), day, other, 's'), undefined);
  assert.equal(sourceRow(journal(base), day, other), undefined);
  assert.strictEqual(collect(base, { ...unlinked, sessions: Array(400).fill(unlinked.sessions[0]) }), base);
});

test('with another practice active, 400 unrelated timers and a habit edit never wake the growth observer', () => {
  const cache = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  cache.setQueryData<FocusSession[]>(keys.focus, []);
  const observer = new QueryObserver<FocusSession[]>(cache, {
    queryKey: keys.focus, enabled: false, select: sessionSelector(journal(base)), notifyOnChangeProps: ['data'],
  });
  let wakes = 0;
  const stop = observer.subscribe(() => { wakes++; });
  const timers = Array.from({ length: 400 }, (_, i) => ({ ...session, id: String(i), habit_id: 'other' }));
  cache.setQueryData(keys.focus, timers);
  cache.setQueryData(keys.habitLogs('other'), [log]);
  cache.setQueryData(keys.focus, [{ ...session, status: 'running' }, ...timers]);
  assert.equal(wakes, 0);
  cache.setQueryData(keys.focus, [session, ...timers]);
  assert.equal(wakes, 1);
  assert.deepEqual(observer.getCurrentResult().data, [session]);
  stop();
  cache.clear();
});

test('a timer reservation is never practice until completed, survives rollover, and idempotently records only net seconds', () => {
  const booked: Entry = { kind: 'entry', practiceId: 'p', id: 'f:s', focusId: 's', pending: true,
    day: '2026-12-16', createdAt: ts, updatedAt: ts };
  const b = update(base, undefined, booked);
  assert.equal(entries(b).length, 0);
  assert.equal(entries(collect(b, sources([{ ...session, status: 'cancelled' }]))).length, 0);
  const result = collect(b, sources([{ ...session, habit_id: null }]));
  assert.deepEqual(entries(result).map(v => [v.day, v.seconds]), [['2026-12-16', 300]]);
  assert.strictEqual(collect(result, sources([session])), result);
  const deleted = update(result, entries(result)[0], undefined);
  assert.strictEqual(collect(deleted, sources([session])), deleted);
});

test('one session for both sources, in either order, each writing preserved, two timers count twice', () => {
  const both = sources([session], [log]);
  for (const first of [sources([session]), sources([], [log])]) {
    const initial = collect(base, first);
    const item = entries(initial)[0];
    const b = collect(update(initial, item, { ...item, did: '두 마디' }), both);
    assert.equal(entries(b).length, 1);
    assert.equal(fileSessionCount(exportPages(b)), 1);
    assert.equal(entries(b)[0].seconds, 300);
    assert.equal(entries(b)[0].did || journal(b).companion.get('f:s')?.did, '두 마디');
    assert.strictEqual(collect(b, both), b);
    assert.equal(entries(collect(b, sources([{ ...session, id: 't' }]))).length, 2);
  }
});

test('linking does not backfill old logs, repeated checks are one record, undo is reversible and cannot erase a note', () => {
  assert.strictEqual(collect(base, sources([], [{ ...log, created_at: '2026-12-13' }])), base);
  const b = collect(base, sources([], [log]));
  assert.strictEqual(collect(b, sources([], [{ ...log, count: 2 }])), b);
  assert.strictEqual(collect(b, sources([], [], false)), b);
  const cleared = collect(b, sources([], []));
  assert.equal(entries(cleared).length, 0);
  assert.equal(fileSessionCount(exportPages(cleared)), 0);
  assert.equal(entries(collect(cleared, sources([], [log], false))).length, 0);
  assert.equal(entries(collect(cleared, sources([], [log]))).length, 1);
  const text = update(b, entries(b)[0], { ...entries(b)[0], did: '코드 진행' });
  assert.equal(entries(collect(text, sources([], [])))[0].did, '코드 진행');
});

test('habit undo follows the proven cache array even when the observer supplied a structurally shared copy', async () => {
  const cache = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const unsubscribe = cache.getQueryCache().subscribe(trackHabitHistory);
  const key = keys.habitLogs(habit.id);
  const old = { ...log, log_date: '2026-12-10', created_at: '2026-12-10' };
  await cache.fetchQuery({ queryKey: key, queryFn: async () => [log, old] });
  const source = () => ({ ...sources(), histories: new Map([[habit.id, checkedHistory(cache, habit.id)!]]) });
  const noted = collect(base, source());
  assert.equal(entries(noted).length, 1);
  const before = cache.getQueryData<HabitLog[]>(key)!;
  const after = cache.setQueryData(key, [old], { updatedAt: ts + 55 })!;
  inheritHistory(before, after);
  const combined = replaceEqualDeep(before, after);
  assert.notEqual(combined, after);
  assert.equal(entries(collect(noted, source())).length, 0);
  staleHistory(after);
  assert.equal(entries(collect(noted, source())).length, 1);
  unsubscribe();
});

test('a completed session preserves the last written cue, unrelated focus and the next idle day have no row', () => {
  const manual: Entry = { id: 'manual', kind: 'entry', createdAt: ts - 60, updatedAt: ts - 60,
    practiceId: 'p', day, did: '한 소절', next: '다음 소절' };
  const withCue = update(base, undefined, manual);
  const after = collect(withCue, sources([session], [log]));
  const index = journal(after);
  assert.equal(entries(after).length, 2);
  assert.equal(resumeFrom(index, entries(after)).next, manual.next);
  assert.equal(sourceRow(index, day, null, 's')?.entry?.seconds, 300);
  assert.equal(sourceRow(index, day, null, 'ordinary'), undefined);
  assert.equal(sourceRow(index, '2026-12-18', null, 's'), undefined);
});

test('a scheduled task privately links back to the commitment without changing other tasks or past weeks', () => {
  const id = '87455424-9c57-4856-9d83-59aa4c89a632';
  const b = update(update(new Map(), undefined, p), undefined, {
    kind: 'week', practiceId: p.id, text: '두 마디 녹음', week: '2026-12-14', id,
    createdAt: ts - 1, updatedAt: ts, plan: { minutes: 5, due: session.started_at, zone: 'Asia/Seoul' },
  });
  const source = { kind: 'task' as const, id };
  assert.equal(sourceRow(journal(b), day, source)?.next, '두 마디 녹음');
  assert.equal(sourceRow(journal(b), '2026-12-25', source), undefined);
  assert.equal(sourceRow(journal(b), day, { ...source, id: 'ordinary' }), undefined);
  assert.equal(entries(collect(b, sources([{ ...session, habit_id: null, task_id: id }]))).length, 1);
});

test('resuming never backfills the pause via a weekly link or the practice link', () => {
  const id = '87455424-9c57-4856-9d83-59aa4c89a632';
  const b = update(update(new Map(), undefined, { ...p, link: habit, resumedAt: ts + 1 }), undefined, {
    kind: 'week', practiceId: p.id, text: '연습', week: '2026-12-14', id, link: habit,
    createdAt: ts - 1, updatedAt: ts, plan: { minutes: 5, due: session.started_at, zone: 'Asia/Seoul' },
  });
  const task = { ...session, id: 'q', habit_id: null, task_id: id };
  assert.strictEqual(collect(b, sources([task, session], [log])), b);
  const later = { ...task, started_at: new Date(ts + 2).toISOString() };
  assert.equal(entries(collect(b, sources([later]))).length, 1);
  const direct = update(new Map(), undefined, { ...p, link: habit, resumedAt: ts + 1 });
  assert.strictEqual(collect(direct, sources([session], [log])), direct);
});

test('first and now compares matching units, including zero, with no score or direction', () => {
  const r: Entry = { ...p, kind: 'entry', practiceId: p.id, day, value: '0', unit: '초' };
  const first = { ...r, id: 'older', value: '55' };
  assert.deepEqual(comparison([r, { ...r, unit: '회' }, first]), [first, r]);
  assert.equal(comparison([r]), undefined);
  assert.equal(weekOf('2027-01-01', 'sunday'), '2026-12-27');
  assert.equal(weekOf('2027-01-01', 'monday'), '2026-12-28');
});
