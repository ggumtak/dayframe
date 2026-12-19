import {
  allDayKinds, EMPTY_DAY_TYPE_STATE, habitDaysList, hiddenBuiltinOptions, normalizeHabitDays,
  parseDayTypeState, weekdayKind, withRemovedDayKind, type DayTypeState, type HabitDays,
} from './dayTypes.ts';

export const dayKeys = ['dayframe-day-type-v1', 'dayframe-habit-meta-v1', 'dayframe-day-previous-v1'] as const;
export type DayMeta = Record<string, { days?: HabitDays; priority?: number }>;
export type DayData = { calendar: DayTypeState; meta: DayMeta };
export type DayHabit = { id: string; name: string; archived?: boolean };
export type Removal = { source: string; target?: string };
type Snapshot = { calendar: DayTypeState; assignments: Record<string, HabitDays> };
type Frame = { before: Snapshot; changes: Removal[] };
type History = { version: 1; frames: Frame[] };
export type DayRow = { revision: number; payload: unknown } | undefined;

export class DayError extends Error {}
function check(ok: unknown, message = 'Unsupported day or habit record. Do not overwrite.'): asserts ok {
  if (!ok) throw new DayError(message);
}
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

// Postgres jsonb can reorder keys. Array order (including custom type order) is significant.
export function equalData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => equalData(x, b[i]));
  return object(a) && object(b) && Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(k => Object.hasOwn(b, k) && equalData(a[k], b[k]));
}

function readCalendar(raw: unknown) {
  if (raw == null) return EMPTY_DAY_TYPE_STATE;
  check(object(raw));
  const parsed = parseDayTypeState(JSON.stringify(raw));
  // Allow missing legacy fields but never silently discard unknown fields or bad links on save.
  check(equalData({ ...EMPTY_DAY_TYPE_STATE, hiddenBuiltins: [], ...raw }, { hiddenBuiltins: [], ...parsed }));
  for (const date of Object.keys(parsed.kinds)) {
    check(/^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date));
  }
  return parsed;
}

function validDays(value: unknown) {
  const id = (v: unknown) => typeof v === 'string' && !!v && v.trim() === v;
  return id(value) || (Array.isArray(value) && value.every(id) && new Set(value).size === value.length);
}

export function readDayData(calendar: unknown, meta: unknown): DayData {
  const entries = meta ?? {};
  check(object(entries));
  for (const item of Object.values(entries)) {
    check(object(item) && (item.days === undefined || validDays(item.days)));
  }
  return { calendar: readCalendar(calendar), meta: entries as DayMeta };
}

function snapshot({ calendar, meta }: DayData): Snapshot {
  const assignments = Object.fromEntries(Object.entries(meta).filter(([, m]) => m.days !== undefined)
    .map(([id, m]) => [id, m.days]));
  // Automatic freeze markers belong to the log engine. Never roll those back.
  return { calendar: { ...calendar, auto: [] }, assignments };
}

export function sameAssignments(a: DayData, b: DayData) {
  return equalData(snapshot(a), snapshot(b));
}

function readHistory(value: unknown): History {
  if (value == null) return { version: 1, frames: [] };
  check(object(value) && value.version === 1 && Array.isArray(value.frames) && value.frames.length <= 14);
  for (const frame of value.frames) {
    check(object(frame) && object(frame.before) && object(frame.before.calendar) && object(frame.before.assignments));
    check(equalData(readCalendar(frame.before.calendar), frame.before.calendar));
    check(Object.values(frame.before.assignments).every(validDays));
    check(Array.isArray(frame.changes) && frame.changes.length && frame.changes.every(c => object(c) &&
      typeof c.source === 'string' && (c.target === undefined || typeof c.target === 'string')));
  }
  check(Object.keys(value).length === 2 && value.frames.every(frame =>
    Object.keys(frame).length === 2 && Object.keys(frame.before).length === 2 &&
    frame.changes.every((c: Removal) => Object.keys(c).every(k => k === 'source' || k === 'target'))));
  return value as History;
}

export function dayView({ calendar: c, meta }: DayData, habits: readonly DayHabit[]) {
  const active = allDayKinds(c.custom, c.hiddenBuiltins);
  const activeIds = new Set(active.map(t => t.id));
  const hidden = hiddenBuiltinOptions(c.hiddenBuiltins);
  const weekdays = Array.from({ length: 7 }, (_, i) => weekdayKind(i + 1, c.week, c.custom, c.hiddenBuiltins));
  const known = new Map(habits.map(h => [h.id, h]));
  const entries = [...new Set([...known.keys(), ...Object.keys(meta)])].map(id => {
    const h = known.get(id);
    const days = habitDaysList(meta[id]?.days);
    const priority = meta[id]?.priority;
    return {
      id, name: h?.name ?? null, status: !h ? 'missing' : h.archived ? 'archived' : 'active',
      priority: priority && [1, 2, 3, 4].includes(priority) ? priority : 4,
      days, orphaned: days.filter(k => !activeIds.has(k)),
    };
  });
  const types = active.map(({ id, label, builtin }) => ({
    id, label, builtin,
    weekdays: weekdays.flatMap((k, i) => k === id ? [i + 1] : []),
    dates: [] as string[], habits: [] as typeof entries,
  }));
  const byId = new Map(types.map(t => [t.id, t]));
  for (const [date, id] of Object.entries(c.kinds)) byId.get(id)?.dates.push(date);
  for (const t of types) t.dates.sort();
  for (const habit of entries) for (const id of habit.days) byId.get(id)?.habits.push(habit);
  return { types, hidden, habits: entries };
}

