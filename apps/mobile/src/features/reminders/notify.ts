import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { AppState, Linking } from 'react-native';
import { AndroidImportance, AndroidNotificationVisibility } from 'expo-notifications';

import { nextCheckIn } from '@/features/habits/checkIn';
import { dayMet, periodProgress } from '@/features/habits/goal';
import { readPreference } from '@/features/settings/accountPreferences';
import { accentPalette, DEFAULT_ACCENT } from '@/features/settings/palettes';
import { parsePersonalPrefs, type TimeFormat } from '@/features/settings/prefs';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { cancelIdleInstall } from '@/features/update/apkCancel';
import { widgetHabitChanged, widgetTaskChanged } from '@/features/widget/render';
import { api } from '@/lib/api';
import { describeRecurrence, deviceTimeZone, formatDate, formatTime, logicalToday, Temporal } from '@/lib/dates';
import { noteUse, whileBusy } from '@/lib/inUse';
import { nextOccurrence, occurrenceFloor, type Task } from '@/lib/shared';

import { cancelOccurrence } from './cancel';
import { completeOccurrence, postponeOccurrenceToTomorrow } from './complete';
import { leadAhead } from './lead';
import { storedReminderOverrides, type ReminderOverrides } from './overrides';
import {
  alertTime, BRIEFING_PREFIX, HABIT_PREFIX, HABIT_SNOOZE_PREFIX, type HabitReminderInput, parseBriefingReminderId, parseHabitReminderId,
  parseReminderId, planBriefingReminders, planHabitReminders, planReminders, type PlannedReminder,
  parseRewriteReminderId, planRewriteReminders, REMINDER_PREFIX, reminderId, type ReminderSettings,
  type ReminderTarget, REWRITE_PREFIX, SNOOZE_PREFIX,
} from './plan';
import { loadReminderSettings } from './settings';

/**
 * The Android notification accent (small icon and action text). A native setting the theme cannot reach, so it is the
 * default accent's light fill (블루, src/features/settings/palettes.ts), for task and habit alerts alike.
 */
const NOTIFICATION_COLOR = accentPalette(DEFAULT_ACCENT).light.accent;

const CHANNEL = 'task-reminders';
const CATEGORY = 'task-actions';
const HABIT_CATEGORY = 'habit-actions';
export const LOG_HABIT = 'log';
export const SNOOZE_HABIT = 'snooze-habit';
export const COMPLETE = 'complete';
export const SNOOZE = 'snooze';
export const POSTPONE = 'postpone';
const SNOOZE_MINUTES = 15;
const HABIT_SNOOZE_MINUTES = 60;
const ASKED_KEY = 'dayframe-notification-permission-asked';
const PERSONAL_PREFS_KEY = 'dayframe-personal-prefs-v1';

let prepared: Promise<void> | undefined;
let syncQueue: Promise<void> = Promise.resolve();
let syncEpoch = 0;
let signOuts = 0;
// Alerts planned one at a time, which a list fetched before them does not know about.
let singles = 0;
/** Whether nothing has planned or cleared an alert since this was called. */
export function sameAlertsSince(): () => boolean {
  const epoch = syncEpoch, single = singles;
  return () => epoch === syncEpoch && single === singles;
}

/** Serializes reminder sync and clear operations so overlapping calls never race or wipe each other's alerts. */
function enqueueSync(run: (epoch: number) => Promise<void>): Promise<void> {
  const epoch = ++syncEpoch;
  const next = syncQueue.then(() => run(epoch));
  syncQueue = next.catch(() => {});
  return next;
}

