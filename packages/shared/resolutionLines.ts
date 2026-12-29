import { cleanFeedbackText } from './scheduleFeedback.ts';
import { parseRecordDate } from './recordDate.ts';

// 오늘의 한 줄: what an evening wrote about the 하루의 다짐, one synced row per day. A later format needs a new key: this
// one is merged by every version.
//
// A row is the set of its live edits. An edit never changes: writing over one makes a new edit that names all it came
// from, and an edit named that way (or cleared, `gone`) is dead for good. So merging two rows is a union of both sets:
// the order, a repeat or a wrong clock makes no difference, and nothing goes that was not written over by its own line.
export const resolutionLinesKey = 'dayframe-resolution-lines-v1';
/** What an assistant may write into one blank. What she types has no limit. */
export const MAX_LINE_CHARS = 200;

export interface LineWriting {
  /** The 다짐 it was written for. */
  resolutionId: string;
  /** "답장이 짧게 왔을", before 때. As typed: the screen tidies it (`lineText`). */
  situation: string;
  /** What I did, or when it was missed what I will do the next time. */
  action: string;
  kept: boolean;
}
export interface LineEdit extends LineWriting {
  /** Random, one for every save. */
  id: string;
  /** ISO instant. Only orders what is shown. */
  at: string;
  /** Every edit this one came from. */
  from?: string[];
  /** The earlier edit a blank is still from. Left out for one written in this edit. */
  since?: { situation?: string; action?: string };
}
export interface LineDay {
  edits: LineEdit[];
  /** Cleared edits, and what they came from. */
  gone?: string[];
}
export type ResolutionLines = Record<string, LineDay>;
/** A line as it is shown: one edit, or some that changed different blanks of the same line. */
export interface ResolutionLine extends LineEdit { ids: string[] }

const BLANKS = ['situation', 'action'] as const;
type Blank = typeof BLANKS[number];
const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const ids = (value: unknown) => Array.isArray(value) ? [...new Set(value.filter(isId))].sort() : [];
const isAt = (value: unknown): value is string => typeof value === 'string' && value.length === 24 && Number.isFinite(Date.parse(value));

/** Fields of a later version stay on the edit. */
function parseEdit(value: unknown): LineEdit[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const { from, since, ...row } = value as Record<string, unknown>;
  const { id, resolutionId, situation, action, at } = row;
  if (!isId(id) || typeof resolutionId !== 'string' || typeof situation !== 'string' || typeof action !== 'string' || !isAt(at)) return [];
  const parents = ids(from), earlier = since && typeof since === 'object' ? since as Record<string, unknown> : {};
  const kept = Object.fromEntries(BLANKS.flatMap(blank => isId(earlier[blank]) ? [[blank, earlier[blank]]] : []));
  return [{ ...row, id, resolutionId, situation, action, at, kept: row.kept !== false,
    ...(parents.length ? { from: parents } : {}), ...(Object.keys(kept).length ? { since: kept } : {}) }];
}

/** A line kept outside its day. */
export function readLine(value: unknown): ResolutionLine | null {
  const [edit] = parseEdit(value), own = edit && ids((value as Record<string, unknown>).ids);
  return own?.length ? { ...edit, ids: own } : null;
}

/** The one form of a row: dead edits left out, the rest by ID, `gone` only what no live edit names. */
function dayOf(edits: LineEdit[], dead: Set<string>): LineDay {
  const live = new Map<string, LineEdit>();
  for (const edit of edits) {
    const other = live.get(edit.id);
    // The same edit on both sides. A row changed by hand still ends the same everywhere.
    if (!dead.has(edit.id)) live.set(edit.id, other && JSON.stringify(other) > JSON.stringify(edit) ? other : edit);
  }
  const kept = [...live.values()].sort((a, b) => a.id < b.id ? -1 : 1), named = new Set(kept.flatMap(edit => edit.from ?? []));
  const gone = [...dead].filter(id => !named.has(id)).sort();
  return { edits: kept, ...(gone.length ? { gone } : {}) };
}
const deadOf = (row: LineDay) => [...row.gone ?? [], ...row.edits.flatMap(edit => edit.from ?? [])];

