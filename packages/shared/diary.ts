// Pure data model, date math, and state reducers for 생각일기 (Thought Diary) and 실수노트 (Dale Carnegie weekly mistake review).
// Free of React Native and storage imports so every rule can be unit-tested with `node:test`.
import { Temporal } from '@js-temporal/polyfill';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAY_NAMES = ['월', '화', '수', '목', '금', '토', '일'] as const;

export const MAX_DIARY_CHARS = 50_000;
export const MAX_MISTAKE_RAW_CHARS = 2_000;
export const MAX_MISTAKE_SUMMARY_CHARS = 400;
export const MAX_FIX_PLAN_CHARS = 2_000;
export const MAX_COMMITMENT_CHARS = 2_000;

export function parsePlainDate(value: unknown): Temporal.PlainDate | null {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return null;
  try {
    return Temporal.PlainDate.from(value);
  } catch {
    return null;
  }
}

export const diaryWeekday = (date: Temporal.PlainDate): string => WEEKDAY_NAMES[date.dayOfWeek - 1];

// ---------------------------------------------------------------------------------------------------------
// 생각일기 (Thought Diary)

export interface DiaryEntry {
  /** YYYY-MM-DD */
  date: string;
  /** Freeform thought text */
  content: string;
  otherTexts?: string[];
  /** Optional prompt text used while writing this day */
  promptUsed: string | null;
  createdAt: string;
  updatedAt: string;
}

export type DiaryMap = Record<string, DiaryEntry>;

// Reducers replace an edited entry. Reuse the JSON of untouched days on the
// next autosave, keeping the on-disk backup and sync format byte-compatible.
const encodedEntries = new WeakMap<{ date: string }, string>();
export function serializeDiaryMap(map: Record<string, { date: string }>): string {
  const days = Object.entries(map).map(([date, entry]) => {
    let encoded = encodedEntries.get(entry);
    if (encoded === undefined) {
      encoded = JSON.stringify(entry);
      encodedEntries.set(entry, encoded);
    }
    return JSON.stringify(date) + ':' + encoded;
  });
  return '{' + days.join(',') + '}';
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function parseDiaryMap(raw: string): DiaryMap {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!isRecord(parsed)) return {};
  const result: DiaryMap = {};
  for (const [key, item] of Object.entries(parsed)) {
    if (!parsePlainDate(key) || !isRecord(item)) continue;
    if (typeof item.content !== 'string') continue;
    const content = item.content.slice(0, MAX_DIARY_CHARS);
    const otherTexts = Array.isArray(item.otherTexts)
      ? item.otherTexts.filter((v): v is string => typeof v === 'string' && !!v.trim() && v !== content)
      : [];
    if (!content.trim() && otherTexts.length === 0) continue;
    const createdAt = typeof item.createdAt === 'string' && item.createdAt ? item.createdAt : new Date(0).toISOString();
    const updatedAt = typeof item.updatedAt === 'string' && item.updatedAt ? item.updatedAt : createdAt;
    const promptUsed = typeof item.promptUsed === 'string' && item.promptUsed.trim()
      ? item.promptUsed.trim().slice(0, 300)
      : null;
    result[key] = { date: key, content, promptUsed, createdAt, updatedAt, ...(otherTexts.length ? { otherTexts } : {}) };
  }
  return result;
}

/**
 * Saves or updates a day's thought diary. Whitespace-only content clears the day cleanly so empty pages
 * do not leave phantom dots on the calendar — unless unresolved conflict copies (`otherTexts`) remain,
 * in which case those copies are preserved until explicitly dismissed.
 */
export function upsertDiaryEntry(
  map: DiaryMap,
  date: string,
  content: string,
  nowIso: string,
  promptUsed?: string | null,
): DiaryMap {
  if (!parsePlainDate(date)) return map;
  const bounded = content.slice(0, MAX_DIARY_CHARS);
  const existing = map[date];
  if (!bounded.trim()) {
    if (!existing) return map;
    if (existing.otherTexts?.length) {
      if (existing.content === '') return map;
      return {
        ...map,
        [date]: {
          ...existing,
          content: '',
          updatedAt: nowIso,
        },
      };
    }
    const next = { ...map };
    delete next[date];
    return next;
  }
  const resolvedPrompt = promptUsed !== undefined
    ? (promptUsed && promptUsed.trim() ? promptUsed.trim().slice(0, 300) : null)
    : (existing?.promptUsed ?? null);
  if (existing && existing.content === bounded && existing.promptUsed === resolvedPrompt) return map;
  return {
    ...map,
    [date]: {
      date,
      content: bounded,
      ...(existing?.otherTexts?.length ? { otherTexts: existing.otherTexts } : {}),
      promptUsed: resolvedPrompt,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
    },
  };
}

export function deleteDiaryEntry(map: DiaryMap, date: string): DiaryMap {
  if (!(date in map)) return map;
  const next = { ...map };
  delete next[date];
  return next;
}

/** Dismisses sync-conflict alternate texts for a diary day (all of them, or one by index). */
export function clearDiaryOtherTexts(map: DiaryMap, date: string, index?: number): DiaryMap {
  const existing = map[date];
  if (!existing?.otherTexts?.length) return map;
  const remaining = index === undefined
    ? []
    : existing.otherTexts.filter((_, i) => i !== index);
  if (remaining.length === existing.otherTexts.length) return map;
  if (remaining.length === 0 && !existing.content.trim()) {
    const next = { ...map };
    delete next[date];
    return next;
  }
  const { otherTexts: _removed, ...rest } = existing;
  return {
    ...map,
    [date]: remaining.length > 0 ? { ...rest, otherTexts: remaining } : rest,
  };
}

