import { Temporal } from '@js-temporal/polyfill';

import type { BucketWish } from '../bucket/list.ts';
import type { DiaryMap, MistakeStoreState } from '../diary/model.ts';
import { type RewriteMap, savedRewrites } from '../diary/rewrite.ts';
import type { WeeklyMemos } from '../diary/weeklyMemo.ts';
import type { Journal } from '../growth/journal.ts';
import { type Insight, INSIGHT_KIND_LABEL } from '../insights/model.ts';
import type { ReadingBookPage } from '../reading/model.ts';
import { type Entry, exerciseInfo } from '../../../../../packages/shared/workout.ts';
import type { SessionLog } from '../../../../../packages/shared/workoutProgram.ts';
import { type NotePage, noteTime } from '../../../../../packages/shared/notes.ts';

/** In the order the results are shown. */
export const RECORD_KINDS = ['thought', 'rewrite', 'mistake', 'insight', 'bucket', 'note', 'growth', 'reading', 'workout'] as const;
export type RecordKind = typeof RECORD_KINDS[number];
export type RecordTarget = { pathname: '/diary' | '/note' | '/growth' | '/reading' | '/workout'; params: Record<string, string> };

/** One record as the search shows it. `when` is a day, or the instant it was written. */
export type RecordItem = {
  kind: RecordKind; id: string; when?: string | number; note?: string; title?: string; text: string;
  /** Searched too, and shown only when the words are found nowhere else. */
  more?: string;
  to: RecordTarget;
  /** Made once when the records are read: typing only compares. */
  hay: string;
};
type Raw = Omit<RecordItem, 'kind' | 'hay'>;
const lower = (text: string) => text.normalize('NFC').toLowerCase();
const items = (kind: RecordKind, rows: Raw[]): RecordItem[] => rows.map(row =>
  ({ ...row, kind, hay: lower([row.title, row.text, row.more].filter(Boolean).join('\n')) }));
const diary = (params: Record<string, string>): RecordTarget => ({ pathname: '/diary', params });
const written = (texts: (string | null | undefined)[]) => texts.filter((text): text is string => !!text?.trim());

/** `other`: what the app calls the copies kept beside a day that two devices changed. */
export const thoughtItems = (map: DiaryMap, other: string) => items('thought', Object.values(map).sort((a, b) => b.date.localeCompare(a.date)).flatMap(entry => {
  const row = { when: entry.date, to: diary({ section: 'thought', date: entry.date }) };
  return [
    ...(entry.content.trim() ? [{ ...row, id: entry.date, text: entry.content, more: entry.promptUsed ?? undefined }] : []),
    ...written(entry.otherTexts ?? []).map((text, i) => ({ ...row, id: entry.date + '/' + i, note: other, text })),
  ];
}));

/** 우정잉 일기 gives only what its own list of saved writing shows. Never an original or a draft. */
export const rewriteItems = (map: RewriteMap) => items('rewrite', savedRewrites(map).map(({ date, content, id }) => ({
  id: date + '/' + (id ?? ''), when: date, text: content, to: diary({ section: 'rewrite', date, item: id ?? 'legacy' }),
})));

export function mistakeItems(store: MistakeStoreState, memos: WeeklyMemos, names: { memo: string; promise: string }) {
  const rows: Raw[] = store.entries.map(entry => ({
    id: entry.id, when: entry.date, text: [...new Set(written([entry.rawText, entry.aiSummary, entry.fixPlan]))].join('\n'),
    more: entry.aiCategory ?? undefined, to: diary({ section: 'mistake', week: entry.weekSaturday, item: entry.id }),
  }));
  for (const [week, memo] of Object.entries(memos)) {
    written([memo.content, ...memo.otherTexts ?? []]).forEach((text, i) => rows.push({ id: week + '/memo/' + i, when: week,
      note: names.memo, text, to: diary({ section: 'mistake', week, item: 'memo' }) }));
  }
  for (const [week, review] of Object.entries(store.reviews)) {
    if (review.weeklyCommitment.trim()) rows.push({ id: week + '/promise', when: week, note: names.promise, text: review.weeklyCommitment,
      to: diary({ section: 'mistake', week, item: 'promise' }) });
  }
  return items('mistake', rows.sort((a, b) => String(b.when).localeCompare(String(a.when))));
}

