import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { before, beforeEach, test } from 'node:test';

import { defaultReminderSettings } from './plan.ts';

// The real sync, with Android's notification service and the app around it replaced.
const mock = 'data:text/javascript,' + encodeURIComponent(`
  export const state = {};
  export default { getItem: async () => null, setItem: async () => {} };
  const quiet = async () => {}, noop = () => null;
  export { quiet as setNotificationChannelAsync, quiet as setNotificationCategoryAsync, quiet as cancelScheduledNotificationAsync,
    quiet as readPreference, quiet as widgetHabitChanged, quiet as widgetTaskChanged, quiet as cancelOccurrence, quiet as completeOccurrence,
    quiet as postponeOccurrenceToTomorrow, quiet as loadReminderOverrides, quiet as storedReminderOverrides, quiet as loadReminderSettings, noop as nextOccurrence, noop as occurrenceFloor };
  export const AndroidImportance = {}, AndroidNotificationVisibility = {}, SchedulableTriggerInputTypes = {}, AppState = {}, Linking = {}, api = {};
  export const getPersonalPrefs = () => ({ timeFormat: '12h', dayStartHour: 0 });
  export const getPermissionsAsync = async () => ({ granted: state.granted, canAskAgain: true });
  export const getAllScheduledNotificationsAsync = async () => state.scheduled;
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
  './complete', './overrides', './settings', '../../../modules/apk-installer']);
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
beforeEach(() => { Object.assign(state, { granted: true, scheduled: [], launch: undefined }); });

const sync = () => notify.syncReminders([{
  id: '11111111-1111-4111-8111-111111111111', title: 'milk', due_at: new Date(Date.now() + 86_400_000).toISOString(), all_day: false,
  timezone: 'Asia/Seoul', completed_at: null, recurrence_rule: null,
}] as never, { ...defaultReminderSettings, enabled: true, leadMinutes: 0 }, { projectName: () => undefined, openSubtasks: () => 0 });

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