/** The channel and the buttons; safe to call any number of times, from the app or a background task. */
export function prepareReminders(): Promise<void> {
  prepared ??= (async () => {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: '할 일 알림', description: '정해진 시간이 되면 알림을 보내 드립니다.', importance: AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 150, 250], lockscreenVisibility: AndroidNotificationVisibility.PRIVATE,
    });
    await Notifications.setNotificationCategoryAsync(CATEGORY, [
      { identifier: COMPLETE, buttonTitle: '완료', options: { opensAppToForeground: false } },
      { identifier: SNOOZE, buttonTitle: SNOOZE_MINUTES + '분 뒤', options: { opensAppToForeground: false } },
      { identifier: POSTPONE, buttonTitle: '내일로', options: { opensAppToForeground: false } },
    ]);
    await Notifications.setNotificationCategoryAsync(HABIT_CATEGORY, [
      { identifier: LOG_HABIT, buttonTitle: '기록하기', options: { opensAppToForeground: false } },
      { identifier: SNOOZE_HABIT, buttonTitle: '1시간 뒤', options: { opensAppToForeground: false } },
    ]);
  })().catch(() => { prepared = undefined; });
  return prepared;
}

export type PermissionState = 'granted' | 'denied' | 'undetermined';

export async function reminderPermission(): Promise<PermissionState> {
  const status = await Notifications.getPermissionsAsync().catch(() => null);
  if (!status) return 'denied';
  return status.granted ? 'granted' : status.canAskAgain ? 'undetermined' : 'denied';
}

let plannedWithoutPermission = false;
/** The last sync planned no alert because Android refused notifications, and it allows them now. */
export const alertsAllowedSincePlan = async (): Promise<boolean> => plannedWithoutPermission && await reminderPermission() === 'granted';

let heldForFetch = false;
/** The last sync kept an alert planned while the app was closed, for a task its older list does not have yet. */
export const alertsHeldForFetch = () => heldForFetch;

/** Asks once on its own; after that only when the person presses the button in settings. */
export async function requestReminderPermission(force = false): Promise<PermissionState> {
  const state = await reminderPermission();
  if (state !== 'undetermined') return state;
  if (!force && await AsyncStorage.getItem(ASKED_KEY).catch(() => null)) return state;
  await AsyncStorage.setItem(ASKED_KEY, '1').catch(() => {});
  const result = await whileBusy(() => Notifications.requestPermissionsAsync()).catch(() => null);
  return result?.granted ? 'granted' : result?.canAskAgain ? 'undetermined' : 'denied';
}

export interface ReminderContext {
  projectName: (task: Task) => string | undefined;
  openSubtasks: (task: Task) => number;
}

/** What the alert says: the time, repeat and project, then notes and open subtasks, with 완료 · 15분 뒤 · 내일로 buttons. */
export function reminderContent(
  task: Task, occurrence: string, settings: ReminderSettings, context: ReminderContext, lead: number = settings.leadMinutes, at?: number,
  timeFormat: TimeFormat = getPersonalPrefs().timeFormat,
): Notifications.NotificationContentInput {
  const due = Temporal.Instant.from(occurrence).toZonedDateTimeISO(task.timezone);
  const time = formatTime(due.hour * 60 + due.minute, timeFormat);
  const dueDay = due.toPlainDate();
  const alertDay = at === undefined ? dueDay : Temporal.Instant.fromEpochMilliseconds(at).toZonedDateTimeISO(task.timezone).toPlainDate();
  const when = task.all_day ? formatDate(dueDay, alertDay) + ' · 종일'
    : !dueDay.equals(alertDay) ? formatDate(dueDay, alertDay) + ' ' + time
      : lead ? leadAhead(lead) + ' · ' + time : time;
  const base = { title: task.title, sound: true, priority: 'high', color: NOTIFICATION_COLOR, data: { url: 'dayframe:///task/' + task.id } };
  const facts = [when, describeRecurrence(task.recurrence_rule, task.recurrence_mode), context.projectName(task) ? '#' + context.projectName(task) : null];
  const lines = [facts.filter(Boolean).join(' · ')];
  const notes = task.notes?.trim();
  if (notes) lines.push(notes.length > 140 ? notes.slice(0, 139) + '…' : notes);
  const subtasks = context.openSubtasks(task);
  if (subtasks) lines.push('하위 작업 ' + subtasks + '개 남음');
  return { ...base, body: lines.join('\n'), categoryIdentifier: CATEGORY };
}

