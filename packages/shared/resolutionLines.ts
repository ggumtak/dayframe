import { cleanFeedbackText } from './scheduleFeedback.ts';
import { parseRecordDate } from './recordDate.ts';

// 오늘의 한 줄: one line a day about the 하루의 다짐, one synced row per day. A later format needs a new key: this one
// is merged by every version. Clearing writes empty texts, because a missing row is never a deletion.
export const resolutionLinesKey = 'dayframe-resolution-lines-v1';
export const MAX_LINE_CHARS = 200;

export interface ResolutionLine {
  /** The 다짐 it was written for. */
  resolutionId: string;
  /** "답장이 짧게 왔을", before 때. */
  situation: string;
  /** What I did, or when it was missed what I will do the next time. */
  action: string;
  kept: boolean;
  /** ISO instant of this version. */
  at: string;
  /** `at` of the versions this one was made from, newest first. */
  from?: string[];
}
export type ResolutionLines = Record<string, ResolutionLine>;
export type LineWriting = Pick<ResolutionLine, 'resolutionId' | 'situation' | 'action' | 'kept'>;

const MAX_FROM = 20;
const isAt = (value: unknown): value is string => typeof value === 'string' && value.length === 24 && Number.isFinite(Date.parse(value));

/** Fields of a later version stay on the row. */
export function parseLine(day: string, value: unknown): ResolutionLine | null {
  if (!parseRecordDate(day) || !value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const { resolutionId, situation, action, at } = row;
  if (typeof resolutionId !== 'string' || typeof situation !== 'string' || typeof action !== 'string' || !isAt(at)) return null;
  const { from, ...rest } = row;
  const kept = Array.isArray(from) ? from.filter(isAt).slice(0, MAX_FROM) : [];
  return { ...rest, resolutionId, situation, action, at, kept: row.kept !== false, ...(kept.length ? { from: kept } : {}) };
}

export function parseLines(value: unknown): ResolutionLines {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([day, raw]) => {
    const line = parseLine(day, raw);
    return line ? [[day, line]] : [];
  }));
}

export const hasWriting = (line: Pick<ResolutionLine, 'situation' | 'action'> | null | undefined): boolean =>
  !!line && !!(line.situation.trim() || line.action.trim());

/** One line without the words the screen itself adds around the blanks. */
export function cleanBlank(blank: 'situation' | 'action', text: string): string {
  const line = cleanFeedbackText(text).replace(/\s+/g, ' ').trim();
  return blank === 'situation' ? line.replace(/\s때\s?,?$/, '') : line.replace(/^(다음엔|나는) (?=.)/, '');
}

/** "답장이 짧게 왔을 때, 나는 하던 일을 계속했다." Either blank alone is a line too. */
export function lineText({ situation, action, kept }: Pick<ResolutionLine, 'situation' | 'action' | 'kept'>): string {
  const when = situation.trim() && situation.trim() + ' 때';
  const did = action.trim() && (kept ? '나는 ' : '다음엔 ') + action.trim();
  return when && did ? when + ', ' + did : when || did;
}

const sameWriting = (a: LineWriting, b: LineWriting) =>
  a.resolutionId === b.resolutionId && a.situation === b.situation && a.action === b.action && a.kept === b.kept;
const after = (ats: string[], now = 0) => new Date(Math.max(now, ...ats.map(at => Date.parse(at) + 1))).toISOString();

export function writeLine(map: ResolutionLines, day: string, writing: LineWriting, now = Date.now()): ResolutionLines {
  if (!parseRecordDate(day)) return map;
  const { resolutionId, kept } = writing, prior = map[day];
  const next = { resolutionId, kept, situation: cleanBlank('situation', writing.situation), action: cleanBlank('action', writing.action) };
  if (prior ? sameWriting(prior, next) : !hasWriting(next)) return map;
  return { ...map, [day]: { ...prior, ...next, at: after(prior ? [prior.at] : [], now),
    ...(prior && { from: [prior.at, ...prior.from ?? []].slice(0, MAX_FROM) }) } };
}

/**
 * The same result on both devices. A version made from the other one replaces it. Two lines written apart become one,
 * the later first, so neither is lost and she can shorten it herself.
 */
export function mergeLines(local: ResolutionLine, incoming: ResolutionLine, base?: ResolutionLine | null): ResolutionLine {
  const [late, early] = local.at > incoming.at || (local.at === incoming.at && JSON.stringify(local) >= JSON.stringify(incoming))
    ? [local, incoming] : [incoming, local];
  if (sameWriting(local, incoming) || late.from?.includes(early.at)) return late;
  if (early.from?.includes(late.at)) return early;
  if (base?.at === incoming.at) return local;
  if (base?.at === local.at) return incoming;
  if (!hasWriting(early)) return late;
  if (!hasWriting(late)) return early;
  const both = late.action.trim() ? { action: late.action.trim() + ' / ' + lineText(early) }
    : { situation: lineText(early) + ' / ' + late.situation.trim() };
  return { ...late, ...both, at: after([late.at]),
    from: [late.at, early.at, ...late.from ?? [], ...early.from ?? []].slice(0, MAX_FROM) };
}

export function hydrateLines(stored: ResolutionLines, current: ResolutionLines): ResolutionLines {
  const result = { ...stored };
  for (const [day, line] of Object.entries(current)) result[day] = stored[day] ? mergeLines(line, stored[day]) : line;
  return result;
}

/** A backup file never brings back a line cleared here. */
export const importLine = (here: ResolutionLine, file: ResolutionLine) => hasWriting(here) ? mergeLines(here, file) : here;

/** What a backup file may hold: written days only, and nothing the server would refuse. */
export function cleanLines(value: unknown): ResolutionLines {
  return Object.fromEntries(Object.entries(parseLines(value)).filter(([, line]) => hasWriting(line)).map(([day, line]) => {
    const { resolutionId, situation, action, kept, at, from } = line;
    return [day, { resolutionId: cleanFeedbackText(resolutionId), situation: cleanFeedbackText(situation),
      action: cleanFeedbackText(action), kept, at, ...(from && { from }) }];
  }));
}

/** The written days from `first` to `last`, oldest first; all of them without a range. */
export function linesOf(map: ResolutionLines, resolutionId: string, first = '', last = '9999'): { day: string; line: ResolutionLine }[] {
  return Object.keys(map).filter(day => day >= first && day <= last && map[day].resolutionId === resolutionId && hasWriting(map[day]))
    .sort().map(day => ({ day, line: map[day] }));
}