export function changeDays(data: DayData, habits: readonly DayHabit[], changes: Removal[]) {
  const { types } = dayView(data, habits);
  const sources = new Set(changes.map(c => c.source));
  check(sources.size && sources.size === changes.length, 'Specify each source once.');
  const results = changes.map(({ source, target }) => {
    const from = types.find(t => t.id === source);
    const to = types.find(t => t.id === target);
    check(from && (target === undefined || (to && !sources.has(to.id))), 'Use active IDs and a surviving target.');
    const { dates, weekdays, habits } = from;
    check(to || !(dates.length || weekdays.length || habits.length),
      'Type in use. Merge or reassign first. ' + describeMove({ dates, weekdays, habits }));
    return { source, name: from.label, builtin: from.builtin, target: to?.id ?? null, targetName: to?.label ?? null,
      counts: { habits: habits.length, dates: dates.length, weekdays: weekdays.length }, habits, dates, weekdays };
  });
  const replacements = new Map(changes.map(c => [c.source, c.target]));
  const replace = (id: string) => replacements.get(id) ?? id;
  const meta = { ...data.meta };
  for (const [id, item] of Object.entries(meta)) {
    const list = habitDaysList(item.days);
    if (list.some(k => sources.has(k))) meta[id] = { ...item, days: normalizeHabitDays(list.map(replace)) };
  }
  // Resolve the old implicit week BEFORE hiding built-ins or removing the first custom fallback.
  const calendar = changes.reduce((c, op) => withRemovedDayKind(c, op.source), data.calendar);
  for (const { target, dates, weekdays } of results) {
    if (!target) continue;
    for (const date of dates) calendar.kinds[date] = target;
    for (const weekday of weekdays) calendar.week[weekday] = target;
  }
  return { data: { calendar, meta }, results };
}

export function describeMove(x: { habits: ReturnType<typeof dayView>['habits']; dates: string[]; weekdays: number[] }) {
  const names = x.habits.slice(0, 20).map(h => (h.name ?? h.id) + (h.status === 'archived' ? '(보관)' : h.status === 'missing' ? '(연결 없음)' : ''));
  return ['습관 ' + x.habits.length + '개', names.join(', '), x.habits.length > names.length ? '외 ' + (x.habits.length - names.length) + '개' : '', '날짜 ' + x.dates.length + '개',
    '기본 요일 ' + x.weekdays.length + '개', x.weekdays.map(d => '월화수목금토일'[d - 1]).join('·')].filter(Boolean).join(' · ');
}

export function dayTransaction(rows: DayRow[], habits: readonly DayHabit[], changes: Removal[] | 'undo') {
  check(rows.length === dayKeys.length);
  const current = readDayData(rows[0]?.payload, rows[1]?.payload);
  const history = readHistory(rows[2]?.payload);
  const frames = [...history.frames];
  let next: ReturnType<typeof changeDays>;
  if (changes === 'undo') {
    const frame = frames.pop();
    check(frame, 'No previous day types.');
    const { calendar, assignments } = frame.before;
    const meta = { ...current.meta };
    for (const [id, item] of Object.entries(meta)) {
      const copy = { ...item };
      delete copy.days;
      if (Object.hasOwn(assignments, id)) copy.days = assignments[id];
      meta[id] = copy;
    }
    check(Object.keys(assignments).every(id => Object.hasOwn(meta, id)), 'Habit removed.');
    const original = { calendar: { ...calendar, auto: current.calendar.auto }, meta };
    const replay = changeDays(original, habits, frame.changes);
    check(sameAssignments(replay.data, current), 'Assignments changed. Do not overwrite.');
    next = { data: original, results: replay.results };
  } else {
    next = changeDays(current, habits, changes);
    frames.push({ before: snapshot(current), changes });
  }
  const backup = { version: 1, frames: frames.slice(-14) };
  // Refuse an oversized backup before it can break sync on older phones.
  if (changes !== 'undo') check(JSON.stringify(backup).length <= 400_000, 'Day recovery record too large. No changes saved.');
  const values = [next.data.calendar, next.data.meta, backup];
  return { results: next.results, updates: dayKeys.map((key, i) => ({ key, revision: rows[i]?.revision ?? 0, value: values[i] })) };
}
