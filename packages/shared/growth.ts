import { parseRecordDate } from './recordDate.ts';
import { object, validId, validIds } from './bucket.ts';
import type { StartOfWeek } from './prefs.ts';

export const practicesKey = 'dayframe-practices-v1';
export const daysKey = 'dayframe-practice-days-v1';
export const weeksKey = 'dayframe-practice-weeks-v1';

type Stamp = { id: string; createdAt: number; updatedAt: number };
export type Link = { kind: 'habit' | 'task'; id: string; since: number };
export type Practice = Stamp & {
  kind: 'practice';
  name: string;
  goal?: string;
  target?: string;
  unit?: string;
  wishId?: string;
  link?: Link;
  pinned?: boolean;
  resumedAt?: number;
  state?: 'paused' | 'archived';
};
export type Entry = Stamp & {
  kind: 'entry';
  day: string;
  practiceId: string;
  did?: string;
  next?: string;
  value?: string;
  unit?: string;
  seconds?: number;
  focusId?: string;
  habitId?: string;
  // A reserved focus id is durable before starting. It is never evidence of practice.
  pending?: boolean;
  withdrawn?: boolean;
};
export type Plan = { due: string; zone: string; minutes: 5 | 25; queued?: boolean };
export type Commitment = Stamp & {
  kind: 'week';
  week: string;
  practiceId: string;
  text: string;
  link?: Link;
  plan?: Plan;
  result?: 'done' | 'some' | 'closed';
};
export type Item = Practice | Entry | Commitment;
export type Page = { version: 1; items: Item[]; deletedIds: string[]; copies?: Item[] };
export const emptyPage = (): Page => ({ version: 1, items: [], deletedIds: [] });
export const keyOf = (item: Item) => item.kind === 'practice' ? practicesKey
  : item.kind === 'week' ? weeksKey + '/' + item.week : daysKey + '/' + item.day;

export const NAME_LIMIT = 100;
export const TEXT_LIMIT = 2000;
export const UNIT_LIMIT = 16;
const text = (v: unknown, limit: number) => typeof v === 'string' && v.length <= limit
  && !!v.trim() && !v.includes('\0') && !/[\uD800-\uDFFF]/u.test(v);
const time = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v < 253402300800000;
export function validDay(v: unknown): v is string {
  return parseRecordDate(v) !== null;
}
export function isGrowthKey(key: string) {
  if (key === practicesKey) return true;
  const [domain, day, ...tail] = key.split('/');
  return !tail.length && (domain === daysKey || domain === weeksKey) && validDay(day);
}

const only = (value: object, fields: string[]) => Object.keys(value).every(k => fields.includes(k));
const link = (v: unknown) => v === undefined || (object(v) && only(v, ['kind', 'id', 'since'])
  && (v.kind === 'habit' || v.kind === 'task') && validId(v.id) && time(v.since));
const plan = (v: unknown) => v === undefined || (object(v) && only(v, ['due', 'zone', 'minutes', 'queued'])
  && (v.queued === undefined || typeof v.queued === 'boolean')
  && typeof v.due === 'string' && v.due.length < 50 && Number.isFinite(Date.parse(v.due))
  && text(v.zone, 100) && (v.minutes === 5 || v.minutes === 25));
const taskId = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const common = ['kind', 'id', 'createdAt', 'updatedAt'];
export const validMeasure = (value: string) => /^-?\d{1,12}(\.\d{1,6})?$/.test(value);