/** All non-empty entries sorted newest date first. */
export function sortedDiaryEntries(map: DiaryMap): DiaryEntry[] {
  return Object.values(map)
    .filter((entry) => entry.content.trim().length > 0)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/**
 * Generates a contiguous chronological (oldest -> newest) list of ISO calendar dates for the
 * infinite-scroll thought-diary feed: `[bottomDate - (count - 1)d, ..., bottomDate - 1d, bottomDate]`.
 */
export function buildChronologicalDiaryDates(bottomDate: Temporal.PlainDate, count: number): string[] {
  const safeCount = Math.max(1, Math.floor(count));
  const dates: string[] = [];
  for (let i = safeCount - 1; i >= 0; i -= 1) {
    dates.push(bottomDate.subtract({ days: i }).toString());
  }
  return dates;
}

/** Signed day difference `later - earlier` (positive when `earlier` is before `later`). */
export function daysBetweenDates(later: Temporal.PlainDate, earlier: Temporal.PlainDate): number {
  return earlier.until(later, { largestUnit: 'day' }).days;
}

export interface DiaryJumpPlan {
  streamBottomIso: string | null;
  loadedDays: number;
  toEnd: boolean;
}

/**
 * Computes the stream anchor and loaded window size needed to jump cleanly to `targetIso`
 * (whether inside the current window, within inline expansion distance, or far in the past).
 */
export function planDiaryDateJump(
  targetIso: string,
  today: Temporal.PlainDate,
  currentStreamBottomIso: string | null,
  currentLoadedDays: number,
  bounds: { initialDays: number; pageSize: number; maxInlineExpandDays: number; maxStreamDays: number },
): DiaryJumpPlan | null {
  const targetDate = parsePlainDate(targetIso);
  if (!targetDate) return null;
  const todayIso = today.toString();
  if (targetIso === todayIso && currentStreamBottomIso === null) {
    return { streamBottomIso: null, loadedDays: currentLoadedDays, toEnd: true };
  }
  const currentBottom = currentStreamBottomIso ? (parsePlainDate(currentStreamBottomIso) ?? today) : today;
  const diffFromBottom = daysBetweenDates(currentBottom, targetDate);
  if (diffFromBottom >= 0 && diffFromBottom < currentLoadedDays) {
    return { streamBottomIso: currentStreamBottomIso, loadedDays: currentLoadedDays, toEnd: diffFromBottom === 0 };
  }
  if (diffFromBottom >= currentLoadedDays && diffFromBottom <= bounds.maxInlineExpandDays) {
    return {
      streamBottomIso: currentStreamBottomIso,
      loadedDays: Math.min(bounds.maxStreamDays, diffFromBottom + bounds.pageSize),
      toEnd: false,
    };
  }
  if (targetIso === todayIso) {
    return { streamBottomIso: null, loadedDays: bounds.initialDays, toEnd: true };
  }
  const diffFromToday = daysBetweenDates(today, targetDate);
  if (diffFromToday >= 0 && diffFromToday <= bounds.maxInlineExpandDays) {
    const needed = diffFromToday < bounds.initialDays
      ? bounds.initialDays
      : Math.min(bounds.maxStreamDays, diffFromToday + bounds.pageSize);
    return { streamBottomIso: null, loadedDays: needed, toEnd: diffFromToday === 0 };
  }
  return { streamBottomIso: targetIso, loadedDays: bounds.initialDays, toEnd: true };
}

/**
 * Resolves the target index inside `streamDates` after a `scrollToIndexFailed` recovery, accounting
 * for older days prepended while waiting so the retry never lands 14 days off.
 */
export function resolveScrollTargetIndex(
  streamDates: readonly string[],
  targetIso: string | null,
  failedIndex: number,
  lengthDelta = 0,
): number {
  if (streamDates.length === 0) return -1;
  if (targetIso) {
    const exact = streamDates.indexOf(targetIso);
    if (exact >= 0) return exact;
  }
  return Math.max(0, Math.min(streamDates.length - 1, failedIndex + lengthDelta));
}

export function diaryDatesSet(map: DiaryMap): Set<string> {
  const set = new Set<string>();
  for (const [date, entry] of Object.entries(map)) {
    if (entry.content.trim().length > 0 || (entry.otherTexts?.length ?? 0) > 0) set.add(date);
  }
  return set;
}

export function searchDiaryEntries(map: DiaryMap, query: string): DiaryEntry[] {
  const needle = query.trim().toLowerCase();
  const entries = sortedDiaryEntries(map);
  if (!needle) return entries;
  return entries.filter((entry) =>
    entry.content.toLowerCase().includes(needle)
    || entry.date.includes(needle)
    || (entry.promptUsed?.toLowerCase().includes(needle) ?? false),
  );
}

export interface DiarySearchSnippet {
  before: string;
  match: string;
  after: string;
}

/** Extracts a concise snippet centered around the first match of `query` in `content` for search highlighting. */
export function extractDiarySearchSnippet(content: string, query: string, radiusChars = 48): DiarySearchSnippet {
  const normalized = content.replace(/\s+/g, ' ').trim();
  const needle = query.trim();
  if (!needle) return { before: normalized, match: '', after: '' };
  const idx = normalized.toLowerCase().indexOf(needle.toLowerCase());
  if (idx < 0) return { before: normalized, match: '', after: '' };
  const start = Math.max(0, idx - radiusChars);
  const end = Math.min(normalized.length, idx + needle.length + radiusChars);
  return {
    before: (start > 0 ? '…' : '') + normalized.slice(start, idx),
    match: normalized.slice(idx, idx + needle.length),
    after: normalized.slice(idx + needle.length, end) + (end < normalized.length ? '…' : ''),
  };
}

/** Recent short excerpts from other dates so AI prompts feel fresh and avoid repeating the same theme. */
export function recentDiaryThemes(map: DiaryMap, excludeDate: string, limit = 5): { date: string; excerpt: string }[] {
  return sortedDiaryEntries(map)
    .filter((entry) => entry.date !== excludeDate)
    .slice(0, limit)
    .map((entry) => ({
      date: entry.date,
      excerpt: entry.content.replace(/\s+/g, ' ').trim().slice(0, 140),
    }));
}

/** Quiet top-right date stamp: "2026.11.29 일" (compact, tabular, unobtrusive). */
export function formatDiaryDateStamp(date: Temporal.PlainDate): string {
  const mm = String(date.month).padStart(2, '0');
  const dd = String(date.day).padStart(2, '0');
  return `${date.year}.${mm}.${dd} ${diaryWeekday(date)}`;
}

/** Continuous journal entry header: "오늘 · 11.29 일", "어제 · 11.28 토", "11.25 수", or "2025.12.31 수". */
export function formatDiaryStreamDate(date: Temporal.PlainDate, today: Temporal.PlainDate): string {
  const delta = today.until(date, { largestUnit: 'days' }).days;
  const mm = String(date.month).padStart(2, '0');
  const dd = String(date.day).padStart(2, '0');
  const short = date.year === today.year ? `${mm}.${dd} ${diaryWeekday(date)}` : `${date.year}.${mm}.${dd} ${diaryWeekday(date)}`;
  if (delta === 0) return `오늘 · ${short}`;
  if (delta === -1) return `어제 · ${short}`;
  return short;
}

/** Centered editorial date divider inside the chronological feed: "오늘 · 11월 29일 (일)", "어제 · 11월 28일 (토)", "11월 25일 (수)". */
export function formatDiaryDividerDate(date: Temporal.PlainDate, today: Temporal.PlainDate): string {
  const delta = today.until(date, { largestUnit: 'days' }).days;
  const md = `${date.month}월 ${date.day}일 (${diaryWeekday(date)})`;
  if (delta === 0) return `오늘 · ${md}`;
  if (delta === -1) return `어제 · ${md}`;
  if (date.year !== today.year) return `${date.year}년 ${md}`;
  return md;
}

/** Formats local clock time as `HH:MM` (e.g. `23:35`) for moment timestamps. */
export function formatCurrentHHMM(instant: Temporal.Instant, timeZone: string): string {
  const zdt = instant.toZonedDateTimeISO(timeZone);
  return `${String(zdt.hour).padStart(2, '0')}:${String(zdt.minute).padStart(2, '0')}`;
}

export type DiaryQuickInsertKind = 'arrow' | 'nextLineArrow' | 'bullet' | 'timestamp';

/**
 * Inserts a one-tap writing token (`->`, newline `->`, `- ` bullet, or `HH:MM` moment timestamp) at the exact
 * cursor/selection range while keeping spacing clean and honoring `MAX_DIARY_CHARS`.
 */
export function applyDiaryQuickInsert(
  text: string,
  selection: { start: number; end: number },
  kind: DiaryQuickInsertKind,
  hhmm = '00:00',
): { text: string; cursor: number } {
  const start = Math.max(0, Math.min(text.length, selection.start));
  const end = Math.max(start, Math.min(text.length, selection.end));
  const before = text.slice(0, start);
  const after = text.slice(end);

  let snippet: string;
  if (kind === 'arrow') {
    const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
    snippet = needsLeadingSpace ? ' -> ' : '-> ';
  } else if (kind === 'nextLineArrow') {
    const atLineStart = before.length === 0 || before.endsWith('\n');
    snippet = atLineStart ? '-> ' : '\n-> ';
  } else if (kind === 'bullet') {
    const atLineStart = before.length === 0 || before.endsWith('\n');
    snippet = atLineStart ? '- ' : '\n- ';
  } else {
    const stamp = `${hhmm}\n`;
    if (before.length === 0 || before.endsWith('\n\n')) snippet = stamp;
    else if (before.endsWith('\n')) snippet = `\n${stamp}`;
    else snippet = `\n\n${stamp}`;
  }

  const remaining = Math.max(0, MAX_DIARY_CHARS - (before.length + after.length));
  const fitted = snippet.slice(0, remaining);
  const nextText = `${before}${fitted}${after}`;
  return { text: nextText, cursor: before.length + fitted.length };
}

/** Inserts an AI topic prompt gently into the current diary text without wiping what is already written. */
export function insertPromptIntoContent(current: string, prompt: string): string {
  const clean = prompt.trim();
  if (!clean) return current;
  const block = `Q. ${clean}\n`;
  if (!current.trim()) return block;
  const trailing = current.endsWith('\n\n') ? '' : current.endsWith('\n') ? '\n' : '\n\n';
  return `${current}${trailing}${block}`;
}

/** Thoughtful Korean reflection prompts used when offline or before an AI key is configured. */
export const FALLBACK_DIARY_PROMPTS: readonly string[] = [
  '오늘 하루 중 유독 마음에 오래 남은 장면은 무엇인가요?',
  '요즘 자꾸 미루게 되는 일 뒤에는 어떤 마음이 숨어 있을까요?',
  '오늘 나에게 가장 에너지를 많이 쓴 순간과 반대로 채워준 순간은 언제였나요?',
  '최근 누군가의 말이나 행동 중 자꾸 곱씹게 되는 일이 있나요?',
  '지금 머릿속에서 가장 큰 자리를 차지하는 고민을 한 문장으로 적어보면 어떨까요?',
  '오늘 스스로에게 고마웠던 작은 선택 하나를 떠올려 볼까요?',
  '요즘 내가 당연하게 여기고 지나친 것 중 사실 소중한 건 무엇일까요?',
  '내일의 나에게 딱 한 가지만 부탁할 수 있다면 무엇을 말해주고 싶나요?',
  '최근에 괜히 조급해졌던 순간이 있다면, 무엇이 나를 서두르게 했을까요?',
  '아무 눈치도 보지 않고 하루를 쓸 수 있다면 지금 가장 하고 싶은 일은 무엇인가요?',
  '오늘 감정이 크게 흔들렸던 순간이 있었나요? 그때 진짜로 원했던 건 무엇일까요?',
  '요즘 반복해서 떠오르는 생각이 있다면, 그 생각이 나에게 하려는 말은 무엇일까요?',
  '최근에 마음을 조금 내려놓아도 괜찮겠다고 느낀 일이 있나요?',
  '1년 전의 나와 지금의 나를 비교했을 때 가장 달라진 점은 무엇일까요?',
  '오늘 누군가에게 하지 못하고 삼킨 말이 있다면, 여기에 편하게 적어볼까요?',
  '요즘 내 일상을 조금 더 가볍게 만들어 줄 작은 변화는 무엇일까요?',
  '최근에 예상보다 괜찮게 넘겼던 어려움이 있었나요?',
  '지금 내가 가장 지키고 싶은 나만의 기준이나 리듬은 무엇인가요?',
  '오늘 하루를 색깔이나 날씨에 비유한다면 어떤 모습이었을까요?',
  '요즘 나를 가장 자주 피곤하게 만드는 습관이나 생각은 무엇인가요?',
  '최근에 마음이 따뜻해졌던 아주 사소한 순간을 하나 기록해 볼까요?',
  '지금 고민 중인 일이 한 달 뒤에도 똑같이 중요할까요?',
  '오늘 내가 내린 선택 중 가장 나다웠던 순간은 언제였나요?',
  '요즘 새로 배우고 싶거나 더 깊이 알고 싶은 것이 있나요?',
];

export function pickFallbackPrompts(seed: string, exclude: readonly string[] = [], count = 3): string[] {
  const excluded = new Set(exclude.map((item) => item.trim()));
  const pool = FALLBACK_DIARY_PROMPTS.filter((prompt) => !excluded.has(prompt));
  const remaining = pool.length >= count ? [...pool] : [...FALLBACK_DIARY_PROMPTS];
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0;
  }
  let cursor = Math.abs(hash);
  const picked: string[] = [];
  const limit = Math.min(count, remaining.length);
  for (let i = 0; i < limit; i += 1) {
    const idx = cursor % remaining.length;
    picked.push(remaining.splice(idx, 1)[0]);
    cursor = Math.abs((cursor * 31 + 7) | 0);
  }
  return picked;
}

