import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { compileFunction } from 'node:vm';
import { Temporal } from '@js-temporal/polyfill';
import ts from 'typescript';

import { logicalDayStart, logicalToday } from '../../lib/dayMath.ts';
import { metThrough, periodProgress } from '../habits/goal.ts';
import { habitDayStatus, scheduledOn, showsToday } from '../habits/schedule.ts';
import { focusState } from '../widget/items.ts';
import type { WidgetFocus } from '../widget/items.ts';
import type { ReminderExtras } from './notify.ts';

const source = readFileSync(new URL('./BackgroundSync.tsx', import.meta.url), 'utf8');
const load = compileFunction(ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, ['require', 'exports']);

// Exercise the actual root effects with stable query results, dependency changes and a manual clock.
function mount(t: TestContext) {
  const now = Date.parse('2026-12-21T14:59:30Z');
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now });
  const state = {
    zone: 'UTC', week: 'monday', date: '2026-12-21', overridesReady: true,
    polls: 0, refreshes: 0, failPlan: false,
    mod: { id: 's', pausedMs: 0, pausedAt: null as number | null, extraSeconds: 0 },
    habits: [] as object[], logs: [] as object[][], sessions: [] as object[],
  };
  const widgets: { focus: WidgetFocus }[] = [], plans: ReminderExtras[] = [];
  const events = new Set<(value: string) => void>();
  const slots: { deps?: unknown[]; value?: unknown; cleanup?: () => void }[] = [];
  let cursor = 0, dirty = false;
  const next = () => slots[cursor++] ??= {};
  const same = (a?: unknown[], b?: unknown[]) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const empty: never[] = [], noop = () => {}, subscribe = () => noop;
  const mock = {
    useCallback: (fn: unknown) => fn,
    useSyncExternalStore(subscribe: (notify: () => void) => () => void, read: () => string) {
      const value = read();
      mock.useEffect(() => subscribe(() => { if (value !== read()) dirty = true; }));
      return value;
    },
    useEffect(effect: () => (() => void) | undefined, deps?: unknown[]) {
      const slot = next();
      if (same(slot.deps, deps)) return;
      slot.cleanup?.();
      slot.deps = deps;
      slot.cleanup = effect();
    },
    useMemo(make: () => unknown, deps: unknown[]) {
      const slot = next();
      if (!same(slot.deps, deps)) { slot.value = make(); slot.deps = deps; }
      return slot.value;
    },
    useRef(current: unknown) { return next().value ??= { current }; },
    useState(initial: number) {
      const slot = next();
      return [slot.value ??= initial, (set: (old: number) => number) => { dirty = true; slot.value = set(slot.value as number); }];
    },
    AppState: { currentState: 'active', addEventListener(_: string, listener: (value: string) => void) {
      events.add(listener); return { remove: () => events.delete(listener) };
    } },
    queryClient: { getQueryData: noop, getQueryCache: () => ({ subscribe }), isMutating: () => 0,
      refetchQueries: () => { state.refreshes++; } }, keys: { habitLogs: noop },
    focusManager: { isFocused: () => { state.polls++; return mock.AppState.currentState === 'active'; } },
    onlineManager: { isOnline: () => true }, showToast: noop,
    useTaskIndex: () => ({ tasks: empty, children: new Map() }), useTasks: () => ({ data: empty }),
    useProjects: () => ({}), useDoneToday: () => empty, useFinishPendingDeletes: noop, usePlanningBoundIds: () => new Set(),
    usePersonalPrefs: () => ({ dayStartHour: 0, startOfWeek: state.week }), useLogicalTodayKey: () => state.date,
    deviceTimeZone: () => state.zone, refreshDeviceTimeZone: () => state.zone, logicalToday, logicalDayStart, Temporal,
    useReminderSettings: () => ({ enabled: false }), useReminderOverrides: () => ({ habits: { h: '22:00' } }),
    useReminderOverridesReady: () => state.overridesReady, useRewriteStatus: () => 'loading', alertsAllowedSincePlan: async () => false,
    loadReminderOverrides: async () => { state.overridesReady = true; dirty = true; },
    useHabits: () => ({ data: state.habits }), useQueries: () => state.logs, useHabitMetaMap: () => ({}),
    useFocusSessions: () => ({ data: state.sessions }), useFocusSessionMod: () => state.mod,
    dayTypes: { useValue: () => ({}) }, dayKindOn: () => 'work', countByDate: () => ({}),
    shiftDate: (date: string, days: number) => Temporal.PlainDate.from(date).add({ days }).toString(),
    habitDisplayOrder: (rows: object[]) => rows, habitHistory: () => true, habitPriority: () => 1,
    metThrough, periodProgress, habitDayStatus, scheduledOn, showsToday, CALENDAR_RANGE: { back: 1, ahead: 2 },
    onExternalChange: subscribe, listenForReminders: subscribe, retryPendingQuickAdds: noop,
    saveWidget: async (_: unknown, extra: typeof widgets[number]) => { widgets.push(extra); },
    syncReminders: async (_: unknown, __: unknown, ___: unknown, extra: ReminderExtras) => {
      plans.push(extra);
      if (state.failPlan) throw new Error('Alarm service unavailable');
    },
  };
  const clock = readFileSync(new URL('../../lib/clock.ts', import.meta.url), 'utf8');
  compileFunction(ts.transpileModule(clock, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, ['require', 'exports'])(() => mock, mock);
  const component = {} as { BackgroundSync(): null };
  load(() => mock, component);
  t.after(() => { for (const slot of slots) slot.cleanup?.(); assert.equal(events.size, 0); });
  function render() {
    dirty = false;
    cursor = 0;
    component.BackgroundSync();
    t.mock.timers.tick(801);
  }
  const change = (status: string) => {
    mock.AppState.currentState = status;
    for (const listener of events) listener(status);
  };
  return { state, plans, widgets, now, render, change, resume: async () => {
    change('active');
    await Promise.resolve();
    if (dirty) render();
  } };
}

