import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { before, beforeEach, test } from 'node:test';

import { defaultReminderSettings } from './plan.ts';

// The real sync, with Android's notification service and the app around it replaced.
const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const state = {};
  export default { getItem: async () => null, setItem: async () => {} };
  const quiet = async () => {}, noop = () => null;
  export { quiet as setNotificationChannelAsync, quiet as setNotificationCategoryAsync,
    quiet as readPreference, quiet as widgetHabitChanged, noop as nextOccurrence, noop as occurrenceFloor };
  export const dismissNotificationAsync = async () => state.dismiss?.();
  export const widgetTaskChanged = async id => { state.changes.push(id); };
  export const api = new Proxy({}, { get: (_, key) => state.api[key] });
  export { ApiFailure } from '${new URL('../../lib/apiErrors.ts', import.meta.url).href}';
  export const loadReminderSettings = async () => state.settings(), loadReminderOverrides = async () => ({ tasks: {} });
  export const AndroidImportance = {}, AndroidNotificationVisibility = {}, SchedulableTriggerInputTypes = {}, AppState = {}, Linking = {};
  export const getPersonalPrefs = () => ({ timeFormat: '12h', dayStartHour: 0 });
  export const getPermissionsAsync = async () => {
    if (state.permissionError) throw state.permissionError;
    return { granted: state.granted, canAskAgain: true };
  };
  export const getAllScheduledNotificationsAsync = async () => state.scheduled;
  export const cancelScheduledNotificationAsync = async id => {
    state.scheduled = state.scheduled.filter(item => item?.identifier !== id);
  };
  export const scheduleNotificationAsync = async request => { state.scheduled.push(request); };
  export const getCalendars = () => [{ timeZone: 'Asia/Seoul' }];
  export const DEFAULT_ACTION_IDENTIFIER = 'open';
  export const addNotificationResponseReceivedListener = listener => {
    state.listener = listener;
    return { remove() { state.listener = null; } };
  };
  export const getLastNotificationResponse = () => state.launch?.();
  export const clearLastNotificationResponse = () => { state.launch = undefined; };