// ---------------------------------------------------------------------------------------------------------
// 실수노트 (Dale Carnegie Sun–Fri Capture → Claude Sonnet Organization → Saturday Review)

export type MistakeAiStatus = 'pending' | 'organizing' | 'done' | 'error';

export interface MistakeEntry {
  id: string;
  /** YYYY-MM-DD when the mistake was logged */
  date: string;
  /** YYYY-MM-DD of the Saturday review day for this Sun–Sat cycle */
  weekSaturday: string;
  /** Original raw text written by the owner */
  rawText: string;
  /** A split item's input for reorganization. The full original remains in rawText. */
  aiRawPart?: string;
  /** Claude Sonnet organized fields */
  aiStatus: MistakeAiStatus;
  aiSummary: string | null;
  aiCategory: string | null;
  aiOrder: number | null;
  aiRepeated: boolean;
  aiRepeatNote: string | null;
  aiOrganizedAt: string | null;
  /** Owner's Saturday reflection: how to fix / prevent repeating it */
  fixPlan: string;
  /** Link from this entry only. No diary text goes in task notes. */
  taskId?: string;
  reviewed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SaturdayReviewMeta {
  /** YYYY-MM-DD Saturday */
  weekSaturday: string;
  /** Claude Sonnet's concise one-sentence pattern summary for this Saturday review */
  weeklyInsight: string | null;
  /** Owner's weekly commitment / takeaway for next week */
  weeklyCommitment: string;
  organizedAt: string | null;
  updatedAt: string;
}

export interface MistakeStoreState {
  entries: MistakeEntry[];
  reviews: Record<string, SaturdayReviewMeta>;
}

export interface OrganizedMistakeInputItem {
  id: string;
  order: number;
  summary: string;
  category: string;
  repeated: boolean;
  repeatNote: string | null;
  /** The part of the raw note this item covers, when one note was split into several mistakes. */
  rawPart?: string | null;
}

export interface OrganizedMistakeWeekInput {
  weeklyInsight: string | null;
  items: OrganizedMistakeInputItem[];
}

export const EMPTY_MISTAKE_STATE: MistakeStoreState = { entries: [], reviews: {} };

/**
 * Computes the Saturday review date for the Dale Carnegie Sun–Sat cycle containing `date`.
 * Sun (dayOfWeek 7) → +6 days (next Saturday); Mon (1) → +5; ...; Fri (5) → +1; Sat (6) → +0 (same Saturday).
 */
export function weekSaturdayFor(date: Temporal.PlainDate): Temporal.PlainDate {
  const daysUntilSaturday = 6 - (date.dayOfWeek % 7);
  return date.add({ days: daysUntilSaturday });
}

/** The Sunday–Saturday range belonging to a Saturday review date. */
export function weekRangeFor(saturday: Temporal.PlainDate): { start: Temporal.PlainDate; end: Temporal.PlainDate } {
  const normalized = weekSaturdayFor(saturday);
  return { start: normalized.subtract({ days: 6 }), end: normalized };
}

export const isSaturday = (date: Temporal.PlainDate): boolean => date.dayOfWeek === 6;

export function shiftReviewWeek(saturday: Temporal.PlainDate, deltaWeeks: number): Temporal.PlainDate {
  return weekSaturdayFor(saturday).add({ days: deltaWeeks * 7 });
}

/** "11.29 일 ~ 12.05 토" */
export function formatReviewWeekRange(saturday: Temporal.PlainDate): string {
  const { start, end } = weekRangeFor(saturday);
  const fmt = (d: Temporal.PlainDate) => `${String(d.month).padStart(2, '0')}.${String(d.day).padStart(2, '0')} ${diaryWeekday(d)}`;
  return `${fmt(start)} ~ ${fmt(end)}`;
}

/** "12월 5일 (토)" or "2025년 12월 27일 (토)" when from another year. */
export function formatSaturdayTitle(saturday: Temporal.PlainDate, today: Temporal.PlainDate): string {
  const base = `${saturday.month}월 ${saturday.day}일 (토)`;
  return saturday.year === today.year ? base : `${saturday.year}년 ${base}`;
}

export interface ReviewWeekOption {
  weekSaturday: string;
  entryCount: number;
  reviewedCount: number;
  hasCommitment: boolean;
  isCurrent: boolean;
}

/**
 * Builds the sorted list of selectable Saturday review weeks for the week-picker sheet:
 * the most recent `recentCount` weeks plus any older weeks that have recorded mistakes or commitments.
 */
export function buildReviewWeekOptions(
  state: MistakeStoreState,
  currentSaturday: Temporal.PlainDate,
  recentCount = 8,
): ReviewWeekOption[] {
  const normalizedCurrent = weekSaturdayFor(currentSaturday);
  const currentIso = normalizedCurrent.toString();
  const weekSet = new Set<string>();
  for (let i = 0; i < Math.max(1, recentCount); i += 1) {
    weekSet.add(shiftReviewWeek(normalizedCurrent, -i).toString());
  }
  const counts = new Map<string, { entryCount: number; reviewedCount: number }>();
  for (const entry of state.entries) {
    if (entry.weekSaturday <= currentIso) weekSet.add(entry.weekSaturday);
    const cur = counts.get(entry.weekSaturday) ?? { entryCount: 0, reviewedCount: 0 };
    cur.entryCount += 1;
    if (entry.reviewed) cur.reviewedCount += 1;
    counts.set(entry.weekSaturday, cur);
  }
  for (const [sat, meta] of Object.entries(state.reviews)) {
    if (sat <= currentIso && meta.weeklyCommitment.trim()) weekSet.add(sat);
  }
  return [...weekSet]
    .sort((a, b) => (a > b ? -1 : a < b ? 1 : 0))
    .map((weekSaturday) => {
      const c = counts.get(weekSaturday);
      return {
        weekSaturday,
        entryCount: c?.entryCount ?? 0,
        reviewedCount: c?.reviewedCount ?? 0,
        hasCommitment: Boolean(state.reviews[weekSaturday]?.weeklyCommitment.trim()),
        isCurrent: weekSaturday === currentIso,
      };
    });
}

/** The picker is newest first and includes older history beyond the eight prior cycles. */
export function latestUnfinishedReview(weeks: readonly ReviewWeekOption[], currentSaturday: Temporal.PlainDate) {
  const current = currentSaturday.toString();
  const oldest = shiftReviewWeek(currentSaturday, -8).toString();
  const week = weeks.find(({ weekSaturday, entryCount, reviewedCount }) =>
    weekSaturday < current && weekSaturday >= oldest && reviewedCount < entryCount);
  return week ? { weekSaturday: week.weekSaturday, remaining: week.entryCount - week.reviewedCount } : null;
}

const VALID_AI_STATUSES = new Set<MistakeAiStatus>(['pending', 'organizing', 'done', 'error']);

export function parseMistakeStoreState(raw: string): MistakeStoreState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return EMPTY_MISTAKE_STATE;
  }
  if (!isRecord(parsed)) return EMPTY_MISTAKE_STATE;

  const entries: MistakeEntry[] = [];
  const seenIds = new Set<string>();
  if (Array.isArray(parsed.entries)) {
    for (const item of parsed.entries) {
      if (!isRecord(item)) continue;
      if (typeof item.id !== 'string' || !item.id.trim() || seenIds.has(item.id)) continue;
      const dateObj = parsePlainDate(item.date);
      if (!dateObj) continue;
      if (typeof item.rawText !== 'string' || !item.rawText.trim()) continue;
      const weekSatObj = parsePlainDate(item.weekSaturday) ?? weekSaturdayFor(dateObj);
      const weekSaturday = weekSaturdayFor(weekSatObj).toString();
      // Recover cleanly from an interrupted in-flight organization on reload.
      const rawStatus = typeof item.aiStatus === 'string' && VALID_AI_STATUSES.has(item.aiStatus as MistakeAiStatus)
        ? (item.aiStatus as MistakeAiStatus)
        : 'pending';
      const aiStatus: MistakeAiStatus = rawStatus === 'organizing' ? 'pending' : rawStatus;
      const createdAt = typeof item.createdAt === 'string' && item.createdAt ? item.createdAt : new Date(0).toISOString();
      const updatedAt = typeof item.updatedAt === 'string' && item.updatedAt ? item.updatedAt : createdAt;
      const aiOrder = typeof item.aiOrder === 'number' && Number.isFinite(item.aiOrder) && item.aiOrder >= 1
        ? Math.round(item.aiOrder)
        : null;
      seenIds.add(item.id);
      entries.push({
        id: item.id,
        date: dateObj.toString(),
        weekSaturday,
        rawText: item.rawText.slice(0, MAX_MISTAKE_RAW_CHARS),
        ...(typeof item.aiRawPart === 'string' && item.aiRawPart.trim()
          ? { aiRawPart: item.aiRawPart.slice(0, MAX_MISTAKE_RAW_CHARS) } : {}),
        aiStatus,
        aiSummary: typeof item.aiSummary === 'string' && item.aiSummary.trim() ? item.aiSummary.trim().slice(0, MAX_MISTAKE_SUMMARY_CHARS) : null,
        aiCategory: typeof item.aiCategory === 'string' && item.aiCategory.trim() ? item.aiCategory.trim().slice(0, 40) : null,
        aiOrder,
        aiRepeated: item.aiRepeated === true,
        aiRepeatNote: typeof item.aiRepeatNote === 'string' && item.aiRepeatNote.trim() ? item.aiRepeatNote.trim().slice(0, 200) : null,
        aiOrganizedAt: typeof item.aiOrganizedAt === 'string' && item.aiOrganizedAt ? item.aiOrganizedAt : null,
        fixPlan: typeof item.fixPlan === 'string' ? item.fixPlan.slice(0, MAX_FIX_PLAN_CHARS) : '',
        ...(typeof item.taskId === 'string' && /^[a-f0-9-]{36}$/i.test(item.taskId) ? { taskId: item.taskId } : {}),
        reviewed: item.reviewed === true,
        createdAt,
        updatedAt,
      });
    }
  }

  const reviews: Record<string, SaturdayReviewMeta> = {};
  if (isRecord(parsed.reviews)) {
    for (const [key, item] of Object.entries(parsed.reviews)) {
      const sat = parsePlainDate(key);
      if (!sat || !isRecord(item)) continue;
      const weekSaturday = weekSaturdayFor(sat).toString();
      reviews[weekSaturday] = {
        weekSaturday,
        weeklyInsight: typeof item.weeklyInsight === 'string' && item.weeklyInsight.trim()
          ? item.weeklyInsight.trim().slice(0, 300)
          : null,
        weeklyCommitment: typeof item.weeklyCommitment === 'string' ? item.weeklyCommitment.slice(0, MAX_COMMITMENT_CHARS) : '',
        organizedAt: typeof item.organizedAt === 'string' && item.organizedAt ? item.organizedAt : null,
        updatedAt: typeof item.updatedAt === 'string' && item.updatedAt ? item.updatedAt : new Date(0).toISOString(),
      };
    }
  }

  return { entries, reviews };
}