test('the three-minute refresh poll sleeps while the app is hidden and restarts once', t => {
  const { state, render, change } = mount(t);
  render();
  t.mock.timers.tick(180_000);
  change('background');
  t.mock.timers.tick(540_000);
  assert.deepEqual([state.polls, state.refreshes], [1, 1]);
  change('active');
  change('active');
  t.mock.timers.tick(180_000);
  assert.deepEqual([state.polls, state.refreshes], [2, 2]);
});

test('after a failed alarm plan, resume retries an unchanged list only until it succeeds', async t => {
  const { state, render, resume, plans } = mount(t);
  state.failPlan = true;
  render();
  await Promise.resolve();
  assert.equal(plans.length, 1);
  state.failPlan = false;
  await resume();
  await resume();
  assert.equal(plans.length, 2);
});

test('resuming retries unreadable settings before planning again', async t => {
  const { state, render, plans, resume } = mount(t);
  state.overridesReady = false;
  render();
  assert.equal(plans.length, 0);
  await resume();
  assert.equal(plans.length, 1);
});

test('returning in a different zone on the same date updates local-time reminders and widgets once', async t => {
  const { state, render, plans, widgets, resume } = mount(t);
  render();
  state.zone = 'Asia/Seoul';
  await resume();
  await resume();
  assert.deepEqual([plans.length, widgets.length], [2, 2]);
});

test('changing the first weekday redraws an otherwise unchanged calendar without replanning alarms', t => {
  const { state, render, plans, widgets } = mount(t);
  render();
  state.week = 'sunday';
  render();
  assert.deepEqual([plans.length, widgets.length], [1, 2]);
});

test('one unsupported habit zone does not crash the background component', t => {
  const { state, render, plans } = mount(t);
  const habit = { id: 'h', cadence: 'daily', timezone: 'UTC', target_count: 1, start_date: '2026-01-01' };
  state.habits = [{ ...habit, id: 'other', timezone: 'Invalid/Zone' }, habit];
  state.logs = [[], []];
  render();
  assert.deepEqual(plans[0].habits?.map(h => h.id), ['h']);
});

test('a weekly habit checked today stays quiet today even below the weekly goal', t => {
  const { state, render, plans } = mount(t);
  state.habits = [{ id: 'h', cadence: 'weekly', timezone: 'UTC', target_count: 3, start_date: '2026-01-01' }];
  state.logs = [[{ log_date: state.date, status: 'completed', count: 1 }]];
  render();
  assert.equal(plans[0].habits?.[0].doneThrough, state.date);
});

test('habit reminders and widget counts roll over at the habit midnight even on the same device day', async t => {
  const { state, render, plans, widgets, resume } = mount(t);
  state.habits = [{ id: 'h', cadence: 'daily', timezone: 'Asia/Seoul', target_count: 1, start_date: '2026-01-01' }];
  state.logs = [[{ log_date: state.date, status: 'completed', count: 1 }]];
  render();
  assert.equal(plans[0].habits?.[0].doneThrough, state.date);
  t.mock.timers.tick(60_000);
  await resume();
  assert.deepEqual([plans.length, widgets.length], [2, 2]);
  assert.equal(plans[1].habits?.[0].doneThrough, null);
});

test('a widget keeps a paused timer and moves the deadline on resume without rewinding its start', t => {
  const { state, render, widgets, now } = mount(t);
  const started_at = new Date(now - 30 * 60_000).toISOString();
  state.sessions = [{ id: 's', started_at, status: 'running', planned_seconds: 1500 }];
  state.mod.pausedAt = now - 10 * 60_000;
  render();
  const paused = focusState(widgets[0].focus, now, state.zone);
  assert.equal(paused.running?.id, 's');
  assert.equal(paused.endsAt, null);
  state.mod = { ...state.mod, pausedAt: null, pausedMs: 10 * 60_000 };
  render();
  assert.equal(widgets.length, 2);
  const focus = widgets[1].focus;
  assert.equal(focus.running?.startedAt, started_at);
  assert.equal(focusState(focus, now + 299_999, state.zone).running?.id, 's');
  assert.equal(focusState(focus, now + 300_000, state.zone).running, null);
});
