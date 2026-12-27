import * as Notifications from 'expo-notifications';
import { AndroidImportance, AndroidNotificationVisibility } from 'expo-notifications';
import { Platform } from 'react-native';

import { whileBusy } from './inUse.ts';

/** The moments worth interrupting for: focus, break and workout rest deadlines. */
export type AlertKey = 'focus' | 'rest' | 'workout';
const WORKOUT_CHANNEL = 'workout-rest';

const CHANNEL = 'focus-timer';
// Android fixes a channel's sound once it exists, so the silent variant is a channel of its own.
const QUIET_CHANNEL = 'focus-timer-quiet';
const supported = Platform.OS !== 'web';
let prepared: Promise<boolean> | undefined;
let quiet = false;

/** True while the owner chose the earphone chime or no sound: the alert then shows and buzzes once, silently. */
export function setQuietAlerts(value: boolean): void {
  quiet = value;
}

async function prepare(): Promise<boolean> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: '집중 타이머', importance: AndroidImportance.HIGH, vibrationPattern: [0, 300, 200, 300],
      lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
    });
    await Notifications.setNotificationChannelAsync(QUIET_CHANNEL, {
      name: '집중 타이머 (무음)', importance: AndroidImportance.HIGH, sound: null, vibrationPattern: [0, 150],
      lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
    });
  }
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!current.canAskAgain) return false;
  return (await whileBusy(() => Notifications.requestPermissionsAsync())).granted;
}

/**
 * Asks for permission the first time a timer starts. Resolves false when alerts cannot be shown;
 * the timer itself still works, it just ends silently unless the app is open.
 */
export function prepareAlerts(): Promise<boolean> {
  if (!supported) return Promise.resolve(false);
  prepared ??= prepare()
    .catch(() => false)
    .then((granted) => {
      if (!granted) prepared = undefined;
      return granted;
    });
  return prepared;
}

// A fast stop (or a newer timer) wins even while Android is asking for notification permission.
const revision = { focus: 0, rest: 0, workout: 0 };
const pending = { focus: Promise.resolve(), rest: Promise.resolve(), workout: Promise.resolve() };

function enqueue(key: AlertKey, operation: () => Promise<void>) {
  pending[key] = pending[key].then(operation).catch(() => {});
  return pending[key];
}

const KEEP_MS = 250;
let workoutAlertSet = false;
async function workoutAlertWaits(at: number) {
  const requests = await Notifications.getAllScheduledNotificationsAsync();
  const waiting = requests.find(item => item?.identifier === 'dayframe-workout');
  return (waiting?.trigger as { value?: unknown } | null | undefined)?.value === at;
}

/** Schedules the alert for `key`, replacing one already waiting. The system delivers it even if the app is closed. */
export async function scheduleAlert(key: AlertKey, at: number, title: string, body: string): Promise<void> {
  if (!Number.isFinite(at) || !Number.isFinite(new Date(at).getTime())) return;
  const request = ++revision[key];
  // A start of the app sets the alert of a running rest again. The one already waiting for that moment stays until the
  // new one takes its place: with little left, the rest could end in between.
  let kept = false;
  if (supported && key === 'workout') {
    // Only an earlier run of the app can have left one for the same moment; a change made now must not wait for the look.
    const first = !workoutAlertSet;
    workoutAlertSet = true;
    await enqueue(key, async () => {
      kept = first && await workoutAlertWaits(at).catch(() => false);
      if (!kept) await Notifications.cancelScheduledNotificationAsync('dayframe-workout');
    });
  }
  if (!supported || at <= Date.now() || !(await prepareAlerts())) return;
  await enqueue(key, async () => {
    const silent = key !== 'workout' && quiet;
    const channelId = key === 'workout' ? WORKOUT_CHANNEL : silent ? QUIET_CHANNEL : CHANNEL;
    if (key === 'workout' && Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(WORKOUT_CHANNEL, {
        name: '운동 휴식', importance: AndroidImportance.HIGH, vibrationPattern: [0, 200, 100, 200],
      });
    }
    // Android drops an alert set again just as it goes off.
    if (request !== revision[key] || at <= Date.now() + (kept ? KEEP_MS : 0)) return;
    await Notifications.scheduleNotificationAsync({
      identifier: 'dayframe-' + key,
      content: { title, body, sound: !silent },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: at,
        ...(Platform.OS === 'android' ? { channelId } : {}),
      },
    });
  });
}

/** The focus and break alerts still waiting, also those an earlier run of the app scheduled. */
export async function waitingAlerts(): Promise<Partial<Record<AlertKey, { at: number; title: string; body: string }>>> {
  const requests = supported ? await Notifications.getAllScheduledNotificationsAsync() : [];
  const waiting: Partial<Record<AlertKey, { at: number; title: string; body: string }>> = {};
  for (const key of ['focus', 'rest'] as const) {
    const request = requests.find(item => item?.identifier === 'dayframe-' + key);
    const at = (request?.trigger as { value?: unknown } | null | undefined)?.value;
    if (request && typeof at === 'number') waiting[key] = { at, title: request.content?.title ?? '', body: request.content?.body ?? '' };
  }
  return waiting;
}

export async function cancelAlert(key: AlertKey): Promise<void> {
  if (!supported) return;
  revision[key]++;
  await enqueue(key, () => Notifications.cancelScheduledNotificationAsync('dayframe-' + key));
}