/** Entries for a Saturday review week, ordered by Claude Sonnet's numbering first, then chronology. */
export function mistakesForWeek(state: MistakeStoreState, weekSaturday: string): MistakeEntry[] {
  return state.entries
    .filter((entry) => entry.weekSaturday === weekSaturday)
    .sort((a, b) => {
      if (a.aiOrder !== null && b.aiOrder !== null && a.aiOrder !== b.aiOrder) return a.aiOrder - b.aiOrder;
      if (a.aiOrder !== null && b.aiOrder === null) return -1;
      if (a.aiOrder === null && b.aiOrder !== null) return 1;
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
    });
}

export function weekReviewProgress(entries: readonly MistakeEntry[]): { total: number; reviewed: number } {
  const total = entries.length;
  const reviewed = entries.filter((entry) => entry.reviewed).length;
  return { total, reviewed };
}

export function needsSonnetOrganization(entries: readonly MistakeEntry[]): boolean {
  return entries.some((entry) => entry.aiStatus === 'pending' || entry.aiStatus === 'error');
}

/** Recent mistakes from prior weeks so Claude Sonnet can detect repeating patterns across weeks. */
export function priorWeekMistakeContext(
  state: MistakeStoreState,
  targetWeekSaturday: string,
  limit = 20,
): { weekSaturday: string; summary: string; category: string | null }[] {
  return state.entries
    .filter((entry) => entry.weekSaturday < targetWeekSaturday)
    .sort((a, b) => (a.weekSaturday > b.weekSaturday ? -1 : a.weekSaturday < b.weekSaturday ? 1 : a.date > b.date ? -1 : 1))
    .slice(0, limit)
    .map((entry) => ({
      weekSaturday: entry.weekSaturday,
      summary: (entry.aiSummary ?? entry.rawText).replace(/\s+/g, ' ').trim().slice(0, 160),
      category: entry.aiCategory,
    }));
}

