import { mergeWeeklyMemo, parseMemo, type WeeklyMemo } from './weeklyMemo.ts';
import { parseRecordDate } from './recordDate.ts';

// A short note per day on how the schedule went. The same shape, explicit empty text and three-way
// comparison as the weekly memo. A later format needs a new key: this one is merged by every version.
export type ScheduleFeedback = WeeklyMemo;
export type ScheduleFeedbacks = Record<string, ScheduleFeedback>;

export const feedbackDomain = 'dayframe-schedule-feedback-v1';
export const feedbackKey = (date: string) => feedbackDomain + '/' + date;
/** Unicode code points, which is also what a JSON Schema maxLength counts. */
export const feedbackLimit = 2000;
export const maxFeedbackCopies = 5;
/** Postgres JSON refuses a NUL, and an unpaired surrogate is never a character she typed. */
export const invalidFeedbackUnit = /[\u0000\uD800-\uDFFF]/u;
export const feedbackLength = (text: string) => /[\uD800-\uDBFF]/.test(text) ? [...text].length : text.length;

export function validFeedbackText(text: unknown): text is string {
  return typeof text === 'string' && text.length <= feedbackLimit * 2 && !invalidFeedbackUnit.test(text)
    && feedbackLength(text) <= feedbackLimit;
}

export function parseFeedback(date: string, value: unknown): ScheduleFeedback | null {
  return parseRecordDate(date) ? parseMemo(value) : null;
}

export function parseFeedbacks(value: unknown): ScheduleFeedbacks {
  const map: ScheduleFeedbacks = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return map;
  for (const [date, raw] of Object.entries(value)) {
    const entry = parseFeedback(date, raw);
    if (entry) map[date] = entry;
  }
  return map;
}

function withCopies(content: string, copies: readonly string[]): ScheduleFeedback {
  const otherTexts = copies.filter(text => text.trim() && text !== content).slice(-maxFeedbackCopies);
  return otherTexts.length ? { content, otherTexts } : { content };
}

/**
 * The weekly memo's comparison, with two differences: a copy one side restored or removed stays resolved, and only
 * the newest few are kept. A day without an acknowledged row started out empty, so an untouched empty field never
 * hides another device's text.
 */
export function mergeFeedback(local: ScheduleFeedback, incoming: ScheduleFeedback, base?: ScheduleFeedback | null): ScheduleFeedback {
  const resolved = (side: ScheduleFeedback, other: ScheduleFeedback) => side.otherTexts?.filter(text =>
    !base?.otherTexts?.includes(text) || other.otherTexts?.includes(text));
  const merged = mergeWeeklyMemo(
    { content: local.content, otherTexts: resolved(local, incoming) },
    { content: incoming.content, otherTexts: resolved(incoming, local) },
    { content: base?.content ?? '' },
  );
  return withCopies(merged.content, merged.otherTexts ?? []);
}

/** Adds text beside `entry`, giving way to the copies already there when they are at the limit. */
export function addFeedbackCopies(entry: ScheduleFeedback, texts: readonly string[]): ScheduleFeedback {
  const kept = entry.otherTexts ?? [];
  const added = [...new Set(texts)].filter(text => text.trim() && text !== entry.content && !kept.includes(text));
  return added.length && kept.length < maxFeedbackCopies ? withCopies(entry.content, [...added, ...kept]) : entry;
}

/** `expected` is the text the writer saw. Anything else stored meanwhile is kept as a copy. */
export function replaceFeedback(prior: ScheduleFeedback | undefined, content: string, expected: string): ScheduleFeedback {
  if (!validFeedbackText(content)) throw new Error('Invalid schedule feedback');
  return prior ? mergeFeedback({ content }, prior, { content: expected }) : { content };
}

export function writeFeedback(map: ScheduleFeedbacks, date: string, content: string, expected: string): ScheduleFeedbacks {
  const prior = map[date];
  if ((prior?.content ?? '') === content || !parseRecordDate(date)) return map;
  return { ...map, [date]: replaceFeedback(prior, content, expected) };
}

/** Restoring keeps the text it replaces as a copy. Discarding never touches the main text. */
export function resolveFeedbackCopy(map: ScheduleFeedbacks, date: string, copy: string, restore: boolean): ScheduleFeedbacks {
  const prior = map[date];
  if (!prior?.otherTexts?.includes(copy)) return map;
  const others = prior.otherTexts.filter(text => text !== copy);
  return { ...map, [date]: restore ? withCopies(copy, [...others, prior.content]) : withCopies(prior.content, others) };
}

export function hydrateFeedbacks(stored: ScheduleFeedbacks, current: ScheduleFeedbacks): ScheduleFeedbacks {
  const result = { ...stored };
  for (const [date, entry] of Object.entries(current)) result[date] = stored[date] ? mergeFeedback(entry, stored[date]) : entry;
  return result;
}

/** What a backup file may hold: written days only, never a cleared one, and nothing the server would refuse. */
export function cleanFeedbacks(value: unknown): ScheduleFeedbacks {
  return Object.fromEntries(Object.entries(parseFeedbacks(value)).flatMap(([date, { content, otherTexts = [] }]) => {
    const entry = withCopies(validFeedbackText(content) ? content : '', otherTexts.filter(validFeedbackText));
    return entry.content.trim() || entry.otherTexts ? [[date, entry]] : [];
  }));
}

/** What a device last submitted for a day without hearing whether the server took it. */
export type SentFeedback = { revision: number; value: ScheduleFeedback };
/** Marks text from a backup file. It was never compared with the server, so any row found there is ahead of it. */
export const importedFeedback = -1;

/**
 * Merge a server row, allowing for a submission whose reply was lost. If that submission is what the server holds,
 * it is the common version. If the row right after it is something else, it was refused. Later rows can have followed
 * an accepted one: compare with the submission, so a later change or clear elsewhere stands, but keep its text as a
 * copy because it could also have been refused.
 */
export function receiveFeedback(local: ScheduleFeedback, row: { revision: number; value: ScheduleFeedback },
  base: ScheduleFeedback | null, sent?: SentFeedback): ScheduleFeedback {
  if (!sent) return mergeFeedback(local, row.value, base);
  if (sent.value.content === row.value.content) return mergeFeedback(local, row.value, sent.value);
  if (row.revision < sent.revision + 2) return mergeFeedback(local, row.value, base);
  const merged = mergeFeedback(local, row.value, { content: sent.value.content });
  return local.content === sent.value.content ? addFeedbackCopies(merged, [local.content]) : merged;
}
