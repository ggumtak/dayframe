import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import type { Habit } from '../../lib/shared.ts';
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
      habitLogs: async () => { run('read'); return [{ log_date: '2026-12-20', status: 'completed' }]; },
      createHabit: async h => { run('create'); store.created = h; return h; },
      setHabitLog: async () => { run('replay'); return {}; },
      deleteHabit: async id => run(id === store.created.id ? 'rollback' : 'delete'),
    };
    export const accessSteps = async (owner, edit) => {
      if (owner !== 'owner') throw Error('owner');
      run('link'); store.book = edit(store.book); run('reply');
    };
    export const queryClient = new Proxy({}, { get: () => () => {} }), keys = queryClient,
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
    return { shortCircuit: true, url: s.endsWith('/habitSteps/state') ? new URL('./state.ts', import.meta.url).href : url };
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
      assert.deepEqual(trace.splice(0), ['read', 'create', 'replay', 'link', ...(fail === 'link' ? [] : ['reply']), 'delete']);
      assert.equal(viewSteps(store.book, old, date).length, 1);
      assert.equal(viewSteps(store.book, result.id, date).length, fail === 'link' ? 0 : 1);
    }
  } finally { hooks.deregister(); }
});