export function addMistakeEntry(
  state: MistakeStoreState,
  input: { id: string; date: string; rawText: string; nowIso: string },
): MistakeStoreState {
  const dateObj = parsePlainDate(input.date);
  const trimmed = input.rawText.trim().slice(0, MAX_MISTAKE_RAW_CHARS);
  if (!dateObj || !trimmed) return state;
  const weekSaturday = weekSaturdayFor(dateObj).toString();
  const entry: MistakeEntry = {
    id: input.id,
    date: dateObj.toString(),
    weekSaturday,
    rawText: trimmed,
    aiStatus: 'pending',
    aiSummary: null,
    aiCategory: null,
    aiOrder: null,
    aiRepeated: false,
    aiRepeatNote: null,
    aiOrganizedAt: null,
    fixPlan: '',
    reviewed: false,
    createdAt: input.nowIso,
    updatedAt: input.nowIso,
  };
  return { ...state, entries: [...state.entries, entry] };
}

export function updateMistakeRawText(
  state: MistakeStoreState,
  id: string,
  rawText: string,
  nowIso: string,
): MistakeStoreState {
  const trimmed = rawText.trim().slice(0, MAX_MISTAKE_RAW_CHARS);
  if (!trimmed) return state;
  let changed = false;
  const entries = state.entries.map((entry) => {
    if (entry.id !== id || entry.rawText === trimmed) return entry;
    changed = true;
    return {
      ...entry,
      rawText: trimmed,
      aiRawPart: undefined,
      aiStatus: 'pending' as const,
      updatedAt: nowIso,
    };
  });
  return changed ? { ...state, entries } : state;
}