function signature(item: { at: number }, content: Notifications.NotificationContentInput): string {
  return [item.at, content.title, content.body, content.categoryIdentifier ?? ''].join('|');
}

/** A habit with an alert time, as the app knows it right now. */
export interface HabitReminderInfo extends HabitReminderInput { name: string; progress: string }

export interface ReminderExtras {
  overrides?: ReminderOverrides;
  habits?: HabitReminderInfo[];
  timeFormat?: TimeFormat;
  dayStartHour?: number;
  /** Undefined until the diary is hydrated. */
  rewriteDoneOn?: string | null;
  /** The app's list: when the server last gave it (0: not since the app opened), and every task it has held since. */
  list?: { at: number; known: ReadonlySet<string> };
  /** Planning from a list fetched while the app may be closed. */
  fetched?: {
    at: number;
    /** Changed here but not on the server yet: its alerts are the newer ones. */
    unsent: (taskId: string) => boolean;
    anyUnsent: boolean;
    /** Asked after the scheduled alerts were read, right before the first change. */
    current: () => boolean;
  };
}

/** An alert Android has not shown yet although its time has come: phones hold them back by minutes while they sleep. */
const LATE_MS = 3_600_000;
function isLate(request: Notifications.NotificationRequest, now: number): boolean {
  const at = Number.parseInt(String(request.content?.data?.signature), 10);
  return at <= now && at > now - LATE_MS;
}

async function scheduledRequests() {
  const requests = await Notifications.getAllScheduledNotificationsAsync();
  if (!Array.isArray(requests)) throw new Error('Scheduled notifications unavailable');
  return requests;
}