function validItem(key: string, v: unknown): v is Item {
  if (!object(v) || !validId(v.id) || !time(v.createdAt) || !time(v.updatedAt)) return false;
  if (v.kind === 'practice') {
    return key === practicesKey && only(v, [...common, 'name', 'goal', 'target', 'unit', 'wishId', 'link', 'pinned', 'resumedAt', 'state'])
      && text(v.name, NAME_LIMIT) && (v.goal === undefined || text(v.goal, TEXT_LIMIT))
      && (v.target === undefined || validDay(v.target)) && (v.unit === undefined || text(v.unit, UNIT_LIMIT))
      && (v.wishId === undefined || validId(v.wishId)) && link(v.link)
      && (v.resumedAt === undefined || time(v.resumedAt))
      && (v.pinned === undefined || typeof v.pinned === 'boolean')
      && (v.state === undefined || v.state === 'paused' || v.state === 'archived');
  }
  if (!validId(v.practiceId)) return false;
  if (v.kind === 'week') {
    return taskId.test(v.id) && only(v, [...common, 'week', 'practiceId', 'text', 'link', 'plan', 'result'])
      && validDay(v.week) && key === weeksKey + '/' + v.week && text(v.text, TEXT_LIMIT)
      && link(v.link) && plan(v.plan)
      && (!v.plan || !v.link || (object(v.link) && (v.link.kind === 'habit' || v.link.id === v.id)))
      && (v.result === undefined || ['done', 'some', 'closed'].some(s => s === v.result));
  }
  if (v.kind !== 'entry' || !validDay(v.day) || key !== daysKey + '/' + v.day
    || !only(v, [...common, 'day', 'practiceId', 'did', 'next', 'value', 'unit', 'seconds', 'focusId', 'habitId', 'pending', 'withdrawn'])) return false;
  if (v.focusId !== undefined && (!validId(v.focusId) || v.id !== 'f:' + v.focusId)) return false;
  if (v.habitId !== undefined && (!validId(v.habitId) || (!v.focusId && v.id !== 'h:' + v.habitId + ':' + v.day))) return false;
  if (v.pending && (!v.focusId || v.seconds !== undefined || v.next || v.did || v.value || v.habitId)) return false;
  if (v.focusId && !v.pending && !v.seconds) return false;
  if (v.withdrawn !== undefined && (!v.habitId || v.focusId || typeof v.withdrawn !== 'boolean')) return false;
  return (v.pending === undefined || typeof v.pending === 'boolean')
    && (v.did === undefined || text(v.did, TEXT_LIMIT)) && (v.next === undefined || text(v.next, TEXT_LIMIT))
    && ((v.value === undefined && v.unit === undefined)
      || (typeof v.value === 'string' && validMeasure(v.value) && text(v.unit, UNIT_LIMIT)))
    && (v.seconds === undefined || (typeof v.seconds === 'number' && Number.isInteger(v.seconds) && v.seconds > 0 && v.seconds <= 86400))
    && !!(v.did || v.next || v.seconds || v.value || v.habitId || v.pending);
}

// Reject a whole unreadable page. A default or a partially salvaged page must never be
// written over a newer format. The same boundary is used on disk, in files and in the RPC.
export function readPage(key: string, raw: unknown): Page {
  if (!isGrowthKey(key) || !object(raw) || raw.version !== 1 || !only(raw, ['version', 'items', 'deletedIds', 'copies'])
    || !validIds(raw.deletedIds) || !Array.isArray(raw.items)
    || (raw.copies !== undefined && (!Array.isArray(raw.copies) || !raw.copies.every(v => validItem(key, v))))) {
    throw new Error('Unsupported growth page');
  }
  const seen = new Set(raw.deletedIds);
  for (const item of raw.items) {
    if (!validItem(key, item) || seen.has(item.id)) throw new Error('Invalid practice');
    seen.add(item.id);
  }
  return raw as Page;
}

export function addDays(day: string, days: number): string {
  const date = new Date(day);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The first day of the week `day` is in, which is the key of that week's page. */
export function weekOf(day: string, start: StartOfWeek): string {
  const weekday = new Date(day).getUTCDay();
  return addDays(day, -(start === 'monday' ? (weekday + 6) % 7 : weekday));
}
export const inWeek = (day: string, week: string) => day >= week && day <= addDays(week, 6);