export function updateMistakeFixPlan(
  state: MistakeStoreState,
  id: string,
  fixPlan: string,
  nowIso: string,
): MistakeStoreState {
  const bounded = fixPlan.slice(0, MAX_FIX_PLAN_CHARS);
  let changed = false;
  const entries = state.entries.map((entry) => {
    if (entry.id !== id || entry.fixPlan === bounded) return entry;
    changed = true;
    return { ...entry, fixPlan: bounded, updatedAt: nowIso };
  });
  return changed ? { ...state, entries } : state;
}

/** Re-read the stored entry on every press, even before the row has re-rendered. */
export function mistakeTask(entry: MistakeEntry | undefined) {
  if (entry?.taskId) return { kind: 'open' as const, id: entry.taskId };
  const plan = entry?.fixPlan.trim();
  if (!plan) return null;
  // Fix plans may be 2,000 characters. Keep the full plan at its source and respect the task title limit.
  const title = plan.length <= 500 ? plan : plan.slice(0, 499).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + '…';
  return { kind: 'create' as const, title };
}

export function linkMistakeTask(
  state: MistakeStoreState, id: string, taskId: string | undefined, expected: string | undefined, nowIso: string,
): MistakeStoreState {
  const target = state.entries.find(entry => entry.id === id);
  if (!target || target.taskId !== expected) return state;
  return { ...state, entries: state.entries.map(entry => entry !== target ? entry : { ...entry, taskId, updatedAt: nowIso }) };
}

export function toggleMistakeReviewed(state: MistakeStoreState, id: string, nowIso: string): MistakeStoreState {
  let changed = false;
  const entries = state.entries.map((entry) => {
    if (entry.id !== id) return entry;
    changed = true;
    return { ...entry, reviewed: !entry.reviewed, updatedAt: nowIso };
  });
  return changed ? { ...state, entries } : state;
}

export function deleteMistakeEntry(state: MistakeStoreState, id: string): MistakeStoreState {
  const target = state.entries.find((entry) => entry.id === id);
  if (!target) return state;
  const entries = state.entries.filter((entry) => entry.id !== id);
  const stillHasWeekEntries = entries.some((entry) => entry.weekSaturday === target.weekSaturday);
  const existingMeta = state.reviews[target.weekSaturday];
  if (stillHasWeekEntries || !existingMeta?.weeklyInsight) {
    return { ...state, entries };
  }
  return {
    entries,
    reviews: {
      ...state.reviews,
      [target.weekSaturday]: { ...existingMeta, weeklyInsight: null, organizedAt: null },
    },
  };
}

export function setWeeklyCommitment(
  state: MistakeStoreState,
  weekSaturday: string,
  weeklyCommitment: string,
  nowIso: string,
): MistakeStoreState {
  const sat = parsePlainDate(weekSaturday);
  if (!sat) return state;
  const key = weekSaturdayFor(sat).toString();
  const bounded = weeklyCommitment.slice(0, MAX_COMMITMENT_CHARS);
  const existing = state.reviews[key];
  if (existing && existing.weeklyCommitment === bounded) return state;
  return {
    ...state,
    reviews: {
      ...state.reviews,
      [key]: {
        weekSaturday: key,
        weeklyInsight: existing?.weeklyInsight ?? null,
        weeklyCommitment: bounded,
        organizedAt: existing?.organizedAt ?? null,
        updatedAt: nowIso,
      },
    },
  };
}

/** Merges stored diary entries with early writes made before disk hydration finished (current wins per date). */
export function mergeDiaryMaps(stored: DiaryMap, current: DiaryMap): DiaryMap {
  return { ...stored, ...current };
}

/** Merges stored mistake state with early writes made before disk hydration finished without dropping history. */
export function mergeMistakeStates(stored: MistakeStoreState, current: MistakeStoreState): MistakeStoreState {
  const byId = new Map<string, MistakeEntry>();
  for (const entry of stored.entries) byId.set(entry.id, entry);
  for (const entry of current.entries) byId.set(entry.id, entry);
  return {
    entries: [...byId.values()],
    reviews: { ...stored.reviews, ...current.reviews },
  };
}

export function markWeekOrganizing(state: MistakeStoreState, weekSaturday: string): MistakeStoreState {
  let changed = false;
  const entries = state.entries.map((entry) => {
    if (entry.weekSaturday !== weekSaturday || entry.aiStatus === 'organizing') return entry;
    changed = true;
    return { ...entry, aiStatus: 'organizing' as const };
  });
  return changed ? { ...state, entries } : state;
}

/** Reverts organizing entries back to pending (or done if they already have a valid summary) on cancel. */
export function markWeekPending(state: MistakeStoreState, weekSaturday: string): MistakeStoreState {
  let changed = false;
  const entries = state.entries.map((entry) => {
    if (entry.weekSaturday !== weekSaturday || entry.aiStatus !== 'organizing') return entry;
    changed = true;
    return { ...entry, aiStatus: entry.aiSummary ? ('done' as const) : ('pending' as const) };
  });
  return changed ? { ...state, entries } : state;
}

export function markWeekOrganizeError(state: MistakeStoreState, weekSaturday: string): MistakeStoreState {
  let changed = false;
  const entries = state.entries.map((entry) => {
    if (entry.weekSaturday !== weekSaturday || entry.aiStatus !== 'organizing') return entry;
    changed = true;
    // Entries that already had a valid summary stay readable as 'done'; newly unorganized ones become 'error'.
    return { ...entry, aiStatus: entry.aiSummary ? ('done' as const) : ('error' as const) };
  });
  return changed ? { ...state, entries } : state;
}

/**
 * Applies Claude Sonnet's organized result onto entries in `weekSaturday`.
 * When `sentRawById` is provided, entries added after the request started or edited while in flight
 * keep their `'pending'` state instead of being stamped `'done'` with stale text.
 */
