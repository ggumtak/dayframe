import { Temporal } from '@js-temporal/polyfill';

import { type DiaryFile, hasAppLines, type ReadingDay, readingDays, readingRules, recordWeekday, tailStart }
  from '../../../../../packages/shared/diaryReading.ts';
import type { DiaryMap } from './model.ts';

export * from '../../../../../packages/shared/diaryReading.ts';

/** A paste longer than this can hang or be refused by a chat box. */
export const COPY_LIMIT = 30_000;
/** Above this an AI tends to read only part of a file. */
export const LONG_DIARY = 100_000;

export type Period = 'observation' | 'days30' | 'days90' | 'all' | 'custom';
export interface Range { from?: string; to?: string }

export function periodOptions(start: string): { value: Period; label: string }[] {
  return start ? [
    { value: 'observation', label: '관찰일기 전체' }, { value: 'days30', label: '최근 30일' },
    { value: 'all', label: '전체 기록' }, { value: 'custom', label: '직접 선택' },
  ] : [
    { value: 'all', label: '전체 기록' }, { value: 'days30', label: '최근 30일' },
    { value: 'days90', label: '최근 90일' }, { value: 'custom', label: '직접 선택' },
  ];
}

/** The chosen chip, or the first one when a start date change removed it. */
export function currentPeriod(chosen: Period | null, start: string): Period {
  const options = periodOptions(start);
  return options.find(option => option.value === chosen)?.value ?? options[0].value;
}

/** Inclusive dates. `today` is the logical day, so a late day start counts back from the day she is still in. */
export function periodRange(period: Period, start: string, today: string, custom: Range): Range {
  if (period === 'observation') return { from: start };
  if (period === 'all') return {};
  if (period === 'custom') return custom;
  const back = period === 'days30' ? 29 : 89;
  return { from: Temporal.PlainDate.from(today).subtract({ days: back }).toString(), to: today };
}

/** Moving one end past the other brings the other along, so a range is never upside down. */
export function moveRangeEnd(range: Required<Range>, end: 'from' | 'to', date: string): Required<Range> {
  const next = { ...range, [end]: date };
  if (next.from <= next.to) return next;
  return { from: date, to: date };
}

export function selectDays(map: DiaryMap, start: string, { from, to }: Range): ReadingDay[] {
  return readingDays(map, start, from, to);
}

/** The unreadable days of a range: they are named, never counted as days without writing. */
export function unreadableIn(dates: readonly string[], { from = '', to = '9999-12-31' }: Range): string[] {
  return dates.filter(date => date >= from && date <= to);
}

export const unreadableText = (count: number, handed = false) =>
  handed
    ? `${count}일 치 기록은 읽지 못해 복사하거나 저장한 글에는 들어가지 않았어요.`
    : `${count}일 치 관찰일기는 읽지 못해서 복사하거나 저장할 내용에 들어가지 않아요.`;

export function emptyMessage(map: DiaryMap, period: Period, start: string): string {
  if (!readingDays(map, start).length) return '아직 쓴 기록이 없어요.';
  if (period === 'observation') return "시작일 이후 기록이 없어요. 시작일을 바꾸거나 '전체 기록'을 골라 보세요.";
  return '이 기간에는 쓴 기록이 없어요.';
}

export const countText = (days: readonly ReadingDay[]) => days.reduce((sum, day) => sum + day.chars, 0);

export function handoffFileName(days: readonly ReadingDay[]): string {
  const observed = days.every(day => day.kind === 'observation');
  return `${observed ? '관찰일기' : '일기'}_${days[0].date}_${days[days.length - 1].date}.txt`;
}

/** UTF-8 in small blocks: no second whole-file copy, and no character cut between two blocks. */
export function* utf8Blocks(text: string, size = 16_384): Generator<Uint8Array<ArrayBuffer>> {
  const encoder = new TextEncoder();
  for (let start = 0; start < text.length;) {
    let end = Math.min(text.length, start + size);
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end += 1;
    yield encoder.encode(text.slice(start, end));
    start = end;
  }
}

/** The place she chose for the file. It may already hold something, so nothing here deletes it. */
export interface SaveTarget {
  write: (blocks: Iterable<Uint8Array<ArrayBuffer>>) => Promise<void>;
  read: () => Promise<Uint8Array>;
}

/** Writes and reads back. Resolves false when she closed the save screen, and rejects unless the whole text is there. */
export async function saveVerified(
  choose: () => Promise<SaveTarget | null>, file: Pick<DiaryFile, 'text' | 'lastLine'>, assertCurrent: () => void,
): Promise<boolean> {
  const target = await choose();
  if (!target) return false;
  // The save screen can outlive the account that opened it.
  assertCurrent();
  let written = 0;
  await target.write((function* () {
    for (const block of utf8Blocks(file.text)) {
      assertCurrent();
      written += block.length;
      yield block;
    }
  })());
  const stored = await target.read();
  const end = new TextEncoder().encode(file.lastLine);
  const offset = stored.length - end.length;
  if (stored.length !== written || !end.every((byte, i) => stored[offset + i] === byte)) throw new Error('incomplete');
  assertCurrent();
  return true;
}

const ATTACHMENT_LIMIT = 16_000;

/** The 자료 record for 에일리: the newest 관찰일기 days that fit whole, oldest first. */
export function diaryAttachment(map: DiaryMap, start: string, dayStartHour: number, unreadable: readonly string[] = []) {
  const missing = unreadableIn(unreadable, { from: start });
  const all = readingDays(map, start, start);
  const build = (days: readonly ReadingDay[], partial = false) => ({
    rules: readingRules({
      start, dayStartHour, kinds: days.length ? days.map(day => day.kind) : [start ? 'observation' : 'unset'],
      appLines: days.some(day => hasAppLines(day.text)), other: days.some(day => day.other),
      unreadable: missing,
    }),
    observed_from: start || null,
    from: days[0]?.date ?? null, to: days[days.length - 1]?.date ?? null,
    omitted_days: all.length - days.length,
    entries: days.map(({ date, kind, text }) => ({ date, weekday: recordWeekday(date), kind, text, ...(partial ? { partial } : {}) })),
  });
  const fits = (record: object) => JSON.stringify(record).length < ATTACHMENT_LIMIT;
  let record = build([]);
  for (let count = 1; count <= all.length; count++) {
    const next = build(all.slice(-count));
    if (!fits(next)) break;
    record = next;
  }
  if (record.entries.length || !all.length) return record;
  // One very long newest day: its end is what she wrote last.
  const newest = all[all.length - 1];
  for (let size = ATTACHMENT_LIMIT; size > 0; size -= 500) {
    record = build([{ ...newest, text: newest.text.slice(tailStart(newest.text, size)) }], true);
    if (fits(record)) break;
  }
  return record;
}
