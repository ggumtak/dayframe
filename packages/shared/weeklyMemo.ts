import { parseRecordDate } from './recordDate.ts';

export type WeeklyMemo = { content: string; otherTexts?: string[] };
export type WeeklyMemos = Record<string, WeeklyMemo>;

// Never trim or cap a stored text. Only the visibility check ignores whitespace.
export function memoCopies(...sources: unknown[]): string[] {
  const copies = new Set<string>();
  for (const source of sources) {
    if (!Array.isArray(source)) continue;
    for (const text of source) if (typeof text === 'string' && text.length) copies.add(text);
  }
  return [...copies];
}

function memo(content: string, copies: string[]): WeeklyMemo {
  const otherTexts = copies.filter(text => text !== content);
  return otherTexts.length ? { content, otherTexts } : { content };
}

export function parseMemo(value: unknown): WeeklyMemo | null {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !('content' in value)
    || typeof value.content !== 'string') return null;
  return memo(value.content, memoCopies('otherTexts' in value ? value.otherTexts : []));
}

export function parseWeeklyMemo(week: string, value: unknown): WeeklyMemo | null {
  return parseRecordDate(week)?.getUTCDay() === 6 ? parseMemo(value) : null;
}

export function parseWeeklyMemos(raw: string): WeeklyMemos {
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return {}; }
  const map: WeeklyMemos = {};
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    for (const [week, value] of Object.entries(data)) {
      const entry = parseWeeklyMemo(week, value);
      if (entry) map[week] = entry;
    }
  }
  return map;
}

// A cleared field has explicit empty content. Missing or invalid rows cannot erase a week.
// Compare the main text independently: receiving a new copy isn't an edit to the main text.
export function mergeWeeklyMemo(local: WeeklyMemo, incoming: WeeklyMemo, base?: WeeklyMemo | null): WeeklyMemo {
  const content = local.content === base?.content ? incoming.content : local.content;
  const conflict = local.content !== incoming.content && incoming.content !== base?.content && local.content !== base?.content;
  return memo(content, memoCopies(local.otherTexts, incoming.otherTexts, base?.otherTexts, conflict ? [incoming.content] : []));
}

export function hydrateWeeklyMemos(stored: WeeklyMemos, current: WeeklyMemos): WeeklyMemos {
  const result = { ...stored };
  for (const [week, entry] of Object.entries(current)) {
    result[week] = stored[week] ? mergeWeeklyMemo(entry, stored[week]) : entry;
  }
  return result;
}

export function writeWeeklyMemo(map: WeeklyMemos, week: string, content: string, expected: string): WeeklyMemos {
  const prior = map[week];
  if (prior?.content === content || parseRecordDate(week)?.getUTCDay() !== 6) return map;
  // A sync can land between typing and autosave, or between an AI rewrite and undo.
  const next = prior ? mergeWeeklyMemo({ content }, prior, { content: expected }) : { content };
  return { ...map, [week]: next };
}

export function earlierMemos(map: WeeklyMemos, viewed: string, legacy: string, copies: string[]) {
  const weeks = Object.keys(map)
    .filter(week => week < viewed && (map[week].content.trim() || map[week].otherTexts?.some(text => text.trim())))
    .sort().reverse();
  const previous = memoCopies([legacy], copies).filter(text => text.trim());
  return { weeks, previous, count: weeks.length + (previous.length ? 1 : 0) };
}
