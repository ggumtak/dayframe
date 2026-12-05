import { Temporal } from '@js-temporal/polyfill';
import { getCalendars } from 'expo-localization';
import { AppState } from 'react-native';

import type { StartOfWeek, TimeFormat } from '@/features/settings/prefs';

import { logicalTodayInfo, parsedDue, plainDateEpochDay } from './dayMath';
import { recurrence, type RecurrenceMode, type Task } from './shared';

export {
  clampDayStart, dueBucket, type DueBucket, dueDate, dueMinutes, instantFor, isPastDue, logicalDateForInstant,
  logicalDayStart, logicalToday, logicalTodayInfo, type LogicalDayInfo, parsedDue, type ParsedDue, plainDateEpochDay,
} from './dayMath';

export { Temporal };
export type PlainDate = Temporal.PlainDate;

const weekdayNames = ['월', '화', '수', '목', '금', '토', '일'] as const;
const sundayFirstWeekdayNames = ['일', '월', '화', '수', '목', '금', '토'] as const;
const byDay: Record<string, string> = { MO: '월', TU: '화', WE: '수', TH: '목', FR: '금', SA: '토', SU: '일' };

let cachedDeviceZone: string | null = null;
let appStateZoneSubscribed = false;

function readDeviceTimeZone(): string {
  try {
    return getCalendars()[0]?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
  } catch {
    return 'UTC';
  }
}

/** Forces a fresh read of the device's current IANA time zone (e.g. after returning from Settings). */
export function refreshDeviceTimeZone(): string {
  cachedDeviceZone = readDeviceTimeZone();
  return cachedDeviceZone;
}

export function deviceTimeZone(): string {
  if (!appStateZoneSubscribed) {
    appStateZoneSubscribed = true;
    try {
      AppState?.addEventListener?.('change', (state) => {
        if (state === 'active') cachedDeviceZone = null;
      });
    } catch {
      // Headless or Node test environment without React Native AppState.
    }
  }
  if (cachedDeviceZone === null) cachedDeviceZone = readDeviceTimeZone();
  return cachedDeviceZone;
}

/** Compares two nullable ISO instants by moment, ignoring how each one is formatted. */
export function sameInstant(a: string | null, b: string | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  const aMs = Date.parse(a);
  const bMs = Date.parse(b);
  if (Number.isFinite(aMs) && Number.isFinite(bMs) && aMs !== bMs) return false;
  try {
    return Temporal.Instant.compare(Temporal.Instant.from(a), Temporal.Instant.from(b)) === 0;
  } catch {
    return a === b;
  }
}

export const today = (timeZone: string): PlainDate => Temporal.Now.plainDateISO(timeZone);

const weekdayNameForEpochDay = (epochDay: number): string => weekdayNames[(((epochDay + 3) % 7) + 7) % 7];

export const weekdayName = (date: PlainDate): string => weekdayNameForEpochDay(plainDateEpochDay(date));

/** Ordered weekday headers (`월..일` or `일..토`) matching `startOfWeek`. */
export const weekdayLabels = (startOfWeek: StartOfWeek = 'monday'): readonly string[] =>
  startOfWeek === 'sunday' ? sundayFirstWeekdayNames : weekdayNames;

/** First day of the week containing `date`, defaulting to ISO Monday. */
export const weekStart = (date: PlainDate, startOfWeek: StartOfWeek = 'monday'): PlainDate =>
  date.subtract({ days: startOfWeek === 'sunday' ? date.dayOfWeek % 7 : date.dayOfWeek - 1 });

export function formatTime(minutes: number, timeFormat: TimeFormat = '12h'): string {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  if (timeFormat === '24h') {
    return String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
  }
  const period = hour < 12 ? '오전' : '오후';
  return period + ' ' + (hour % 12 === 0 ? 12 : hour % 12) + ':' + String(minute).padStart(2, '0');
}

function formatDateFromEpochDay(date: PlainDate, dateEpochDay: number, refYear: number, refEpochDay: number): string {
  const delta = dateEpochDay - refEpochDay;
  if (delta === 0) return '오늘';
  if (delta === 1) return '내일';
  if (delta === 2) return '모레';
  if (delta === -1) return '어제';
  const wd = weekdayNameForEpochDay(dateEpochDay);
  if (delta > 2 && delta < 7) return wd + '요일';
  const base = date.month + '월 ' + date.day + '일';
  return (date.year === refYear ? base : date.year + '년 ' + base) + ' (' + wd + ')';
}

export function formatDate(date: PlainDate, reference: PlainDate): string {
  return formatDateFromEpochDay(date, plainDateEpochDay(date), reference.year, plainDateEpochDay(reference));
}

/** "오늘 오후 7:00", "내일", "11월 25일 (수)" — or null when the task has no schedule. */
export function formatDue(
  task: Pick<Task, 'due_at' | 'timezone' | 'all_day'>,
  timeFormat: TimeFormat = '12h',
  dayStartHour = 0,
): string | null {
  const due = parsedDue(task);
  if (!due) return null;
  const ref = logicalTodayInfo(task.timezone, dayStartHour);
  const day = formatDateFromEpochDay(due.date, due.epochDay, ref.date.year, ref.epochDay);
  return task.all_day ? day : day + ' ' + formatTime(due.minutes, timeFormat);
}

export function describeRecurrence(rule: string | null, mode: RecurrenceMode = 'schedule'): string | null {
  if (!rule) return null;
  const completion = mode === 'completion';
  const prefix = completion ? '완료 후 ' : '';
  try {
    const { frequency, interval, weekdays, lastDay } = recurrence(rule);
    if (frequency === 'DAILY') return prefix + (!completion && interval === 1 ? '매일' : interval + '일마다');
    if (frequency === 'YEARLY') return prefix + (!completion && interval === 1 ? '매년' : interval + '년마다');
    if (frequency === 'MONTHLY') {
      if (lastDay) return prefix + (interval === 1 ? '매월 말일' : interval + '개월마다 말일');
      return prefix + (!completion && interval === 1 ? '매월' : interval + '개월마다');
    }
    const every = interval === 1 ? '매주' : interval === 2 ? '격주' : interval + '주마다';
    const days = weekdays.join(',');
    if (days === 'MO,TU,WE,TH,FR') return prefix + (interval === 1 ? '평일' : every + ' 평일');
    if (days === 'SA,SU') return prefix + (interval === 1 ? '주말' : every + ' 주말');
    if (weekdays.length) return prefix + every + ' ' + weekdays.map((day) => byDay[day]).join('·');
    return prefix + (completion ? interval + '주마다' : every);
  } catch {
    return prefix + '반복';
  }
}

/** Formats an estimated duration in minutes: "30분", "1시간", "1시간 30분". */
export function formatDurationMinutes(minutes: number): string {
  if (minutes < 60) return minutes + '분';
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  return rem ? `${hours}시간 ${rem}분` : `${hours}시간`;
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  return String(Math.floor(safe / 60)).padStart(2, '0') + ':' + String(safe % 60).padStart(2, '0');
}

export function formatMinutes(totalSeconds: number): string {
  if (totalSeconds <= 0) return '0분';
  if (totalSeconds < 60) return '1분 미만';
  const minutes = Math.round(totalSeconds / 60);
  return minutes < 60 ? minutes + '분' : Math.floor(minutes / 60) + '시간' + (minutes % 60 ? ' ' + (minutes % 60) + '분' : '');
}
