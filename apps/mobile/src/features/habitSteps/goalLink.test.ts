import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import type { Habit } from '../../lib/shared.ts';
import { changeSettings, settings } from '../meditation/state.ts';
import { viewSteps, editStep } from './state.ts';

const old = crypto.randomUUID(), date = '2026-12-20';
const habit = { id: old, user_id: 'owner', name: 'A', timezone: 'Asia/Seoul', start_date: date,
  target_count: 1, cadence: 'daily', archived_at: null } as Habit;

test('goal replacement has no startup cleanup, rollback, stale snapshot or recovery scan', () => {
  for (const path of ['../sync/useRecordSync.ts', '../sync/storage.ts', '../habits/habitGoalChange.ts']) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /resumeGoalChanges|migrationPrefix|habit-step-migration|readMigration/);
    if (path.includes('habitGoalChange')) assert.doesNotMatch(source, /recordDisk|drainAccount/);
  }
});

test('live goal flow links once after replay, tolerates uncertain disk replies and never schedules more work', async () => {
  const source = `
    export const trace = [], store = { book: new Map() };
    const run = (stage) => { trace.push(stage); if (store.fail === stage) throw Error(stage); };
    export const api = {
      habitLogs: async () => { run('read'); return store.reads?.shift() ?? [{ log_date: '2026-12-20', status: 'completed', count: 1 }]; },
      createHabit: async h => { run('create'); store.created = h; return h; },
      setHabitLog: async () => { run('replay'); return {}; },
      deleteHabit: async () => { if (store.offline) throw Error('offline'); run('rollback'); },
    };
    export const logLine = log => log.log_date + ' ' + log.status + ' ' + log.count;
    export const replaceHabit = async vars => { if (store.offline) throw Error('offline'); store.replaced = vars; run('delete'); };
    export const accessSteps = async (owner, edit) => {
      if (owner !== 'owner') throw Error('owner');
      run('link'); store.book = edit(store.book); run('reply');
    };
    export const accessMeditation = async (owner, edit) => { store.meditation = edit(store.meditation ?? new Map()); };
    export const queryClient = new Proxy({}, { get: (_, name) => () => name === 'isMutating' ? store.waiting ?? 0
        : name === 'getMutationCache' ? { build: () => ({ execute: async id => { store.queued = id; } }) } : undefined }),
      keys = queryClient, writes = {}, sendPendingWrites = async () => { run('send'); store.waiting = store.stuck; },
      habitOrder = { reload: () => {}, get: () => [], set: () => {} }, todayOrder = habitOrder,
      pomodoroRotations = habitOrder, taskLinks = habitOrder, loadReminderOverrides = () => ({habits:{}}),
      getHabitMetaMap = () => ({}), remapHabitMetaForMigration = getHabitMetaMap,
      getPersonalPrefs = getHabitMetaMap, logicalToday = () => '2026-12-20',
      uuid = () => crypto.randomUUID(), habitKey = x => x, replaceIdInList = x => x,
      clampTargetForCadence = (_, n) => n, deleteHabitMeta = () => {},
      setHabitMeta = null, markHistory = null, setHabitReminder = null,
      remapRotationsForMigration = null, remapTaskLinksForMigration = null;
  `;
  const url = 'data:text/javascript,' + encodeURIComponent(source);
  const hooks = registerHooks({ resolve(s, ctx, next) {
    if (!ctx.parentURL?.endsWith('/habitGoalChange.ts')) return next(s, ctx);
    const real = /(habitSteps|meditation)\/state$/.exec(s);
    return { shortCircuit: true, url: real ? new URL('../' + real[0] + '.ts', import.meta.url).href : url };
  } });
  try {
    const { changeHabitGoal } = await import('../habits/habitGoalChange.ts');
    const { trace, store } = await import(url);
    const run = () => changeHabitGoal(habit, { cadence: 'daily', target_count: 2 });
    store.fail = 'read';
    await assert.rejects(run());
    assert.deepEqual(trace.splice(0), ['read']);
    store.fail = 'replay';
    await assert.rejects(run());
    assert.deepEqual(trace.splice(0), ['read', 'create', 'replay', 'rollback']);
    for (const fail of ['link', 'reply', 'none']) {
      store.fail = fail;
      store.book = editStep(new Map(), old, date, { kind: 'add', title: 'X', name: 'A', step: crypto.randomUUID() }, crypto.randomUUID()).next;
      const result = await run();
      assert.deepEqual(trace.splice(0), ['read', 'create', 'replay', 'read', 'link', ...(fail === 'link' ? [] : ['reply']), 'delete']);
      assert.equal(viewSteps(store.book, old, date).length, 1);
      assert.equal(viewSteps(store.book, result.id, date).length, fail === 'link' ? 0 : 1);
    }
    // A finished meditation goes on checking in the habit under its new id; another habit's is left alone.
    for (const id of [old, crypto.randomUUID()]) {
      store.meditation = changeSettings(new Map(), { completionTarget: { kind: 'habit', id } });
      const result = await run();
      assert.deepEqual(settings(store.meditation).completionTarget, { kind: 'habit', id: id === old ? result.id : id });
      trace.length = 0;
    }
    // No connection when the copy has to go, or a create whose reply was lost: the deletion waits in the write queue.
    store.offline = true;
    for (const fail of ['create', 'replay']) {
      Object.assign(store, { fail, queued: undefined, created: undefined });
      await assert.rejects(run());
      assert.match(store.queued, /^[\da-f-]{36}$/);
      assert.notEqual(store.queued, old);
    }
    store.fail = 'none';
    await run();
    assert.deepEqual(store.queued, { from: old, to: store.created.id, copied: [date + ' completed 1'] });
    store.offline = false;
    trace.length = 0;
    // Checks still on their way are sent first; while they can't be, nothing is copied.
    Object.assign(store, { fail: 'none', waiting: 1, stuck: 1 });
    await assert.rejects(run());
    assert.deepEqual(trace.splice(0), ['send']);
    // A check made while the history was being copied stays with the old habit, which is kept.
    const first = [{ log_date: date, status: 'completed', count: 1 }];
    Object.assign(store, { waiting: 1, stuck: 0, reads: [first, [...first, { log_date: '2026-12-21', status: 'completed', count: 1 }]] });
    await assert.rejects(run());
    assert.deepEqual(trace.splice(0), ['send', 'read', 'create', 'replay', 'read', 'rollback']);
  } finally { hooks.deregister(); }
});