async function syncRemindersNow(
  taskList: Task[] | undefined, settings: ReminderSettings, context: ReminderContext,
  extra: ReminderExtras = {},
): Promise<void> {
  const { fetched } = extra;
  const tasks = taskList ?? [];
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const own = extra.overrides?.tasks ?? {};
  const personalPrefs = getPersonalPrefs();
  const timeFormat = extra.timeFormat ?? personalPrefs.timeFormat;
  const dayStartHour = extra.dayStartHour ?? personalPrefs.dayStartHour;
  // A failed permission read must not be treated as a decision to withdraw all alerts.
  const granted = (await Notifications.getPermissionsAsync())?.granted;
  if (typeof granted !== 'boolean') throw new Error('Notification permission unavailable');
  if (fetched && !granted) return; // Nothing would show, and this is not the place to ask.
  if (!fetched) plannedWithoutPermission = !granted;
  await prepareReminders();
  const now = Date.now();
  // Jump multi-month overdue series near `now` (leaving >30 days headroom for the max 30d lead) in O(1).
  const jumpThresholdMs = now - 35 * 86_400_000;
  const stepRepeat = (task: { id: string }, after: string) => {
    const full = byId.get(task.id)!;
    const afterMs = Date.parse(after);
    const floor = after === full.due_at
      ? (full.recurrence_mode !== 'completion' && afterMs < jumpThresholdMs
        ? Temporal.Instant.fromEpochMilliseconds(jumpThresholdMs)
        : occurrenceFloor(full, Temporal.Instant.from(after)))
      : Temporal.Instant.from(after);
    return nextOccurrence(full.recurrence_rule!, full.timezone, full.recurrence_anchor_at ?? full.due_at!, floor,
      full.all_day, full.recurrence_local_time, full.recurrence_mode);
  };
  const planned: (PlannedReminder & { lead?: number })[] = granted
    ? planReminders(fetched ? tasks.filter((task) => !fetched.unsent(task.id)) : tasks, settings, now, stepRepeat, { leadFor: (task) => own[task.id] })
    : [];
  const wanted = new Map<string, { item: { at: number }; content: Notifications.NotificationContentInput; signature: string; channel: string }>(
    planned.flatMap((item) => {
      const lead = own[item.taskId];
      try {
        const content = reminderContent(
          byId.get(item.taskId)!, item.occurrence, settings, context,
          typeof lead === 'number' ? lead : settings.leadMinutes, item.at, timeFormat,
        );
        return [[item.id, { item, content, signature: signature(item, content), channel: CHANNEL }] as const];
      } catch (error) {
        if (error instanceof RangeError) return []; // A date or zone this device cannot display.
        throw error;
      }
    }));

  // Daily Today briefing digest (only on logical days with actual tasks).
  const briefings = !fetched?.anyUnsent;
  for (const briefing of granted && briefings ? planBriefingReminders(tasks, settings, now, deviceTimeZone(), stepRepeat, 7, dayStartHour) : []) {
    const total = briefing.todayCount + briefing.overdueCount;
    const title = briefing.overdueCount > 0 && briefing.todayCount > 0
      ? `오늘 할 일 ${briefing.todayCount}개 · 기한 지남 ${briefing.overdueCount}개`
      : briefing.overdueCount > 0
        ? `기한이 지난 할 일 ${briefing.overdueCount}개`
        : `오늘 할 일 ${briefing.todayCount}개`;
    const restCount = total - briefing.topTitles.length;
    const bodyLines = briefing.topTitles.map((t) => '• ' + t);
    if (restCount > 0) bodyLines.push(`외 ${restCount}개 더 있습니다`);
    const content: Notifications.NotificationContentInput = {
      title,
      body: bodyLines.join('\n'),
      sound: true,
      priority: 'high',
      color: NOTIFICATION_COLOR,
      data: { url: 'dayframe:///' },
    };
    wanted.set(briefing.id, { item: briefing, content, signature: signature(briefing, content), channel: CHANNEL });
  }

  // Habit alerts follow their own times and are not affected by the task alert switch.
  const habits = new Map((extra.habits ?? []).map((habit) => [habit.id, habit]));
  for (const item of granted ? planHabitReminders(extra.habits ?? [], now) : []) {
    const habit = habits.get(item.habitId)!;
    const content: Notifications.NotificationContentInput = {
      title: habit.name, body: item.date === logicalToday(habit.timezone, habit.dayStartHour ?? 0).toString() ? habit.progress : '오늘의 습관을 기록할 시간입니다.',
      sound: true, priority: 'high', color: NOTIFICATION_COLOR, categoryIdentifier: HABIT_CATEGORY, data: { url: 'dayframe:///habit/' + habit.id },
    };
    wanted.set(item.id, { item, content, signature: signature(item, content), channel: CHANNEL });
  }

  if (granted && extra.rewriteDoneOn !== undefined) {
    for (const item of planRewriteReminders(extra.overrides?.rewriteTime, extra.rewriteDoneOn, deviceTimeZone(), dayStartHour, now)) {
      const content: Notifications.NotificationContentInput = {
        title: '하루 돌아보기', body: '오늘의 우정잉 일기 한 줄', sound: true, color: NOTIFICATION_COLOR,
        data: { url: 'dayframe:///diary?section=rewrite&date=' + item.date },
      };
      wanted.set(item.id, { item, content, signature: signature(item, content), channel: CHANNEL });
    }
  }

  // A failed read still permits scheduling by stable ID. Report that withdrawals may have failed.
  let failed = false;
  const scheduled = await scheduledRequests().catch(() => {
    failed = true;
    return [];
  });
  if (fetched && (failed || !fetched.current())) return;
  if (!fetched && taskList) heldForFetch = false;
  /** Decided from more than this list knows: left as it is. */
  const leave = (id: string, request: Notifications.NotificationRequest) => {
    const parsed = parseReminderId(id);
    if (!parsed) {
      return id.startsWith(BRIEFING_PREFIX)
        && (!briefings || (settings.enabled && settings.briefingHour !== null && !wanted.has(id) && isLate(request, now)));
    }
    if (fetched?.unsent(parsed.taskId)) return true;
    const task = byId.get(parsed.taskId);
    if (!settings.enabled || own[parsed.taskId] === 'off') return false;
    if (task) {
      if (!id.startsWith(REMINDER_PREFIX) || !task.due_at || wanted.has(id)) return false;
      const ahead = Date.parse(parsed.occurrence) - Date.parse(task.due_at);
      return isLate(request, now) && (ahead === 0 || (ahead > 0 && !!task.recurrence_rule));
    }
    const { list } = extra;
    if (!list || !(Number(request.content?.data?.fetchedAt) > list.at) || list.known.has(parsed.taskId)) return false;
    heldForFetch = true;
    return true;
  };
  const kept = new Set<string>();
  for (const request of scheduled) {
    const id = request?.identifier;
    if (typeof id !== 'string') continue;
    // The local diary can be ready before the task list, especially offline.
    if (!taskList && !id.startsWith(REWRITE_PREFIX)) continue;
    if (id.startsWith(REWRITE_PREFIX) && extra.rewriteDoneOn === undefined) continue;
    if (granted && leave(id, request)) continue;
    // Habit data not loaded yet says nothing about habit alerts, so those already scheduled stay.
    if ((id.startsWith(HABIT_PREFIX) || id.startsWith(HABIT_SNOOZE_PREFIX)) && extra.habits === undefined) continue;
    // 'habit-snooze-…' also starts with 'habit-', so the snooze rule comes first.
    if (id.startsWith(HABIT_SNOOZE_PREFIX)) {
      const parsed = parseHabitReminderId(id);
      const habit = parsed ? habits.get(parsed.habitId) : undefined;
      if (!habit || (habit.doneThrough && Temporal.PlainDate.compare(Temporal.PlainDate.from(parsed!.date), Temporal.PlainDate.from(habit.doneThrough)) <= 0)) {
        await Notifications.cancelScheduledNotificationAsync(id).catch(() => {});
      }
    } else if (id.startsWith(REMINDER_PREFIX) || id.startsWith(HABIT_PREFIX) || id.startsWith(BRIEFING_PREFIX) || id.startsWith(REWRITE_PREFIX)) {
      const want = wanted.get(id);
      if (want && request.content?.data?.signature === want.signature) kept.add(id);
      else await Notifications.cancelScheduledNotificationAsync(id).catch(() => {
        if (id.startsWith(REWRITE_PREFIX)) failed = true;
      });
    } else if (id.startsWith(SNOOZE_PREFIX)) {
      // A snoozed alert stays only while its occurrence is still open.
      const parsed = parseReminderId(id);
      const task = parsed ? byId.get(parsed.taskId) : undefined;
      if (!task || !task.due_at || Date.parse(task.due_at) !== Date.parse(parsed!.occurrence)) {
        await Notifications.cancelScheduledNotificationAsync(id).catch(() => {});
      }
    }
  }
  for (const [id, { item, content, signature: sig, channel }] of wanted) {
    if (kept.has(id)) continue;
    // An app update waiting for the phone to be quiet keeps clear of the alerts it was told of, and this is a new one.
    if (AppState.currentState !== 'active') cancelIdleInstall();
    await Notifications.scheduleNotificationAsync({
      identifier: id,
      content: { ...content, data: { ...content.data, signature: sig, ...(fetched ? { fetchedAt: fetched.at } : {}) } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: item.at, channelId: channel },
    }).catch(() => {
      if (id.startsWith(REWRITE_PREFIX)) failed = true;
    });
  }
  if (failed) throw new Error('Could not update all scheduled alerts');
}

