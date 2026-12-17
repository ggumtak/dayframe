import { Temporal } from '@js-temporal/polyfill';

import type { StartOfWeek } from '../settings/prefs.ts';

import { isGrowthKey, readPage, type Commitment, type Entry, type Item, type Link, type Practice, practicesKey } from './model.ts';
import { type Book, current, update } from './state.ts';

export function weekOf(day: string, start: StartOfWeek) {
  const date = Temporal.PlainDate.from(day);
  return date.subtract({ days: start === 'monday' ? date.dayOfWeek - 1 : date.dayOfWeek % 7 }).toString();
}

export const addDays = (day: string, days: number) => Temporal.PlainDate.from(day).add({ days }).toString();
export const inWeek = (day: string, week: string) => day >= week && day <= addDays(week, 6);
export const linkKey = (l: Pick<Link, 'kind' | 'id'>) => l.kind + ':' + l.id;
export const hasWriting = (v: Entry) => !!(v.next || v.did || v.value || (v.seconds && !v.focusId));
const newest = (a: Item, b: Item) => b.updatedAt - a.updatedAt || b.id.localeCompare(a.id);

// Build once per immutable snapshot. Never ask the current focus window or the habit cache
// for a historical total. Editing an entry, changing time zones or pausing won't move its day.
export function journal(book: Book) {
  const practices = current(book.get(practicesKey)).items.filter((v): v is Practice => v.kind === 'practice');
  const entries: Entry[] = [], weeks: Commitment[] = [], copies: Item[] = [];
  const focus = new Map<string, Entry>();
  const deleted = new Set<string>();
  for (const row of book.values()) {
    const page = current(row);
    if (page.copies) copies.push(...page.copies);
    for (const id of page.deletedIds) deleted.add(id);
    for (const v of page.items) {
      if (v.kind === 'week') weeks.push(v);
      if (v.kind !== 'entry') continue;
      if (v.focusId) {
        const prior = focus.get(v.focusId);
        if (prior && (!prior.pending || v.pending)) continue;
        focus.set(v.focusId, v);
      }
      if (!v.pending && (!v.withdrawn || hasWriting(v))) entries.push(v);
    }
  }
  entries.sort((a,b) => b.day.localeCompare(a.day) || b.createdAt - a.createdAt || b.id.localeCompare(a.id));
  weeks.sort((a,b) => b.week.localeCompare(a.week) || newest(a,b));
  const byPractice = new Map<string, Entry[]>();
  const habitFocus = new Set<string>();
  const also = new Map<string, Entry>();
  const habitKey = (v: Entry) => v.practiceId + '/' + v.day + '/' + v.habitId;
  for (const entry of entries) {
    if (entry.focusId && entry.habitId) habitFocus.add(habitKey(entry));
  }
  for (const v of entries) {
    if (deleted.has(v.id)) continue;
    if (!v.focusId && v.habitId && habitFocus.has(habitKey(v))) {
      // One habit tick is not a second session. Keep either note individually editable.
      also.set(habitKey(v), v);
      continue;
    }
    const list = byPractice.get(v.practiceId) ?? [];
    list.push(v);
    byPractice.set(v.practiceId, list);
  }
  const companion = new Map<string, Entry>();
  for (const v of entries) {
    if (!v.focusId || !v.habitId) continue;
    const extra = also.get(habitKey(v));
    if (extra) {
      companion.set(v.id, extra);
      also.delete(habitKey(v));
    }
  }
  const recent = (p: Practice) => byPractice.get(p.id)?.[0]?.createdAt ?? p.createdAt;
  practices.sort((a,b) => Number(!!a.state) - Number(!!b.state) || Number(!!b.pinned) - Number(!!a.pinned)
    || recent(b) - recent(a) || newest(a,b));
  const byId = new Map(practices.map(p => [p.id, p]));
  const scheduled = new Map<string, Commitment>();
  const promises = new Map<string, Commitment[]>();
  for (const w of weeks) {
    const p = byId.get(w.practiceId);
    if (!p || p.state) continue;
    if (w.plan) scheduled.set(w.id, w);
    if (w.link) {
      const key = linkKey(w.link);
      const list = promises.get(key) ?? [];
      list.push(w);
      promises.set(key, list);
    }
  }
  const links = new Map<string, { practice: Practice; since: number }>();
  for (const p of [...practices].sort(newest)) {
    if (p.link && !p.state && !links.has(linkKey(p.link))) links.set(linkKey(p.link), { practice: p, since: p.link.since });
  }
  const linkedKeys = new Set([...links.keys(), ...promises.keys(), ...[...scheduled.keys()].map(id => 'task:' + id)]);
  const reserved = [...focus.values()].some(v => v.pending);
  return { practices, byId, byPractice, focus, links, scheduled, promises, linkedKeys, reserved, weeks, copies, companion, deleted };
}
export type Journal = ReturnType<typeof journal>;