export function applyOrganizedWeek(
  state: MistakeStoreState,
  weekSaturday: string,
  organized: OrganizedMistakeWeekInput,
  nowIso: string,
  sentRawById?: ReadonlyMap<string, string>,
): MistakeStoreState {
  const weekEntries = mistakesForWeek(state, weekSaturday);
  if (weekEntries.length === 0) return state;

  const isEligible = (entry: MistakeEntry): boolean =>
    !sentRawById || (sentRawById.has(entry.id) && sentRawById.get(entry.id) === entry.rawText);

  // One raw note may hold several distinct mistakes: Sonnet then returns several items with the same id.
  const itemsById = new Map<string, OrganizedMistakeInputItem[]>();
  for (const item of organized.items) {
    const list = itemsById.get(item.id);
    if (list) list.push(item);
    else itemsById.set(item.id, [item]);
  }

  const existingIds = new Set(state.entries.map((entry) => entry.id));
  const pieces: { entry: MistakeEntry; order: number; sourceId: string }[] = [];
  const unmatchedEligible: MistakeEntry[] = [];
  const ineligibleEntries: MistakeEntry[] = [];

  for (const entry of weekEntries) {
    if (!isEligible(entry)) {
      // Newly added or edited concurrently: never overwrite its text or mark it done.
      ineligibleEntries.push(entry);
      continue;
    }
    const items = itemsById.get(entry.id);
    if (!items) {
      unmatchedEligible.push({
        ...entry,
        aiStatus: 'done',
        aiSummary: entry.aiSummary ?? entry.rawText,
        aiOrganizedAt: nowIso,
      });
      continue;
    }
    const split = items.length > 1;
    // Keep the same reorganization inputs as before without replacing the owner's text.
    const source = entry.aiRawPart ?? entry.rawText;
    const combinedRawPartsLen = split
      ? items.reduce((sum, ai) => sum + (ai.rawPart?.trim().length ?? 0), 0)
      : source.length;
    const rawPartsTruncated = split
      && source.length > 400
      && combinedRawPartsLen < source.length * 0.5;
    items.forEach((ai, idx) => {
      const organizedFields = {
        aiStatus: 'done' as const,
        aiSummary: ai.summary,
        aiCategory: ai.category,
        aiRepeated: ai.repeated,
        aiRepeatNote: ai.repeated ? ai.repeatNote : null,
        aiOrganizedAt: nowIso,
      };
      const aiRawPart = split
        ? (idx === 0 && (rawPartsTruncated || !ai.rawPart?.trim())
          ? source
          : (ai.rawPart?.trim() || ai.summary).slice(0, MAX_MISTAKE_RAW_CHARS))
        : entry.aiRawPart;
      if (idx === 0) {
        pieces.push({ entry: { ...entry, ...organizedFields, aiRawPart }, order: ai.order, sourceId: entry.id });
        return;
      }
      // Each further mistake becomes its own entry with its own fix plan and review check.
      let suffix = idx + 1;
      let id = `${entry.id}~${suffix}`;
      while (existingIds.has(id)) id = `${entry.id}~${++suffix}`;
      existingIds.add(id);
      pieces.push({
        entry: { ...entry, ...organizedFields, id, aiRawPart, fixPlan: '', taskId: undefined, reviewed: false, updatedAt: nowIso },
        order: ai.order,
        sourceId: entry.id,
      });
    });
  }

  // Sonnet's order first, then eligible entries it omitted, then newer pending ones.
  pieces.sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    const x = a.entry;
    const y = b.entry;
    return x.date < y.date ? -1 : x.date > y.date ? 1 : x.createdAt < y.createdAt ? -1 : x.createdAt > y.createdAt ? 1 : 0;
  });
  const bySource = new Map<string, MistakeEntry[]>();
  pieces.forEach((piece, idx) => {
    const numbered = { ...piece.entry, aiOrder: idx + 1 };
    const list = bySource.get(piece.sourceId);
    if (list) list.push(numbered);
    else bySource.set(piece.sourceId, [numbered]);
  });
  unmatchedEligible.forEach((entry, idx) => {
    bySource.set(entry.id, [{ ...entry, aiOrder: pieces.length + idx + 1 }]);
  });
  const entries = state.entries.flatMap((entry) =>
    (entry.weekSaturday === weekSaturday ? bySource.get(entry.id) ?? [entry] : [entry]));

  const existingMeta = state.reviews[weekSaturday];
  const reviews: Record<string, SaturdayReviewMeta> = {
    ...state.reviews,
    [weekSaturday]: {
      weekSaturday,
      weeklyInsight: organized.weeklyInsight ?? existingMeta?.weeklyInsight ?? null,
      weeklyCommitment: existingMeta?.weeklyCommitment ?? '',
      organizedAt: nowIso,
      updatedAt: nowIso,
    },
  };

  return { entries, reviews };
}

/** Builds plain-text summary of a Saturday review for clipboard copy / sharing. */
export function buildSaturdayReviewCopyText(
  weekSaturday: Temporal.PlainDate,
  entries: readonly MistakeEntry[],
  meta: SaturdayReviewMeta | undefined,
): string {
  const lines: string[] = [
    `실수노트 · ${weekSaturday.year}년 ${weekSaturday.month}월 ${weekSaturday.day}일 (토) 복습`,
    `기간: ${formatReviewWeekRange(weekSaturday)}`,
  ];
  if (meta?.weeklyInsight) {
    lines.push('', meta.weeklyInsight);
  }
  if (entries.length > 0) {
    lines.push('');
    entries.forEach((entry, index) => {
      const num = index + 1;
      const day = parsePlainDate(entry.date);
      const dayLabel = day ? `${day.month}/${day.day}(${diaryWeekday(day)})` : entry.date;
      const tags = [dayLabel, entry.aiCategory].filter(Boolean).join(' · ');
      const repeatTag = entry.aiRepeated ? '[반복] ' : '';
      const doneMark = entry.reviewed ? ' ✓' : '';
      lines.push(`${num}. ${repeatTag}${entry.aiSummary ?? entry.rawText}${doneMark} (${tags})`);
      if (entry.aiRepeated && entry.aiRepeatNote) {
        lines.push(`   ↳ 반복: ${entry.aiRepeatNote}`);
      }
      if (entry.fixPlan.trim()) {
        lines.push(`   → 고칠 점: ${entry.fixPlan.trim()}`);
      }
    });
  }
  if (meta?.weeklyCommitment.trim()) {
    lines.push('', `다음 주 다짐: ${meta.weeklyCommitment.trim()}`);
  }
  return lines.join('\n');
}

// Only the owner's fix-plan field is eligible. AI summaries and suggested themes are never sources.
export function appendWrittenPlans(memo: string, entries: readonly Pick<MistakeEntry, 'fixPlan'>[]) {
  const plans = new Set(entries.map(entry => entry.fixPlan.trim()).filter(Boolean));
  const padded = '\n' + memo + '\n';
  const additions = [...plans].filter(plan => !padded.includes('\n' + plan + '\n'));
  const separator = memo && !memo.endsWith('\n') ? '\n' : '';
  return {
    memo: additions.length ? memo + separator + additions.join('\n') : memo,
    added: additions.length,
    hasPlans: plans.size > 0,
  };
}

export interface WrittenPlanForMemo {
  /** 1-based visible position in the week's review list so references like "4번과 같음" resolve accurately. */
  number: number;
  fixPlan: string;
  mistakeContext: string;
}

/** Collects only entries where the owner actually wrote a fix plan, keeping each entry's visible list number. */
export function collectWrittenPlansForMemo(
  entries: readonly Pick<MistakeEntry, 'fixPlan' | 'aiSummary' | 'rawText'>[],
): WrittenPlanForMemo[] {
  const out: WrittenPlanForMemo[] = [];
  entries.forEach((entry, idx) => {
    const fixPlan = entry.fixPlan.trim();
    if (!fixPlan) return;
    const mistakeContext = (entry.aiSummary ?? entry.rawText).replace(/\s+/g, ' ').trim().slice(0, 160);
    out.push({ number: idx + 1, fixPlan, mistakeContext });
  });
  return out;
}

