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

/**
 * Each rest has an alert of its own name, the same one Android gives it for a button in the status bar (WorkoutAlert.kt).
 * So a late one never sounds for the next rest, and a new one is there before the old one goes.
 */
const WORKOUT = 'dayframe-workout';
const named = (key: AlertKey, at: number) => key === 'workout' ? WORKOUT + '-' + at : 'dayframe-' + key;
/** Set by this run of the app, should Android not say what is waiting. */
const workoutAlerts = new Set<string>();
async function clearWorkoutAlerts(keep?: string) {
  const waiting = await Notifications.getAllScheduledNotificationsAsync().then(rows => rows.map(row => row?.identifier), () => []);
  // Up to 3.10.0 all had the name alone.
  const mine = waiting.filter(id => id === WORKOUT || id?.startsWith(WORKOUT + '-'));
  for (const id of new Set([...mine, ...workoutAlerts])) {
    if (id === keep) continue;
    await Notifications.cancelScheduledNotificationAsync(id);
    workoutAlerts.delete(id);
  }
}

/** Schedules the alert for `key`, replacing one already waiting. The system delivers it even if the app is closed. */
export async function scheduleAlert(key: AlertKey, at: number, title: string, body: string): Promise<void> {
  if (!Number.isFinite(at) || !Number.isFinite(new Date(at).getTime())) return;
  const request = ++revision[key];
  if (!supported) return;
  const allowed = at > Date.now() && await prepareAlerts();
  await enqueue(key, async () => {
    if (request !== revision[key]) return;
    if (!allowed || at <= Date.now()) {
      if (key === 'workout') await clearWorkoutAlerts(named(key, at));
      return;
    }
    const silent = key !== 'workout' && quiet;
    const channelId = key === 'workout' ? WORKOUT_CHANNEL : silent ? QUIET_CHANNEL : CHANNEL;
    if (key === 'workout' && Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(WORKOUT_CHANNEL, {
        name: '운동 휴식', importance: AndroidImportance.HIGH, vibrationPattern: [0, 200, 100, 200],
      });
      if (request !== revision[key]) return;
    }
    const identifier = named(key, at);
    if (key === 'workout') workoutAlerts.add(identifier);
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: { title, body, sound: !silent },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: at,
        ...(Platform.OS === 'android' ? { channelId } : {}),
      },
    });
    if (key === 'workout') await clearWorkoutAlerts(identifier);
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
  await enqueue(key, () => key === 'workout' ? clearWorkoutAlerts() : Notifications.cancelScheduledNotificationAsync('dayframe-' + key));
}
