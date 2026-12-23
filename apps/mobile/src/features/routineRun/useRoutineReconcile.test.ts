import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import type { PendingDone } from './pending.ts';

test('a check-in is not made again when the app is closed while its focus time is still being sent', async t => {
  const now = Date.now();
  const state = {
    disk: null as string | null, logs: [] as number[],
    engine: JSON.stringify([{ id: 'h', startedAt: now - 600_000, endedAt: now - 1000, seconds: 600 }]),
  };
  (globalThis as Record<string, unknown>).__reconcileTest = state;
  const mock = 'data:text/javascript,' + encodeURIComponent(`const s = globalThis.__reconcileTest, quiet = () => {};
    export const useEffect = fn => { fn(); }, useRef = current => ({ current });
    export const AppState = { addEventListener: () => ({ remove() {} }) };
    export const queryClient = { getQueryData: () => [{ id: 'h', name: 'h', cadence: 'daily', target_count: 8, timezone: 'UTC' }], invalidateQueries: quiet };
    export const loadHabitHistory = async () => [{ log_date: 'today', status: 'completed', count: 2 + s.logs.length }];
    export const useHabitActions = () => ({ setLog: log => { s.logs.push(log.count); } });
    export const keys = {}, getHabitMetaMap = () => ({}), getPersonalPrefs = () => ({ dayStartHour: 0 });
    export const recordStorage = { getItem: async () => s.disk, setItem: async (_, value) => { s.disk = value; }, removeItem: async () => { s.disk = null; } };
    // A server that never answers.
    export const api = { startFocus: () => new Promise(quiet) };
    export const deviceTimeZone = () => 'UTC', logicalToday = () => 'today', Temporal = { Instant: { fromEpochMilliseconds: quiet } };
    export const uuid = () => 'f', showToast = quiet, dayMet = () => false;
    export { quiet as registerAccountStoreReset, quiet as habitPlannedTotalSets, quiet as recordGroupSlotDone, quiet as recordHabitSetDone,
      quiet as followAllowedApps, quiet as isRoutineRunActive, quiet as refreshRun, quiet as saveActiveRunMeta };
    export const loadActiveRunMeta = async () => null;
    export default { routineDrain: quiet, routinePending: () => s.engine, routineAck: () => { s.engine = '[]'; } };`);
  const mocked = new Set(['react', 'react-native', './pomodoroProgress', './run', '../../../modules/focus-app-guard']);
  const hooks = registerHooks({ resolve(name, context, next) {
    if (name === '@/lib/apiErrors') return next(new URL('../../lib/apiErrors.ts', import.meta.url).href, context);
    if (mocked.has(name) || name.startsWith('@/')) return { shortCircuit: true, url: mock };
    return next(name.startsWith('./') && !name.endsWith('.ts') ? name + '.ts' : name, context);
  } });
  t.after(() => {
    hooks.deregister();
    delete (globalThis as Record<string, unknown>).__reconcileTest;
  });
  const { useRoutineReconcile: start } = await import('./useRoutineReconcile.ts');
  const open = async () => { start(); await new Promise(resolve => setTimeout(resolve, 20)); };

  await open();
  assert.deepEqual(state.logs, [3]);
  await open(); // Closed and opened again.
  assert.deepEqual(state.logs, [3]);
  const [left] = JSON.parse(state.disk!) as PendingDone[];
  assert.deepEqual([left.checked, left.focusDone], [true, false]);
});