`);
const mocked = new Set(['@react-native-async-storage/async-storage', 'expo-notifications', 'expo-localization', 'react-native',
  '@/features/settings/accountPreferences', '@/features/settings/prefsStore', '@/features/widget/render', '@/lib/api', '@/lib/shared',
  './overrides', './settings', '../../../modules/apk-installer']);
const { state } = await import(mock);
let notify: typeof import('./notify.ts');
before(async () => {
  const src = new URL('../../', import.meta.url).href;
  const hooks = registerHooks({ resolve(name, context, next) {
    if (!context.parentURL?.startsWith(src)) return next(name, context);
    if (mocked.has(name)) return { shortCircuit: true, url: mock };
    if (name.startsWith('@/')) return next(src + name.slice(2) + '.ts', context);
    return next(name.startsWith('.') && !name.endsWith('.ts') ? name + '.ts' : name, context);
  } });
  try { notify = await import('./notify.ts'); } finally { hooks.deregister(); }
});
beforeEach(() => {
  Object.assign(state, { granted: true, permissionError: null, scheduled: [], changes: [], api: {}, launch: undefined, dismiss: undefined,
    settings: () => defaultReminderSettings });
});

const sync = (minutes = 1440, timezone = 'Asia/Seoul') => notify.syncReminders([{
  id: '11111111-1111-4111-8111-111111111111', title: 'milk', due_at: new Date(Date.now() + minutes * 60_000).toISOString(), all_day: false,
  timezone, completed_at: null, recurrence_rule: null,
}] as never, { ...defaultReminderSettings, enabled: true, leadMinutes: 0 }, { projectName: () => undefined, openSubtasks: () => 0 });
const taskAlarms = () => state.scheduled.filter((alarm: { identifier: string }) => alarm.identifier.startsWith('task-'));

test('alerts left out while Android refused them are planned again once it allows them, and only then', async () => {
  state.granted = false;
  await sync();
  assert.equal(state.scheduled.length, 0);
  assert.equal(await notify.alertsAllowedSincePlan(), false);
  state.granted = true;
  assert.equal(await notify.alertsAllowedSincePlan(), true);
  await sync();
  assert.ok(state.scheduled.some((request: { content: { title: string } }) => request.content.title === 'milk'));
  assert.equal(await notify.alertsAllowedSincePlan(), false);
});

test('a failed permission lookup allows the moved alarm to recover on resume', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T03:00:00Z') });
  await sync(10);
  assert.equal(taskAlarms()[0].trigger.date, Date.now() + 600_000);
  state.permissionError = Error('busy');
  await sync(5);
  state.permissionError = null;
  assert.equal(await notify.alertsAllowedSincePlan(), true);
  await sync(5);
  assert.equal(taskAlarms().length, 1);
  assert.equal(taskAlarms()[0].trigger.date, Date.now() + 300_000);
});

test('an unsupported time zone leaves the existing alarm for the same deadline alone', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T03:00:00Z') });
  await sync(10);
  const original = taskAlarms()[0];
  assert.equal(original.trigger.date, Date.now() + 600_000);
  await sync(10, 'Invalid/Zone').catch(error => assert.ok(error instanceof RangeError));
  assert.deepEqual(taskAlarms(), [original]);
});

test('an unreadable launch response does not crash startup or strand the reminder listener', () => {
  state.launch = () => { throw new TypeError('missing request'); };
  const opened: unknown[] = [];
  const remove = notify.listenForReminders(target => opened.push(target), () => {});
  state.listener({ actionIdentifier: 'open', notification: { request: { identifier: 'briefing-2026-11-21' } } });
  assert.deepEqual(opened, [{ today: true }]);
  remove();
  assert.equal(state.listener, null);
});

test('incomplete responses and invalid epochs cannot interrupt notification handling', async () => {
  const opened: unknown[] = [];
  const remove = notify.listenForReminders(target => opened.push(target), () => {});
  for (const notification of [null, {}, { request: { identifier: 'task-11111111-1111-4111-8111-111111111111-999999999999999999' } }]) {
    const response = { actionIdentifier: 'open', notification };
    state.listener(response);
    await notify.handleReminderAction(response as never);
  }
  assert.deepEqual(opened, []);
  remove();
});

test('malformed scheduled requests do not block a good task or prevent sign-out', async () => {
  state.scheduled = [{ identifier: null }, { identifier: 'briefing-2026-11-21', content: null }];
  await sync();
  assert.ok(state.scheduled.some((request: { content?: { title: string } }) => request.content?.title === 'milk'));
  await notify.clearReminders();
});

test('a missing inventory does not throw during sign-out', async () => {
  state.scheduled = null;
  await notify.clearReminders();
});

test('an incorrect inventory reports a failed plan without throwing an iteration error', async () => {
  state.scheduled = {};
  await assert.rejects(sync(), /Could not update/);
});

const id = '11111111-1111-4111-8111-111111111111';
const date = '2026-12-22';
const due = date + 'T03:00:00.000Z';
const taskAlert = 'task-' + id + '-' + Date.parse(due);
const habitAlert = 'habit-' + id + '-' + date;
const press = (actionIdentifier: string, identifier: string) => notify.handleReminderAction({
  actionIdentifier, notification: { request: { identifier } },
});

test('Log counts a deliberate tap on a skipped day but leaves a later freeze intact', async () => {
  const writes: number[] = [];
  const alert = { date: Date.parse(due), request: { identifier: habitAlert } };
  state.api.habits = async () => [{ id, cadence: 'daily', target_count: 3 }];
  state.api.setHabitLog = async (_: string, __: string, value: { count: number }) => { writes.push(value.count); };
  for (const status of ['skipped', 'frozen']) {
    state.api.habitLogs = async () => [{ habit_id: id, log_date: date, status, count: 0, created_at: '2026-12-22T03:01:00Z' }];
    await notify.handleReminderAction({ actionIdentifier: 'log', notification: alert });
    assert.deepEqual(writes, [1]);
  }
  assert.deepEqual(state.scheduled, []);
});

for (const action of ['complete', 'postpone']) {
  test(action + ' stops if the account signs out while the task is being read', async () => {
    let sent = 0;
    state.api.task = async () => {
      await notify.clearReminders();
      return { id, due_at: due, timezone: 'UTC' };
    };
    state.api.completeTask = state.api.updateTask = async () => {
      sent++;
      return action === 'complete' ? { task: { id, completed_at: due } } : { id, completed_at: due };
    };
    await press(action, taskAlert);
    assert.deepEqual([sent, state.scheduled], [0, []]);
  });

  test(action + ' cannot repopulate the widget after sign-out during the write', async () => {
    const task = { id, due_at: due, timezone: 'UTC', completed_at: null, recurrence_rule: null };
    state.api.task = async () => task;
    state.api.completeTask = state.api.updateTask = async () => {
      await notify.clearReminders();
      return action === 'complete' ? { task: { ...task, completed_at: due } } : { ...task, completed_at: due };
    };
    await press(action, taskAlert);
    assert.deepEqual(state.changes, []);
  });
}

test('a late habit history response cannot write a check-in for the next account', async () => {
  let sent = 0;
  state.api.habits = async () => [{ id, cadence: 'daily', target_count: 1 }];
  state.api.habitLogs = async () => { await notify.clearReminders(); return []; };
  state.api.setHabitLog = async () => { sent++; };
  await press('log', habitAlert);
  assert.equal(sent, 0);
});

test('a habit write rejected after sign-out cannot notify the next account', async () => {
  state.api.habits = async () => [{ id, cadence: 'daily', target_count: 1 }];
  state.api.habitLogs = async () => [];
  state.api.setHabitLog = async () => { await notify.clearReminders(); throw Error('offline'); };
  await press('log', habitAlert);
  assert.deepEqual(state.scheduled, []);
});

for (const [action, identifier] of [['snooze', taskAlert], ['snooze-habit', habitAlert]]) {
  test(action + ' cannot rearm a dismissed notification across sign-out', async () => {
    state.dismiss = () => notify.clearReminders();
    await press(action, identifier);
    assert.deepEqual(state.scheduled, []);
  });
}

test('signing out during a timing read prevents a new alarm for the old account', async () => {
  state.settings = async () => {
    await notify.clearReminders();
    return { ...defaultReminderSettings, enabled: true, leadMinutes: 0 };
  };
  await notify.scheduleSingleTaskAlert({
    id, title: 'milk', due_at: new Date(Date.now() + 3_600_000).toISOString(), timezone: 'Asia/Seoul', all_day: false,
  } as never);
  assert.deepEqual(state.scheduled, []);
});
