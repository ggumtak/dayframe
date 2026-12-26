import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { before, beforeEach, test } from 'node:test';

import type { ActiveRunMeta } from './run.ts';

const habit = { id: 'read', name: '독서', cadence: 'daily', target_count: 1, timezone: 'Asia/Seoul', start_date: '2026-01-01', archived_at: null };
const disk = new Map<string, string>();
const world = {
  unavailable: '', cleanup: () => {}, finishes: 0,
  disk, habits: [habit] as object[], zone: 'Asia/Seoul', finished: '[]', history: null as object[] | Promise<object[]> | null,
  logs: [] as { date: string; count: number }[], meta: null as ActiveRunMeta | null, resets: [] as (() => void)[],
  saved: [] as [number, string][], startFocus: async () => {}, app: (_state: string) => {}, sets: { read: { pomodoro: { focus: 25, rest: 5, rounds: 3 } } },
};
Object.assign(globalThis, { routineWorld: world });
const mock = 'data:text/javascript,' + encodeURIComponent(`
  const w = globalThis.routineWorld;
  export const useRef = current => ({ current }), useEffect = run => { const off = run(); if (off) w.cleanup = off; }, useSyncExternalStore = (_, get) => get();
  export const AppState = { addEventListener: (_, fn) => { w.app = fn; return { remove() {} }; } };
  export const checkpointWrites = async () => { w.saved.push([w.logs.length, w.disk.get('dayframe-routine-pending-v1') ?? '']); };
  export const queryClient = { getQueryData: () => w.habits, invalidateQueries: async () => {} };
  export const loadHabitHistory = async () => w.history;
  export const useHabitActions = () => ({ setLog: entry => { w.logs.push(entry); } });
  export const keys = { habits: ['habits'], focus: ['focus'] };
  export const getHabitMetaMap = () => w.sets, getPersonalPrefs = () => ({ dayStartHour: 0 });
  export const recordStorage = {
    getItem: async k => {
      if (k === 'dayframe-routine-pending-v1' && w.unavailable === 'read') throw Error('busy');
      return w.disk.get(k) ?? null;
    },
    setItem: async (k, v) => {
      if (k === 'dayframe-routine-pending-v1' && w.unavailable === 'write') throw Error('busy');
      w.disk.set(k, v);
    },
    removeItem: async k => { w.disk.delete(k); },
  };
  export const onRecordChange = () => () => {};
  export const api = { startFocus: () => w.startFocus(), finishFocus: async () => { w.finishes++; }, focusSession: async () => ({}) };
  export class ApiFailure extends Error {}
  export const deviceTimeZone = () => w.zone;
  let n = 0;
  export const uuid = () => 'id-' + ++n, showToast = () => {};
  export const followAllowedApps = () => {}, refreshRun = () => {}, isRoutineRunActive = () => true;
  export const loadActiveRunMeta = async () => w.meta, saveActiveRunMeta = next => { w.meta = next; };
  export default {
    routineDrain: () => '[]', routinePending: () => w.finished,
    routineAck: count => { w.finished = JSON.stringify(JSON.parse(w.finished).slice(count)); },
  };
`);
let useRoutineReconcile: () => void;
let progress: typeof import('./pomodoroProgress.ts');

before(async () => {
  const real: Record<string, string> = { '@/lib/localStore': '../../lib/localStore.ts', '@/features/habits/goal': '../habits/goal.ts' };
  const hooks = registerHooks({ resolve(s, ctx, next) {
    if (s === '@/lib/dates') return next(new URL('../../lib/dayMath.ts', import.meta.url).href + '#dates', ctx);
    if (real[s]) return next(new URL(real[s], import.meta.url).href, ctx);
    if (s === 'react' || s === 'react-native' || s === './run' || s.startsWith('@/') || s.includes('modules/')) return { shortCircuit: true, url: mock };
    if (s.startsWith('.') && !/\.\w+$/.test(s)) return next(s + '.ts', ctx);
    return next(s, ctx);
  }, load(url, ctx, next) {
    if (!url.endsWith('#dates')) return next(url, ctx);
    const source = `export { Temporal } from '@js-temporal/polyfill'; export * from ${JSON.stringify(url.slice(0, -6))};
      export const deviceTimeZone = () => globalThis.routineWorld.zone;`;
    return { format: 'module', source, shortCircuit: true };
  } });
  try {
    progress = await import('./pomodoroProgress.ts');
    ({ useRoutineReconcile } = await import('./useRoutineReconcile.ts'));
  } finally { hooks.deregister(); }
});
beforeEach(async () => {
  world.unavailable = '';
  disk.clear();
  world.finishes = 0;
  await progress.pomodoroProgressStore.reset();
  Object.assign(world, { habits: [habit], zone: 'Asia/Seoul', finished: '[]', history: null, logs: [], saved: [], startFocus: async () => {}, meta: null });
});