/**
 * Makes the device's scheduled alerts match the task list: new and changed ones are scheduled,
 * the rest withdrawn. Serialized so overlapping sync calls never race or double-schedule.
 */
export function syncReminders(
  tasks: Task[] | undefined, settings: ReminderSettings, context: ReminderContext,
  extra: ReminderExtras = {},
): Promise<void> {
  return enqueueSync(async (epoch) => {
    if (epoch !== syncEpoch) return;
    await syncRemindersNow(tasks, settings, context, extra);
  });
}

/**
 * The same from a list the widgets fetched, for when the app is closed. `read` gives what the plan needs, or null to
 * leave everything as it is. It never counts as the newest plan: one of the app's own, asked for meanwhile, still runs.
 */
export function syncFetchedReminders(
  read: () => Promise<{ tasks: Task[]; settings: ReminderSettings; context: ReminderContext; extra: ReminderExtras } | null>,
): Promise<void> {
  const next = syncQueue.then(async () => {
    const plan = await read();
    if (plan) await syncRemindersNow(plan.tasks, plan.settings, plan.context, plan.extra);
  });
  syncQueue = next.catch(() => {});
  return next;
}

/** Withdraws every task, habit, diary and briefing alert on sign-out. */
export function clearReminders(): Promise<void> {
  signOuts++;
  return enqueueSync(async () => {
    const scheduled = await scheduledRequests().catch(() => []);
    await Promise.all(scheduled
      .filter((request) => typeof request?.identifier === 'string'
        && [REMINDER_PREFIX, SNOOZE_PREFIX, HABIT_PREFIX, HABIT_SNOOZE_PREFIX, BRIEFING_PREFIX, REWRITE_PREFIX].some((prefix) => request.identifier.startsWith(prefix)))
      .map((request) => Notifications.cancelScheduledNotificationAsync(request.identifier).catch(() => {})));
  });
}