export function parseLineDay(day: string, value: unknown): LineDay | null {
  if (!parseRecordDate(day) || !value || typeof value !== 'object' || !('edits' in value) || !Array.isArray(value.edits)) return null;
  const edits = value.edits.flatMap(parseEdit), gone = 'gone' in value ? ids(value.gone) : [];
  return dayOf(edits, new Set(deadOf({ edits, gone })));
}

/** Whether all of a stored day can be read. One that can't must not pass for a day with less written on it. */
export const isLineDay = (day: string, value: unknown): boolean => {
  const { edits, gone } = (value ?? {}) as Partial<Record<keyof LineDay, unknown>>;
  const areIds = (list: unknown) => list === undefined || (Array.isArray(list) && list.every(isId));
  return !!parseRecordDate(day) && Array.isArray(edits) && areIds(gone) && edits.every(edit => parseEdit(edit).length && areIds(edit.from));
};

export function parseLines(value: unknown): ResolutionLines {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([day, raw]) => {
    const row = parseLineDay(day, raw);
    return row ? [[day, row]] : [];
  }));
}

export const mergeLineDays = (a: LineDay, b: LineDay): LineDay =>
  dayOf([...a.edits, ...b.edits], new Set([...deadOf(a), ...deadOf(b)]));

export function hydrateLines(stored: ResolutionLines, current: ResolutionLines): ResolutionLines {
  const result = { ...stored };
  for (const [day, row] of Object.entries(current)) result[day] = stored[day] ? mergeLineDays(stored[day], row) : row;
  return result;
}

export const hasWriting = (line: Pick<LineWriting, Blank> | null | undefined): boolean =>
  !!line && !!(line.situation.trim() || line.action.trim());
const sameBlank = (a: LineWriting, b: LineWriting, blank: Blank) => a[blank] === b[blank]
  // 나는 or 다음엔 belongs to the words after it.
  && (blank === 'situation' || a.kept === b.kept);
export const sameWriting = (a: LineWriting, b: LineWriting) =>
  a.resolutionId === b.resolutionId && BLANKS.every(blank => sameBlank(a, b, blank));

const writtenIn = (line: LineEdit, blank: Blank) => line.since?.[blank] ?? line.id;

/** One line when each blank was changed on one side only, seen from the edit both came from. */
function join(a: ResolutionLine, b: ResolutionLine): ResolutionLine | null {
  if (a.resolutionId !== b.resolutionId) return null;
  const pick = (blank: Blank) => {
    if (sameBlank(a, b, blank)) return a;
    const saw = !!a.from?.includes(writtenIn(b, blank)), seen = !!b.from?.includes(writtenIn(a, blank));
    return saw === seen ? null : saw ? a : b;
  };
  const situation = pick('situation'), action = pick('action');
  if (!situation || !action) return null;
  const line = { ...a, ...(b.at > a.at && b), situation: situation.situation, action: action.action, kept: action.kept,
    ids: ids([...a.ids, ...b.ids]), from: ids([...a.from ?? [], ...b.from ?? []]),
    since: { situation: writtenIn(situation, 'situation'), action: writtenIn(action, 'action') } };
  return hasWriting(line) ? line : null;
}

/** What a day says, the latest first. Usually one line; more when two phones wrote apart or for another 다짐. */
export function dayLines(row: LineDay | undefined): ResolutionLine[] {
  const shown: ResolutionLine[] = [];
  const byTime = [...row?.edits ?? []].filter(hasWriting).sort((a, b) => a.at === b.at ? (a.id < b.id ? 1 : -1) : a.at < b.at ? 1 : -1);
  for (const edit of byTime) {
    const line = { ...edit, ids: [edit.id] };
    const at = shown.findIndex(other => join(other, line));
    if (at < 0) shown.push(line);
    else shown[at] = join(shown[at], line)!;
  }
  return shown;
}

/**
 * One save. `before`: the line as it was when this writing began, null for a new one. When that line was changed meanwhile
 * both stay, as from two phones. Without words it is cleared.
 */
