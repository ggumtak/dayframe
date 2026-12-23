import { parseDiaryMap } from "../../../packages/shared/diary.ts";
import { accountDiaryStart, type DiaryKind, diaryKind, hasAppLines, pieceEnd, readingDay, readingRules, recordWeekday,
  splitsPair } from "../../../packages/shared/diaryReading.ts";
import { personalKey, RecordError } from "../../../packages/shared/personalRecords.ts";
import { parseRecordDate } from "../../../packages/shared/recordDate.ts";
import type { Supabase } from "./http.ts";

/** Diary text in one reply. A longer day continues at next_offset. */
export const DIARY_PAGE = 20_000;
const KEYS = 1000;
const BATCH = 12;

interface Entry { date: string; weekday: string; kind: DiaryKind; revision: number; text: string; partial?: true }

/** Several diary days for one assistant reply. The key prefix is the 관찰일기 one, so no other diary can match. */
export async function readDiaryRange(db: Supabase, args: Record<string, unknown>,
  dayStartOf: (metadata: Record<string, unknown> | undefined) => number) {
  const { from, to, offset } = args;
  if (Object.keys(args).some(key => !["area", "from", "to", "offset"].includes(key))) throw new RecordError("Use date alone, or from, to and offset.");
  for (const day of [from, to]) if (day !== undefined && !parseRecordDate(day)) throw new RecordError("from and to are exact YYYY-MM-DD dates.");
  if (from !== undefined && to !== undefined && String(from) > String(to)) throw new RecordError("from is after to.");
  if (offset !== undefined && (!Number.isSafeInteger(offset) || Number(offset) < 0 || from === undefined)) {
    throw new RecordError("offset is a next_offset, sent with its next_from as from.");
  }
  const metadata = (await db.user()).user_metadata;
  const start = accountDiaryStart(metadata), dayStartHour = dayStartOf(metadata);
  if (from === undefined && start) {
    if (to !== undefined && String(to) < start) {
      throw new RecordError(`to is before the diary's start date ${start}. Pass from as well to read earlier days.`);
    }
    // The furthest-ahead time zone: a start date of today is never called a future one.
    if (start > new Date(Date.now() + 14 * 3_600_000).toISOString().slice(0, 10)) {
      throw new RecordError(`The diary's start date ${start} is in the future. Pass from to read the days already written.`);
    }
  }
  const lower = from as string | undefined ?? (start || undefined), upper = to as string | undefined;

  const prefix = personalKey("thought", "2026-01-01").slice(0, -10);
  const bounds = [...(lower ? ["record_key.gte." + prefix + lower] : []), ...(upper ? ["record_key.lte." + prefix + upper] : [])];
  const dates: string[] = [];
  for (let cursor = "";;) {
    const and = cursor ? [...bounds, "record_key.gt." + cursor] : bounds;
    const rows = await db.rest<{ record_key: string }[]>("dayframe_account_records", {
      select: "record_key", record_key: "like." + prefix + "*", payload: "not.is.null", order: "record_key.asc", limit: String(KEYS),
      ...(and.length ? { and: "(" + and.join(",") + ")" } : {}),
    });
    for (const { record_key } of rows) {
      const date = record_key.slice(prefix.length);
      if (record_key.startsWith(prefix) && parseRecordDate(date)) dates.push(date);
    }
    // The server may cap a page below the limit, so only an empty one is the end.
    if (!rows.length) break;
    cursor = rows[rows.length - 1].record_key;
  }

  const skip = Number(offset ?? 0);
  const changed = "That day changed. Read it again from its beginning, without offset.";
  if (skip && dates[0] !== from) throw new RecordError(changed);
  const entries: Entry[] = [], unreadable: string[] = [];
  let room = DIARY_PAGE, other = false, appLines = false;
  let next: { date: string; offset: number } | undefined;
  for (let i = 0; i < dates.length && !next; i += BATCH) {
    const batch = dates.slice(i, i + BATCH);
    const rows = await db.rest<{ record_key: string; revision: number; payload: unknown }[]>("dayframe_account_records", {
      select: "record_key,revision,payload", record_key: "in.(" + batch.map(date => prefix + date).join(",") + ")",
    });
    for (const date of batch) {
      const row = rows.find(row => row.record_key === prefix + date);
      if (!row || row.payload === null) continue;
      const entry = parseDiaryMap(JSON.stringify({ [date]: row.payload }))[date];
      const day = entry && readingDay(date, entry, start);
      if (!day) {
        // A blank day is simply not written. Anything else is reported, never passed over in silence.
        if (typeof (row.payload as { content?: unknown }).content !== "string") unreadable.push(date);
        continue;
      }
      const begin = date === from ? skip : 0;
      if (begin && (begin >= day.text.length || splitsPair(day.text, begin))) throw new RecordError(changed);
      const left = day.text.length - begin;
      // Keep a day whole when it fits on the next page.
      if (left > room && entries.length) { next = { date, offset: 0 }; break; }
      const end = pieceEnd(day.text, begin, room);
      const text = day.text.slice(begin, end);
      const partial = begin > 0 || end < day.text.length;
      entries.push({ date, weekday: recordWeekday(date), kind: day.kind, revision: row.revision, text, ...(partial ? { partial: true } : {}) });
      room -= text.length;
      other ||= day.other;
      appLines ||= hasAppLines(text);
      if (end < day.text.length) { next = { date, offset: end }; break; }
    }
  }
  const first = lower ?? dates[0], last = upper ?? dates[dates.length - 1];
  const kinds = [...new Set((dates.length ? dates : [lower ?? ""]).map(date => diaryKind(date, start)))];
  return {
    area: "thought", from: first ?? null, to: last ?? null, observed_from: start || null, day_start_hour: dayStartHour,
    total_days: dates.length, entries, ...(unreadable.length ? { unreadable_days: unreadable } : {}),
    returned_from: entries[0]?.date ?? null, returned_to: entries[entries.length - 1]?.date ?? null,
    has_more: !!next, next_from: next?.date ?? null, next_offset: next?.offset ?? null,
    rules: readingRules({ start, dayStartHour, kinds, appLines, other, unreadable, opening: offset === undefined }),
  };
}
