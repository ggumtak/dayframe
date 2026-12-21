import { parseRecordDate } from './recordDate.ts';
import { parseDiaryMap, parseMistakeStoreState } from './diary.ts';
import { parseWeeklyMemo } from './weeklyMemo.ts';
import { activeResolution, parseInsights, parseSelection, sortInsights } from './insights.ts';
import { parseList } from './bucket.ts';
import { daysKey, weeksKey, practicesKey, readPage } from './growth.ts';
import { readChecks, checksKey } from './skincare.ts';
import { exerciseInfo, readWorkout, monthKey, routinesKey } from './workout.ts';
import { splitOrders } from './workoutWriting.ts';
import { equalData } from './dayChanges.ts';

export const areas = ['thought', 'mistakes', 'weekly_memo', 'insights', 'bucket', 'practices', 'practice_day',
  'practice_week', 'skin_checks', 'workout_month', 'workout_memos', 'workout_tips'] as const;
export type Area = typeof areas[number];
export class RecordError extends Error {}

export function personalKey(area: Area, date?: string) {
  const single = {
    mistakes: 'dayframe-mistake-notes-v1', insights: 'dayframe-insights-v1',
    bucket: 'dayframe-bucket-v1', practices: practicesKey, workout_tips: routinesKey,
  };
  if (Object.hasOwn(single, area) && date === undefined) return single[area as keyof typeof single];
  const day = parseRecordDate(date);
  if (date && day) {
    switch (area) {
      case 'thought': return 'dayframe-diary-entries-v1/' + date;
      case 'weekly_memo': if (day.getUTCDay() === 6) return 'dayframe-mistake-weekly-memos-v1/' + date; break;
      case 'practice_day': return daysKey + '/' + date;
      case 'practice_week': return weeksKey + '/' + date;
      case 'skin_checks': return checksKey(date);
      case 'workout_memos':
      case 'workout_month': return monthKey(Date.parse(date));
    }
  }
  throw new RecordError('Check area and exact YYYY-MM-DD date. Weekly memo requires Saturday.');
}

// Explicit projections exclude conflict copies, deleted ids, recovery rows and local drafts.
export function personalValue(area: Area, date: string | undefined, raw: unknown, selection?: unknown) {
  const key = personalKey(area, date);
  if (raw == null) return null;
  switch (area) {
    case 'thought': {
      const day = parseDiaryMap(JSON.stringify({ [date!]: raw }))[date!];
      if (!day) break;
      return { content: day.content };
    }
    case 'mistakes': {
      const parsed = parseMistakeStoreState(JSON.stringify(raw));
      if (!raw || typeof raw !== 'object' || !('entries' in raw) || !Array.isArray(raw.entries)
        || raw.entries.length !== parsed.entries.length) break;
      return parsed;
    }
    case 'insights': {
      const list = parseInsights(JSON.stringify(raw));
      if (!Array.isArray(raw) || list.length !== raw.length) break;
      const active = activeResolution(list, parseSelection(selection));
      return sortInsights(list).map(item => {
        const { id, kind, text, createdAt, pinned } = item;
        return { id, kind, text, createdAt, pinned, ...(item === active ? { active_resolution: true } : {}) };
      });
    }
    case 'weekly_memo': {
      const memo = parseWeeklyMemo(date!, raw);
      if (!memo || !equalData(raw, memo)) break;
      return { content: memo.content };
    }
    case 'bucket': return parseList(raw).wishes.map(({ id, title, done }) => ({ id, title, done }));
    case 'practices':
    case 'practice_day':
    case 'practice_week': return readPage(key, raw).items;
    case 'skin_checks': return readChecks(raw);
    case 'workout_month': return readWorkout(key, raw).rows.filter(row => !('deleted' in row));
    case 'workout_tips': return [...splitOrders(readWorkout(key, raw).orders).tips.values()].map(versions =>
      ({ ...versions[0], conflicted: versions.length > 1 }));
    case 'workout_memos': return readWorkout(key, raw).rows.flatMap(row => 'deleted' in row ? [] : [{
      session_id: row.id, started_at: new Date(row.start).toISOString(), session: row.name,
      exercises: row.blocks.flatMap((group, block) => group.map(([label], exercise) => {
        const { name, memo } = exerciseInfo(label);
        return { block, exercise, name, text: memo ?? '' };
      })),
    }]).sort((a, b) => b.started_at.localeCompare(a.started_at));
  }
  throw new RecordError('Unreadable record or unsupported version.');
}

export function memoChange(date: string, prior: unknown, text: unknown) {
  const key = personalKey('weekly_memo', date);
  if (typeof text !== 'string' || !text.trim() || text.length > 4000 || /[\0\uD800-\uDFFF]/u.test(text)) {
    throw new RecordError('Expected nonblank text up to 4000 characters.');
  }
  const before = prior == null ? undefined : parseWeeklyMemo(date, prior);
  if (prior != null && (!before || !equalData(before, prior))) throw new RecordError('Unreadable memo. Do not overwrite.');
  if (text === before?.content) throw new RecordError('Unchanged memo.');
  const otherTexts = [...new Set([before?.content, ...before?.otherTexts ?? []])]
    .filter((s): s is string => !!s && s !== text);
  const value = parseWeeklyMemo(date, { content: text, otherTexts })!;
  return { key, value };
}