const settle = () => new Promise(done => setTimeout(done, 20));
const done = (at: string, id = 'read') => {
  const endedAt = Date.parse(at);
  return { id, startedAt: endedAt - 1_500_000, endedAt, seconds: 1500 };
};
const rotation = (): ActiveRunMeta => ({
  kind: 'rotation', groupId: 'g', groupName: '번갈아', groupTotalSlots: 6, groupTotalByItem: { read: 3, write: 3 }, startedDate: '2026-12-24', consumedFocusSteps: 0,
  focusSteps: Array.from({ length: 6 }, (_, i) => {
    const id = i % 2 ? 'write' : 'read';
    return { stepId: id, habitId: id, itemKey: id, slotIndex: i, totalSetsForHabit: 3, isFinalSetForHabit: i > 3 };
  }),
});

for (const failure of ['read', 'write']) {
  test('a queue ' + failure + ' failure leaves both finished timers waiting for a retry', async () => {
    const key = 'dayframe-routine-pending-v1';
    const earlier = done(new Date(Date.now() - 3_600_000).toISOString());
    const stored = JSON.stringify([{ ...earlier, key: 'earlier', focusId: 'first', checked: true, focusStarted: false, focusDone: false }]);
    const finished = JSON.stringify([done(new Date().toISOString())]);
    disk.set(key, stored);
    world.finished = finished;
    world.unavailable = failure;
    let sent = 0;
    world.startFocus = async () => { sent++; };
    useRoutineReconcile();
    await settle();
    assert.deepEqual([disk.get(key), world.finished, sent], [stored, finished, 0]);
    world.unavailable = '';
    world.app('active');
    await settle();
    assert.deepEqual([world.finished, sent], ['[]', 2]);
  });
}

test('a malformed native entry cannot shift the acknowledgement onto a different timer', async () => {
  const finished = JSON.stringify([null, done(new Date().toISOString())]);
  world.finished = finished;
  useRoutineReconcile();
  await settle();
  assert.equal(world.finished, finished);
});

test('a completion without seconds stays in the engine until it can be read intact', async () => {
  const finished = JSON.stringify([{ ...done(new Date().toISOString()), seconds: undefined }]);
  world.finished = finished;
  useRoutineReconcile();
  await settle();
  assert.equal(world.finished, finished);
});

test('a partially unreadable saved queue is left intact', async () => {
  const key = 'dayframe-routine-pending-v1';
  disk.set(key, '[null]');
  const finished = JSON.stringify([done(new Date().toISOString())]);
  world.finished = finished;
  useRoutineReconcile();
  await settle();
  assert.deepEqual([disk.get(key), world.finished], ['[null]', finished]);
});

test('unmount during the history read stops check-ins and focus uploads', async () => {
  world.habits = [{ ...habit, target_count: 3 }];
  let resolve!: (logs: object[]) => void;
  world.history = new Promise<object[]>(done => { resolve = done; });
  world.finished = JSON.stringify([done(new Date().toISOString())]);
  let sent = 0;
  world.startFocus = async () => { sent++; };
  useRoutineReconcile();
  await settle();
  world.cleanup();
  resolve([]);
  await settle();
  assert.deepEqual([world.logs, sent], [[], 0]);
});