/** Schedules a single upcoming occurrence of a task a notification button or a widget just added, moved or completed. */
export async function scheduleSingleTaskAlert(task: Task): Promise<void> {
  if (task.completed_at || !task.due_at) return;
  const session = signOuts;
  const values = await Promise.all([
    loadReminderSettings(),
    storedReminderOverrides(),
    readPreference(PERSONAL_PREFS_KEY).catch(() => null),
  ]).catch(() => null);
  if (!values) return;
  const [settings, overrides, rawPrefs] = values;
  const own = overrides.tasks[task.id];
  if (!settings.enabled || own === 'off') return;
  const at = alertTime(task, task.due_at, settings, own);
  if (at === null || at <= Date.now()) return;
  const lead = typeof own === 'number' ? own : settings.leadMinutes;
  const { timeFormat } = parsePersonalPrefs(rawPrefs);
  const content = reminderContent(
    task,
    task.due_at,
    settings,
    { projectName: () => undefined, openSubtasks: () => 0 },
    lead,
    at,
    timeFormat,
  );
  const nextId = reminderId(task.id, task.due_at);
  const sig = signature({ at }, content);
  await prepareReminders();
  if (session !== signOuts) return;
  singles += 1;
  await Notifications.scheduleNotificationAsync({
    identifier: nextId,
    content: { ...content, data: { ...content.data, signature: sig, fetchedAt: Date.now() } },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: CHANNEL },
  }).catch(() => {});
}

type Response = Pick<Notifications.NotificationResponse, 'actionIdentifier'> & {
  notification: { request: { identifier: string; content?: { title?: string | null; body?: string | null } } };
};

/**
 * Handles 완료, 15분 뒤, 내일로, and 습관 기록하기/1시간 뒤 buttons. Runs identically in foreground or background.
 */
