import { Temporal } from '@js-temporal/polyfill';

import type { TimeFormat } from '../settings/prefs.ts';
import type { Task } from '../../lib/shared.ts';

import { clampLead, DAY_MINUTES, type TaskReminder } from '../../../../../packages/shared/reminderPrefs.ts';
import type { ReminderSettings } from './plan.ts';

export { clampLead, cleanReminder, DAY_MINUTES, MAX_LEAD_MINUTES, type TaskReminder } from '../../../../../packages/shared/reminderPrefs.ts';

/** One-tap choices for a timed task. */
export const timedLeads: readonly number[] = [0, 5, 10, 15, 30, 60, DAY_MINUTES];
/** One-tap choices for an all-day task: on its day, the day before, or two days before, at the settings hour. */
export const allDayLeads: readonly number[] = [0, DAY_MINUTES, 2 * DAY_MINUTES];

export interface LeadParts { days: number; hours: number; minutes: number }

export function splitLead(lead: number): LeadParts {
  const safe = clampLead(lead);
  return { days: Math.floor(safe / DAY_MINUTES), hours: Math.floor((safe % DAY_MINUTES) / 60), minutes: safe % 60 };
}

export const joinLead = ({ days, hours, minutes }: LeadParts) => clampLead(days * DAY_MINUTES + hours * 60 + minutes);

function amount(lead: number): string {
  const { days, hours, minutes } = splitLead(lead);
  return [days ? days + '일' : '', hours ? hours + '시간' : '', minutes ? minutes + '분' : ''].filter(Boolean).join(' ');
}

/** "정시", "5분 전", "1시간 30분 전", "1일 전". */
export const leadLabel = (lead: number) => (clampLead(lead) === 0 ? '정시' : amount(lead) + ' 전');

/** For the alert itself: "30분 후", "1시간 후". */
export const leadAhead = (lead: number) => amount(lead) + ' 후';

/** An all-day task's alert moves only by whole days, so a lead left over from when it had a time keeps ringing on its day. */
export const allDayLeadDays = (lead: number) => Math.floor(clampLead(lead) / DAY_MINUTES);

export function hourLabel(hour: number, timeFormat: TimeFormat = '12h'): string {
  if (timeFormat === '24h') return String(hour).padStart(2, '0') + ':00';
  return (hour < 12 ? '오전 ' : '오후 ') + (hour % 12 || 12) + '시';
}

export function clockLabel(minutes: number, timeFormat: TimeFormat = '12h'): string {
  const hour = Math.floor(minutes / 60);
  const mm = String(minutes % 60).padStart(2, '0');
  if (timeFormat === '24h') return String(hour).padStart(2, '0') + ':' + mm;
  return (hour < 12 ? '오전 ' : '오후 ') + (hour % 12 || 12) + ':' + mm;
}

/** "오전 9시", "하루 전 오전 9시", "3일 전 오전 9시" (or "09:00", "하루 전 09:00" in 24h mode). */
export function allDayLeadLabel(lead: number, hour: number, timeFormat: TimeFormat = '12h'): string {
  const days = allDayLeadDays(lead);
  return (days === 0 ? '' : days === 1 ? '하루 전 ' : days + '일 전 ') + hourLabel(hour, timeFormat);
}

/** What a task's alert is set to, in a few words, and whether it rings at all. */
export function reminderSummary(
  own: TaskReminder | undefined,
  settings: ReminderSettings,
  allDay: boolean,
  timeFormat: TimeFormat = '12h',
): { label: string; off: boolean } {
  if (!settings.enabled) return { label: '알림 꺼짐', off: true };
  if (own === 'off') return { label: '알림 꺼짐', off: true };
  if (allDay) {
    if (settings.allDayHour === null) return { label: '알림 없음', off: true };
    return { label: allDayLeadLabel(typeof own === 'number' ? own : 0, settings.allDayHour, timeFormat), off: false };
  }
  const lead = typeof own === 'number' ? own : settings.leadMinutes;
  return { label: lead === 0 ? '정시 알림' : leadLabel(lead), off: false };
}

/**
 * An alert asked of 에일리. An all-day task rings on its day or whole days before, never minutes or hours before. The hour
 * is left out: it is a setting, which the same proposal or a later one can change under a card or a chat that names it.
 */
export function askedReminderLabel(lead: TaskReminder, allDay: boolean): string {
  if (lead === 'off') return '알림 꺼짐';
  if (!allDay) return leadLabel(lead) + ' 알림';
  const days = allDayLeadDays(lead);
  return days === 0 ? '알림' : (days === 1 ? '하루 전' : days + '일 전') + ' 알림';
}

/**
 * When an occurrence's alert fires. A timed task rings `own` minutes early (or by the settings default); an all-day task
 * rings at the settings hour on its day, or whole days earlier when its own lead asks for that. Null means no alert.
 */
export function alertTime(
  task: Pick<Task, 'all_day' | 'timezone'>, occurrence: string, settings: Pick<ReminderSettings, 'leadMinutes' | 'allDayHour'>,
  own?: number,
): number | null {
  if (!task.all_day) return Date.parse(occurrence) - clampLead(own ?? settings.leadMinutes) * 60_000;
  if (settings.allDayHour === null) return null;
  const day = Temporal.Instant.from(occurrence).toZonedDateTimeISO(task.timezone).toPlainDate().subtract({ days: own === undefined ? 0 : allDayLeadDays(own) });
  return day.toZonedDateTime({ timeZone: task.timezone, plainTime: { hour: settings.allDayHour } }).epochMilliseconds;
}

/**
 * Compact badge info for list rows (`TaskRow`), following DESIGN.md Rule 7 (no badges that do not change a decision):
 * hides already-past/overdue alerts and keeps default all-day rows quiet unless a custom per-task lead is set.
 */
export function taskReminderBadge(
  task: Pick<Task, 'id' | 'due_at' | 'all_day' | 'timezone' | 'completed_at'>,
  settings: ReminderSettings,
  own: TaskReminder | undefined,
  now: number = Date.now(),
): { active: boolean; label?: string } {
  if (!task.due_at || task.completed_at || !settings.enabled || own === 'off') return { active: false };
  let at: number | null;
  try {
    at = alertTime(task, task.due_at, settings, own);
  } catch {
    return { active: false };
  }
  if (at === null || !(at > now)) return { active: false };
  if (task.all_day) {
    const days = typeof own === 'number' ? allDayLeadDays(own) : 0;
    return days > 0 ? { active: true, label: days === 1 ? '하루 전' : `${days}일 전` } : { active: false };
  }
  return { active: true, ...(typeof own === 'number' && own !== settings.leadMinutes ? { label: leadLabel(own) } : {}) };
}

/** "11월 24일 오후 5:45에 알림" for an alert at `at`, noting when that moment has already gone (alerts never fire late). */
export function alertPreview(
  at: number | null,
  timeZone: string,
  now: number,
  repeats = false,
  timeFormat: TimeFormat = '12h',
): string | null {
  if (at === null) return null;
  const local = Temporal.Instant.fromEpochMilliseconds(at).toZonedDateTimeISO(timeZone);
  const thisYear = Temporal.Instant.fromEpochMilliseconds(now).toZonedDateTimeISO(timeZone).year;
  const day = (local.year === thisYear ? '' : local.year + '년 ') + local.month + '월 ' + local.day + '일';
  const text = day + ' ' + clockLabel(local.hour * 60 + local.minute, timeFormat) + '에 알림';
  if (at > now) return text;
  return text + (repeats ? ' · 이미 지난 시간이라 다음 반복부터 울려요' : ' · 이미 지난 시간이라 울리지 않아요');
}
