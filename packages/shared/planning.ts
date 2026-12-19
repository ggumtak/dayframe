import { parseRecordDate } from './recordDate.ts';

export const planningKey = 'dayframe-planning-v1';
const dayPrefix = 'dayframe-planning-days-v1/';
export const isPlanningKey = (key: string) => key === planningKey ||
  (key.startsWith(dayPrefix) && /^\d{4}-\d\d-\d\d$/.test(key.slice(dayPrefix.length)));

export function planningDayKey(date: string) {
  if (!parseRecordDate(date)) throw new Error('Invalid planning date');
  return dayPrefix + date;
}

export type PlanningOptions = {
  enabled: boolean;
  openOnBoot: boolean;
  quietUntilDone: boolean;
  cutoffMinutes: number;
};
export type PlanningSettings = PlanningOptions & { version: 1; writeId?: string };
export type PlanningDay = {
  version: 1;
  date: string;
  status: 'done' | 'skipped';
  at: string;
  writeId?: string;
};
export type PlanningPage = PlanningSettings | PlanningDay;
export const defaultPlanning: PlanningSettings = Object.freeze({
  version: 1, enabled: false, openOnBoot: false, quietUntilDone: false, cutoffMinutes: 720,
});
export const planningMaxMs = 12 * 60 * 60 * 1000;

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid or newer planning record');
}

function fields(raw: unknown, keys: string[]) {
  check(raw && typeof raw === 'object' && !Array.isArray(raw));
  const value = raw as Record<string, unknown>;
  check(value.version === 1 && Object.keys(value).every(k => k === 'version' || k === 'writeId' || keys.includes(k)));
  check(value.writeId === undefined || (typeof value.writeId === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value.writeId)));
  return value;
}

function time(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 1440;
}

export function readPlanningSettings(raw: unknown): PlanningSettings {
  const row = fields(raw, ['enabled', 'openOnBoot', 'quietUntilDone', 'cutoffMinutes']);
  check(typeof row.enabled === 'boolean' && typeof row.openOnBoot === 'boolean' &&
    typeof row.quietUntilDone === 'boolean' && time(row.cutoffMinutes));
  return row as PlanningSettings;
}

export function readPlanningDay(key: string, raw: unknown): PlanningDay {
  const row = fields(raw, ['date', 'status', 'at']);
  check(typeof row.date === 'string' && planningDayKey(row.date) === key);
  check(row.status === 'done' || row.status === 'skipped');
  check(typeof row.at === 'string' && Number.isFinite(Date.parse(row.at)) && new Date(row.at).toISOString() === row.at);
  return row as PlanningDay;
}

export function readPlanning(key: string, raw: unknown): PlanningPage {
  return key === planningKey ? readPlanningSettings(raw) : readPlanningDay(key, raw);
}

// Structural subset of Temporal so each runtime can use its own copy.
type CalendarDay = {
  subtract(by: { days: number }): CalendarDay;
  add(by: { days: number }): CalendarDay;
  toZonedDateTime(at: { timeZone: string; plainTime: { hour: number; minute: number } }): { epochMilliseconds: number };
  toString(): string;
};
type PlanningClock = { hour: number; timeZoneId: string; epochMilliseconds: number; toPlainDate(): CalendarDay };

// Same wall-clock boundary and DST disambiguation as dayMath.logicalToday / logicalDayStart.
// Never wrap an earlier cutoff to tomorrow, even after the owner changes dayStartHour.
export function planningWindow(now: PlanningClock, dayStartHour: number, cutoffMinutes: number) {
  check(Number.isInteger(dayStartHour) && dayStartHour >= 0 && dayStartHour <= 5 && time(cutoffMinutes));
  const date = now.toPlainDate().subtract({ days: now.hour < dayStartHour ? 1 : 0 });
  const at = (day: CalendarDay, minutes: number) => day.toZonedDateTime({
    timeZone: now.timeZoneId, plainTime: { hour: Math.floor(minutes / 60), minute: minutes % 60 },
  }).epochMilliseconds;
  const startMs = at(date, dayStartHour * 60);
  const nextMs = at(date.add({ days: 1 }), dayStartHour * 60);
  // A cutoff in a skipped DST hour can otherwise normalize to after a later start.
  const endMs = cutoffMinutes <= dayStartHour * 60 ? startMs
    : Math.max(startMs, Math.min(at(date, cutoffMinutes), startMs + planningMaxMs, nextMs));
  return {
    date: date.toString(), startMs, endMs, nextMs,
    inWindow: now.epochMilliseconds >= startMs && now.epochMilliseconds < endMs,
  };
}