export async function handleReminderAction(response: Response): Promise<void> {
  const session = signOuts;
  const id = response?.notification?.request?.identifier;
  if (typeof id !== 'string') return;
  if (parseBriefingReminderId(id)) {
    await Notifications.dismissNotificationAsync(id).catch(() => {});
    return;
  }
  const habit = parseHabitReminderId(id);
  if (habit) {
    await Notifications.dismissNotificationAsync(id).catch(() => {});
    if (session !== signOuts) return;
    if (response.actionIdentifier === SNOOZE_HABIT) {
      const content = response.notification.request.content ?? {};
      await prepareReminders();
      if (session !== signOuts) return;
      await Notifications.scheduleNotificationAsync({
        identifier: HABIT_SNOOZE_PREFIX + habit.habitId + '-' + habit.date,
        content: {
          title: content.title ?? '습관', body: content.body ?? '오늘의 습관을 기록할 시간입니다.',
          sound: true, priority: 'high', color: NOTIFICATION_COLOR,
          categoryIdentifier: HABIT_CATEGORY, data: { url: 'dayframe:///habit/' + habit.habitId },
        },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: Date.now() + HABIT_SNOOZE_MINUTES * 60_000, channelId: CHANNEL },
      }).catch(() => {});
      return;
    }
    if (response.actionIdentifier === LOG_HABIT) await logHabitFromAlert(habit.habitId, habit.date);
    return;
  }
  const parsed = parseReminderId(id);
  if (!parsed) return;
  await Notifications.dismissNotificationAsync(id).catch(() => {});
  if (session !== signOuts) return;
  if (response.actionIdentifier === SNOOZE) {
    const content = response.notification.request.content ?? {};
    await prepareReminders();
    if (session !== signOuts) return;
    await Notifications.scheduleNotificationAsync({
      identifier: SNOOZE_PREFIX + id.replace(/^(task|snooze)-/, ''),
      content: {
        title: content.title ?? '할 일', body: content.body ?? '', sound: true, priority: 'high', color: NOTIFICATION_COLOR,
        // Its task may be newer than the list the app opens with.
        categoryIdentifier: CATEGORY, data: { url: 'dayframe:///task/' + parsed.taskId, fetchedAt: Date.now() },
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: Date.now() + SNOOZE_MINUTES * 60_000, channelId: CHANNEL },
    }).catch(() => {});
    return;
  }
  if (response.actionIdentifier === POSTPONE) {
    const outcome = await postponeOccurrenceToTomorrow(parsed.taskId, parsed.occurrence, () => session === signOuts);
    if (session !== signOuts) return;
    if (outcome.status === 'failed') {
      await Notifications.scheduleNotificationAsync({
        content: { title: '일정을 미루지 못했습니다', body: '인터넷 연결을 확인한 뒤 앱에서 일정을 변경해 주세요.', data: { url: 'dayframe:///task/' + parsed.taskId } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 1, channelId: CHANNEL },
      }).catch(() => {});
      return;
    }
    await cancelOccurrence(parsed.taskId, parsed.occurrence);
    if (session !== signOuts) return;
    if (outcome.status === 'done') await scheduleSingleTaskAlert(outcome.task);
    if (session !== signOuts) return;
    await widgetTaskChanged(parsed.taskId, outcome.task);
    return;
  }
  if (response.actionIdentifier !== COMPLETE) return;
  const outcome = await completeOccurrence(parsed.taskId, parsed.occurrence, () => session === signOuts);
  if (session !== signOuts) return;
  if (outcome.status === 'failed') {
    await Notifications.scheduleNotificationAsync({
      content: { title: '완료하지 못했습니다', body: '인터넷 연결을 확인한 뒤 앱에서 다시 완료해 주세요.', data: { url: 'dayframe:///task/' + parsed.taskId } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 1, channelId: CHANNEL },
    }).catch(() => {});
    return;
  }
  await cancelOccurrence(parsed.taskId, parsed.occurrence);
  if (session !== signOuts) return;
  // Completion-mode repeating tasks only know their next due date once completed, so schedule it right away.
  if (outcome.status === 'done' && !outcome.task.completed_at && outcome.task.due_at && outcome.task.recurrence_rule) {
    await scheduleSingleTaskAlert(outcome.task);
  }
  if (session === signOuts) await widgetTaskChanged(parsed.taskId, outcome.task, outcome.status === 'done' ? outcome.completedAt : undefined);
}