// ---------------------------------------------------------------------------
// 생각일기 list height across the soft keyboard
// ---------------------------------------------------------------------------

/**
 * Minimum height of the 생각일기 list's bottom block (today, or the far-past day the stream is anchored at), so that
 * scrolling to the end puts its divider at the top of the list with the previous days just above.
 */
export function diaryAnchorMinHeight(viewportHeight: number, bottomPadding: number): number | undefined {
  return viewportHeight > 0 ? Math.max(200, viewportHeight - bottomPadding) : undefined;
}

/**
 * The list height the bottom block is sized from: the height with the keyboard down. The list's frame shrinks while the
 * keyboard is up (KeyboardAvoidingView padding) and grows back the moment it goes away; if the bottom block followed
 * that, the content would be one keyboard shorter at the instant the frame grows back, the ScrollView would clamp its
 * offset to the shorter content, and the previous days would slide down into the middle of the screen and stay there.
 * So while the keyboard is up the height only grows; a smaller frame is taken once the keyboard is down. Changes of
 * 2 dp or less are ignored, so sub-pixel layout noise never re-renders the list.
 */
export function keyboardFreeListHeight(previous: number, measured: number, keyboardVisible: boolean): number {
  if (!(measured > 0)) return previous;
  const next = keyboardVisible && previous > 0 ? Math.max(previous, measured) : measured;
  return Math.abs(next - previous) > 2 ? next : previous;
}

// ---------------------------------------------------------------------------
// 생각일기 caret comfort ("typewriter" scrolling, scrolloff style)
// ---------------------------------------------------------------------------

/**
 * While typing on the last line of an entry, that line is kept no lower than this share of the visible list (from
 * its top). The list is already above the quick-insert bar and the soft keyboard, so this is between the middle and a
 * little below it of the space the owner writes in. Like Vim's `scrolloff` (and Ulysses' variable typewriter
 * position) it only ever pulls a line that went lower back up: a short entry, or a caret above the line, never moves.
 */
export const CARET_COMFORT_LINE = 0.6;

/**
 * Room below the end of the bottom block's text (scroll-past-end), so its last line can be scrolled up to the
 * comfort line. Taken from the keyboard-free list height, so it does not change when the keyboard comes or goes.
 */
export function diaryEndRoom(keyboardFreeHeight: number): number {
  return keyboardFreeHeight > 0 ? Math.round((1 - CARET_COMFORT_LINE) * keyboardFreeHeight) : 0;
}

/** Line height of the 생각일기 editor (`styles.editor`). */
export const DIARY_EDITOR_LINE_HEIGHT = 28;

/**
 * Android: the editor's height, kept `room` taller than its text. An Android EditText scrolls its own text the moment a
 * new line does not fit between its paddings, and scrolls it back a frame or two later, once React has made the view
 * taller: every new line shook the page. Bottom padding does not help (the text has to fit above it), so the room is
 * real height below the text: the new line fits at once, and the view grows after it without anything moving.
 * `textHeight` is the editor's reported content height (text plus paddings); 0 until it is known.
 */
export function diaryEditorMinHeight(baseMinHeight: number, textHeight: number, room: number): number {
  if (!(textHeight > 0) || !(room > 0)) return baseMinHeight;
  return Math.max(baseMinHeight, Math.ceil(textHeight + room));
}

/** How long a comfort scroll is taken to be still running (Android's smooth scroll lasts about 250 ms). */
export const CARET_COMFORT_SCROLL_MS = 400;

/**
 * True when a comfort scroll to this same place is still on its way. Every keystroke asks again while the list is
 * moving, and starting the same animation over from where it stands makes the motion stop and go.
 */
export function comfortScrollInFlight(
  last: { target: number; at: number } | null,
  target: number,
  now: number,
): boolean {
  return last !== null && Math.abs(last.target - target) <= 2 && now - last.at >= 0 && now - last.at < CARET_COMFORT_SCROLL_MS;
}

const DEFAULT_LAST_LINE_UNITS = 18;
const EDITOR_FONT_SIZE = 16;

function visualWidthUnits(str: string): number {
  let units = 0;
  for (let i = 0; i < str.length; i += 1) {
    units += str.charCodeAt(i) >= 0x1100 ? 1 : 0.55;
  }
  return units;
}

/**
 * True when the caret sits on the entry's last visual line: no newline follows it, and inside a
 * long soft-wrapped paragraph the caret is estimated to be on the final wrapped visual line (or at
 * the very end of the text).
 */
export function caretOnLastLine(text: string, selectionEnd: number, editorWidthPx?: number): boolean {
  if (selectionEnd < 0) return false;
  const clamped = Math.min(text.length, selectionEnd);
  const tail = text.slice(clamped);
  if (tail.includes('\n')) return false;
  if (tail.length === 0) return true;
  const lastNewline = clamped > 0 ? text.lastIndexOf('\n', clamped - 1) : -1;
  const paragraph = text.slice(lastNewline + 1);
  const offsetInParagraph = clamped - (lastNewline + 1);
  const lineCapacity = editorWidthPx && editorWidthPx > 0
    ? Math.max(8, (editorWidthPx / EDITOR_FONT_SIZE) * 0.95)
    : DEFAULT_LAST_LINE_UNITS;
  const paraUnits = visualWidthUnits(paragraph);
  if (paraUnits <= lineCapacity) return true;
  const caretUnits = visualWidthUnits(paragraph.slice(0, offsetInParagraph));
  const lastLineIndex = Math.floor((paraUnits - 0.001) / lineCapacity);
  const caretLineIndex = Math.floor(caretUnits / lineCapacity);
  return caretLineIndex >= lastLineIndex;
}

/**
 * Where to scroll so the caret's line rests on the comfort line, or null to leave the list alone: when that line is
 * at or above the comfort line (short entry, caret moved up), or when the move would be backwards. All values are in
 * list content coordinates; `viewportHeight` is the list's visible height right now (soft keyboard included).
 */
export function caretComfortScrollTarget({ caretBottom, scrollOffset, viewportHeight, contentHeight }: {
  caretBottom: number;
  scrollOffset: number;
  viewportHeight: number;
  contentHeight: number;
}): number | null {
  if (!(viewportHeight > 0) || !Number.isFinite(caretBottom)) return null;
  const comfort = viewportHeight * CARET_COMFORT_LINE;
  if (caretBottom - scrollOffset <= comfort + 2) return null;
  let target = caretBottom - comfort;
  if (contentHeight > 0) target = Math.min(target, Math.max(0, contentHeight - viewportHeight));
  target = Math.round(target);
  return target > scrollOffset + 2 ? target : null;
}