// The restore preview must count exactly what the branch would show. In
// particular, reservations, undone checks and companion notes aren't sessions.
export function fileSessionCount(values: Record<string, string>) {
  const book = new Map(Object.entries(values).filter(([key]) => isGrowthKey(key)).map(([key, raw]) =>
    [key, { revision: 0, pending: readPage(key, JSON.parse(raw)) }] as const));
  let total = 0;
  for (const list of journal(book).byPractice.values()) total += list.length;
  return total;
}

// A linked check or timer contains no directions for next time. Preserve the
// last thing the owner actually wrote, including a note attached to a paired check.
export function resumeFrom(log: Journal, rows: Entry[]) {
  for (const row of rows) {
    const companion = log.companion.get(row.id);
    if (row.next) return row;
    if (companion?.next) return companion;
    if (row.did) return row;
    if (companion?.did) return companion;
  }
  return rows[0];
}

export function currentWeek(weeks: Commitment[], today: string, anchor: string) {
  // A changed start-of-week setting never rekeys or duplicates an in-progress promise.
  return weeks.find(w => w.week === anchor) ?? weeks.find(w => inWeek(today, w.week));
}

export function comparison(rows: Entry[], unit?: string): [Entry, Entry] | undefined {
  if (rows.length < 2) return;
  const comparable = unit || rows.find(r => r.unit)?.unit;
  const measured = rows.filter(v => !!v.value && v.unit === comparable);
  if (measured.length > 1) return [measured[measured.length - 1], measured[0]];
  const writing = rows.filter(v => v.did || v.next);
  const pair = writing.length > 1 ? writing : rows;
  return [pair[pair.length - 1], pair[0]];
}

export function savePractice(book: Book, before: Practice | undefined, practice: Practice) {
  let next = book;
  for (const other of current(book.get(practicesKey)).items) {
    if (other.kind !== 'practice' || other.id === practice.id) continue;
    if (practice.pinned && other.pinned) next = update(next, other, { ...other, pinned: false, updatedAt: practice.updatedAt });
  }
  return update(next, before, practice);
}

export function duration(seconds: number) {
  if (seconds < 60) return seconds + '초';
  const mins = Math.floor(seconds / 60);
  return [mins >= 60 ? Math.floor(mins / 60) + '시간' : '', mins % 60 ? mins % 60 + '분' : '',
    seconds % 60 ? seconds % 60 + '초' : ''].filter(Boolean).join(' ');
}
export const dayLabel = (day: string, year = false) =>
  (year ? day.slice(0, 4) + '년 ' : '') + Number(day.slice(5, 7)) + '월 ' + Number(day.slice(8)) + '일';
export const measurement = (e: Entry) => e.unit && e.value
  ? e.value + (/^[가-힣°%]/.test(e.unit) ? '' : ' ') + e.unit : '';
export const entryLabel = (e: Entry) => e.did || measurement(e)
  || (e.next ? '다음엔 ' + e.next : '') || (e.focusId ? '집중' : e.habitId ? '습관 기록' : '연습');