export const insightItems = (list: readonly Insight[]) => items('insight', [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(row => ({
  id: row.id, when: Date.parse(row.createdAt), note: INSIGHT_KIND_LABEL[row.kind], text: row.text, more: written([row.moment, row.meaning]).join('\n') || undefined,
  to: diary({ section: 'insight', item: row.id }),
})));

export const bucketItems = (wishes: readonly BucketWish[]) => items('bucket', wishes.map(row => ({
  id: row.id, text: row.title, to: diary({ section: 'bucket', wish: row.id }),
})));

export const noteItems = (pages: readonly NotePage[]) => items('note', pages.map(page => ({
  id: page.id, when: noteTime(page), title: page.title.value.trim(), text: page.text.value, more: page.book.value?.title,
  to: { pathname: '/note' as const, params: { id: page.id } },
})));

export const growthItems = (log: Journal) => items('growth', log.practices.flatMap(practice => [
  { id: practice.id, title: practice.name, text: practice.goal ?? '', to: { pathname: '/growth' as const, params: { practice: practice.id } } },
  ...(log.byPractice.get(practice.id) ?? []).filter(entry => entry.did || entry.next).map(entry => ({
    id: entry.id, when: entry.day, note: practice.name, text: written([entry.did, entry.next]).join('\n'),
    to: { pathname: '/growth' as const, params: { practice: practice.id, entry: entry.id } },
  })),
]));

export const readingItems = (books: Iterable<ReadingBookPage>) => items('reading', [...books].filter(page => page.shelf.head.value !== 'removed').map(page => {
  const { title, author } = page.edition.head.value;
  return { id: page.id, title, text: author ?? '', to: { pathname: '/reading' as const, params: { book: page.id } } };
}));

/** 한 줄 메모 of every finished workout, with the exercise it was written on. */
export function workoutItems(logs: readonly Entry[], programs: readonly SessionLog[]) {
  const rows: (Raw & { when: number })[] = [];
  const add = (session: { id: string; name: string; start: number }, place: string, name: string, memo?: string) => {
    if (memo?.trim()) rows.push({ id: session.id + '/' + place, when: session.start, note: session.name, title: name, text: memo,
      to: { pathname: '/workout', params: { session: session.id } } });
  };
  for (const log of logs) log.blocks.forEach((block, i) => block.forEach(([label], j) => {
    const { name, memo } = exerciseInfo(label);
    add(log, i + '/' + j, name, memo);
  }));
  for (const log of programs) log.blocks.forEach((block, i) => block.forEach((exercise, j) => add(log, i + '/' + j, exercise.name, exercise.memo)));
  return items('workout', rows.sort((a, b) => b.when - a.when));
}

/** The day a record belongs to. A damaged date gives none: the writing is still found and shown, only without its date. */
export function recordDay(when: string | number, zone: string): Temporal.PlainDate | null {
  try {
    return typeof when === 'string' ? Temporal.PlainDate.from(when)
      : Temporal.Instant.fromEpochMilliseconds(when).toZonedDateTimeISO(zone).toPlainDate();
  } catch { return null; }
}

export const recordWords = (query: string) => [...new Set(lower(query).split(/\s+/).filter(Boolean))];
export const findRecords = (rows: readonly RecordItem[], words: readonly string[]) =>
  words.length ? rows.filter(row => words.every(word => row.hay.includes(word))) : [];

/** What a result shows under its first line: the writing, or the part that only the words lead to. */
export function shownText(row: RecordItem, words: readonly string[]) {
  const seen = lower((row.title ?? '') + '\n' + row.text);
  return row.more && !words.every(word => seen.includes(word)) ? row.more : row.text;
}

/** One line around the first match, cut into plain and marked pieces. */
export function recordSnippet(text: string, words: readonly string[], room = 120): { text: string; hit: boolean }[] {
  // Only the part around the match is tidied: a long note is not rewritten for every row.
  const all = text.toLowerCase();
  const first = Math.min(...words.map(word => all.indexOf(word)).filter(at => at >= 0));
  const from = Number.isFinite(first) && first > 40 ? first - 24 : 0;
  const line = (from ? '…' : '') + text.slice(from, from + room).replace(/\s+/g, ' ').trim() + (from + room < text.length ? '…' : '');
  const flat = line.toLowerCase(), pieces: { text: string; hit: boolean }[] = [];
  // A few letters change length in lower case, and the places no longer match.
  if (flat.length !== line.length) return [{ text: line, hit: false }];
  let at = 0;
  while (at < line.length) {
    let next = -1, size = 0;
    for (const word of words) {
      const i = flat.indexOf(word, at);
      if (i >= 0 && (next < 0 || i < next || (i === next && word.length > size))) { next = i; size = word.length; }
    }
    if (next < 0) break;
    if (next > at) pieces.push({ text: line.slice(at, next), hit: false });
    pieces.push({ text: line.slice(next, next + size), hit: true });
    at = next + size;
  }
  if (at < line.length) pieces.push({ text: line.slice(at), hit: false });
  return pieces;
}