/**
 * Listens while the app runs: a tap on an alert opens its task/habit/today screen, and a button pressed while the app
 * is in front is handled here (in the background the task registered in `src/background.ts` handles it instead).
 */
export function listenForReminders(
  open: (target: ReminderTarget) => void,
  changed: () => void,
): () => void {
  const respond = (response: Notifications.NotificationResponse) => {
    const id = response?.notification?.request?.identifier;
    if (typeof id !== 'string') return;
    const task = parseReminderId(id);
    const habit = parseHabitReminderId(id);
    const briefing = parseBriefingReminderId(id);
    const rewriteDate = parseRewriteReminderId(id);
    if (!task && !habit && !briefing && !rewriteDate) return;
    noteUse();
    if (response.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER) {
      if (rewriteDate) open({ rewriteDate });
      else if (briefing) open({ today: true });
      else if (task) open({ taskId: task.taskId });
      else open({ habitId: habit!.habitId });
    } else if (AppState.currentState === 'active') {
      void whileBusy(() => handleReminderAction(response)).then(changed);
    }
  };
  const subscription = Notifications.addNotificationResponseReceivedListener(respond);
  let launch: Notifications.NotificationResponse | null = null;
  try {
    launch = Notifications.getLastNotificationResponse();
    if (launch) Notifications.clearLastNotificationResponse();
  } catch {
    // A response Android could not decode must not prevent listening for the next one.
  }
  if (launch?.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER) respond(launch);
  return () => subscription.remove();
}

/** The 기록하기 button: one check-in for that day, by the same rule as a tap in the app. */
async function logHabitFromAlert(habitId: string, date: string): Promise<void> {
  const session = signOuts;
  try {
    const [habits, logs] = await Promise.all([api.habits(), api.habitLogs(habitId)]);
    if (session !== signOuts) return;
    const habit = habits.find((item) => item.id === habitId);
    if (!habit || habit.archived_at) return;
    const todayLog = logs.find((log) => log.log_date === date);
    if (todayLog?.status === 'skipped' || todayLog?.status === 'frozen' || dayMet(habit, todayLog)) return;
    const todayCount = todayLog?.status === 'completed' ? todayLog.count : 0;
    const progress = periodProgress(habit, logs, date);
    const next = nextCheckIn(habit, todayCount, progress);
    if (!next.status) return;
    await api.setHabitLog(habitId, date, { status: next.status, count: next.count });
    if (session !== signOuts) return;
    await widgetHabitChanged(habitId, date, next.count,
      (startOfWeek) => periodProgress(habit, logs, date, startOfWeek) + next.count - todayCount);
  } catch {
    if (session !== signOuts) return;
    await Notifications.scheduleNotificationAsync({
      content: { title: '기록하지 못했습니다', body: '인터넷 연결을 확인한 뒤 앱에서 다시 기록해 주세요.', data: { url: 'dayframe:///habit/' + habitId } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 1, channelId: CHANNEL },
    }).catch(() => {});
  }
}

/** The phone's own notification settings for this app: popup style, lock screen, sound. */
export async function openNotificationSettings(): Promise<void> {
  try {
    const IntentLauncher = await import('expo-intent-launcher');
    const Application = await import('expo-application');
    await IntentLauncher.startActivityAsync('android.settings.APP_NOTIFICATION_SETTINGS', {
      extra: { 'android.provider.extra.APP_PACKAGE': Application.applicationId ?? 'com.ggumtak.dayframe' },
    });
  } catch {
    await Linking.openSettings().catch(() => {});
  }
}