test('a late focus start cannot finish or clear another account’s queue', async () => {
  let resolve!: () => void;
  world.startFocus = () => new Promise<void>(done => { resolve = done; });
  world.finished = JSON.stringify([done(new Date().toISOString())]);
  useRoutineReconcile();
  await settle();
  world.cleanup();
  const key = 'dayframe-routine-pending-v1';
  disk.set(key, 'newer');
  resolve();
  await settle();
  assert.deepEqual([world.finishes, disk.get(key)], [0, 'newer']);
});

test('an unknown habit zone leaves that finish pending and lets the next one through', async () => {
  world.habits = [{ ...habit, timezone: 'Invalid/Zone' }, { ...habit, id: 'write' }];
  world.history = [];
  const now = new Date().toISOString();
  world.finished = JSON.stringify([done(now), done(now, 'write')]);
  useRoutineReconcile();
  await settle();
  assert.deepEqual([world.logs.length, world.finishes], [1, 1]);
  const queue = JSON.parse(disk.get('dayframe-routine-pending-v1') ?? '[]');
  assert.deepEqual(queue.map((item: { id: string }) => item.id), ['read']);
});

for (const status of ['skipped', 'frozen']) {
  test('a delayed routine finish respects a day already marked ' + status, async () => {
    world.habits = [{ ...habit, target_count: 3 }];
    world.history = [{ log_date: '2026-12-24', status, count: 0 }];
    world.finished = JSON.stringify([done('2026-12-24T03:00:00Z')]);
    useRoutineReconcile();
    await settle();
    assert.deepEqual(world.logs, []);
  });
}

test('a finished set waiting for the habit history is counted once, however often it is tried again', async () => {
  world.habits = [{ ...habit, target_count: 3 }];
  world.meta = rotation();
  world.finished = JSON.stringify([done('2026-12-24T03:00:00Z')]);
  useRoutineReconcile();
  await settle();
  for (let i = 0; i < 3; i++) { world.app('active'); await settle(); }
  world.history = [];
  world.app('active');
  await settle();
  const today = progress.getTodayPomodoroProgress('2026-12-24');
  assert.equal(today.habits.read?.completedSets, 1);
  assert.equal(today.groups.g?.completedSlots, 1);
  assert.deepEqual(world.logs.map(log => log.count), [1]);
});

test('a process killed while the focus time is being sent does not check the same routine in again', async () => {
  world.habits = [{ ...habit, target_count: 3 }];
  world.sets = {} as never;
  world.history = [];
  world.startFocus = () => new Promise(() => {});
  world.finished = JSON.stringify([done('2026-12-24T03:00:00Z')]);
  useRoutineReconcile();
  await settle();
  assert.deepEqual(world.logs.map(log => log.count), [1]);
  world.history = [{ log_date: '2026-12-24', status: 'completed', count: 1 }];
  useRoutineReconcile();
  await settle();
  assert.deepEqual(world.logs.map(log => log.count), [1]);
  world.sets = { read: { pomodoro: { focus: 25, rest: 5, rounds: 3 } } };
});

test('a check-in is on the disk before its entry says it is checked', async () => {
  world.sets = {} as never;
  world.history = [];
  world.finished = JSON.stringify([done('2026-12-24T03:00:00Z')]);
  useRoutineReconcile();
  await settle();
  assert.equal(world.saved.length, 1);
  const [logs, entry] = world.saved[0];
  assert.equal(logs, 1);
  assert.doesNotMatch(entry, /"checked":true/);
  world.sets = { read: { pomodoro: { focus: 25, rest: 5, rounds: 3 } } };
});

test('sets are kept under the day the timer reads, also for a habit kept in another time zone', async () => {
  world.habits = [habit, { ...habit, id: 'write' }];
  world.zone = 'America/New_York';
  world.history = [];
  world.meta = rotation();
  // 20:00 in New York is already the next day in Seoul.
  world.finished = JSON.stringify([done('2026-12-25T01:00:00Z'), done('2026-12-25T01:30:00Z', 'write')]);
  useRoutineReconcile();
  await settle();
  assert.equal(progress.getTodayPomodoroProgress('2026-12-24').groups.g?.completedSlots, 2);
});