export function writeLine(map: ResolutionLines, day: string, before: ResolutionLine | null, writing: LineWriting, id: string, now = Date.now()): ResolutionLines {
  if (!parseRecordDate(day)) return map;
  const next = { resolutionId: before?.resolutionId ?? writing.resolutionId, kept: writing.kept,
    // Only what the server refuses and no one types is taken out.
    situation: cleanFeedbackText(writing.situation), action: cleanFeedbackText(writing.action) };
  if (before ? sameWriting(before, next) : !hasWriting(next)) return map;
  const row = map[day] ?? { edits: [] }, dead = new Set(deadOf(row));
  const { ids: own = [], from: older = [], since: _since, ...rest } = before ?? {};
  const from = ids([...own, ...older]);
  from.forEach(old => dead.add(old));
  if (!hasWriting(next)) return { ...map, [day]: dayOf(row.edits, dead) };
  const since = before && Object.fromEntries(BLANKS.flatMap(blank => sameBlank(before, next, blank) ? [[blank, writtenIn(before, blank)]] : []));
  const edit: LineEdit = { ...rest, ...next, id, at: new Date(now).toISOString(), ...(from.length ? { from } : {}),
    ...(since && Object.keys(since).length ? { since } : {}) };
  return { ...map, [day]: dayOf([...row.edits, edit], dead) };
}

/** The line that is or came from `id`. */
export const lineFrom = (lines: readonly ResolutionLine[], id: string): ResolutionLine | undefined =>
  lines.find(line => line.ids.includes(id)) ?? lines.find(line => line.from?.includes(id));

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
/** "답장이 짧게 왔을 때, 나는 하던 일을 계속했다." Either blank alone is a line too. A 때 or 나는 she typed herself is not doubled. */
export function lineText({ situation, action, kept }: Pick<LineWriting, 'situation' | 'action' | 'kept'>): string {
  const when = oneLine(situation).replace(/,$/, ''), did = oneLine(action), lead = kept ? '나는' : '다음엔';
  const first = when && !when.endsWith('때') ? when + ' 때' : when;
  const second = did && did !== lead && !did.startsWith(lead + ' ') ? lead + ' ' + did : did;
  return first && second ? first + ', ' + second : first || second;
}

const snapshot = ({ id, resolutionId, situation, action, kept, at }: LineEdit): LineEdit => ({ id, resolutionId, situation, action, kept, at });

/**
 * From a backup file: never replaces, clears or drops a line here or on the server. An empty blank of the same line is
 * filled, and other writing stands beside it as a new edit that came from none. The names it gives are the same for the
 * same file, so restoring twice adds nothing.
 */
export function importLineDay(here: LineDay, file: LineDay): LineDay {
  let row = here;
  for (const theirs of dayLines(file)) {
    const own = dayLines(row).find(line => line.resolutionId === theirs.resolutionId
      && BLANKS.some(blank => line[blank].trim() && sameBlank(line, theirs, blank))
      && BLANKS.every(blank => !line[blank].trim() || !theirs[blank].trim() || sameBlank(line, theirs, blank)));
    if (!own) {
      row = mergeLineDays(row, { edits: [{ ...snapshot(theirs), id: 'file-' + theirs.id }] });
      continue;
    }
    const filled = { ...own, situation: own.situation.trim() ? own.situation : theirs.situation,
      ...(!own.action.trim() && theirs.action.trim() && { action: theirs.action, kept: theirs.kept }) };
    row = writeLine({ '2000-01-01': row }, '2000-01-01', own, filled, 'file-' + theirs.id + '-' + own.id, Date.parse(own.at))['2000-01-01'];
  }
  return row;
}

/** What a backup file holds: what the written days say, not how they came about. */
export function cleanLines(value: unknown): ResolutionLines {
  return Object.fromEntries(Object.entries(parseLines(value)).flatMap(([day, row]) => {
    const edits = dayLines(row).map(snapshot);
    return edits.length ? [[day, dayOf(edits, new Set())]] : [];
  }));
}

/** What was written for one 다짐 from `first` to `last`, oldest first; all of it without them. */
export function linesOf(map: ResolutionLines, resolutionId: string, first = '', last = '9'): { day: string; line: ResolutionLine }[] {
  return Object.keys(map).filter(day => day >= first && day <= last).sort()
    .flatMap(day => dayLines(map[day]).filter(line => line.resolutionId === resolutionId).map(line => ({ day, line })));
}
