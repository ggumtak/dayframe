// Stored data and readers are shared by mobile sync and the edge function.
// Temporal, editing and display stay in the mobile model.
import { parseRecordDate, reviewSaturdayKey } from './recordDate.ts';

export const MAX_DIARY_CHARS = 50_000;
export const MAX_MISTAKE_RAW_CHARS = 2_000;
export const MAX_MISTAKE_SUMMARY_CHARS = 400;
export const MAX_FIX_PLAN_CHARS = 2_000;
export const MAX_COMMITMENT_CHARS = 2_000;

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
    if (!parseRecordDate(key) || !isRecord(item)) continue;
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

/** Adds text to the end of an entry. Null when all of it doesn't fit: a caller must then keep the text where it was. */
export function joinDiaryText(current: string, addition: string): string | null {
  const text = addition.trim();
  const next = !text ? current : current.trim() ? `${current.trimEnd()}\n\n${text}` : text;
  return next.length > MAX_DIARY_CHARS ? null : next;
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

export const EMPTY_MISTAKE_STATE: MistakeStoreState = { entries: [], reviews: {} };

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
      if (typeof item.date !== 'string') continue;
      const dateObj = parseRecordDate(item.date);
      if (!dateObj) continue;
      if (typeof item.rawText !== 'string' || !item.rawText.trim()) continue;
      const weekSaturday = reviewSaturdayKey(parseRecordDate(item.weekSaturday) ?? dateObj);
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
        date: item.date,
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
      const sat = parseRecordDate(key);
      if (!sat || !isRecord(item)) continue;
      const weekSaturday = reviewSaturdayKey(sat);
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

// Edits. They spread what is stored, so a field this version does not know stays with its row.

export function addMistakeEntry(
  state: MistakeStoreState,
  input: { id: string; date: string; rawText: string; nowIso: string },
): MistakeStoreState {
  const dateObj = parseRecordDate(input.date);
  const trimmed = input.rawText.trim().slice(0, MAX_MISTAKE_RAW_CHARS);
  if (!dateObj || !trimmed) return state;
  const weekSaturday = reviewSaturdayKey(dateObj);
  const entry: MistakeEntry = {
    id: input.id,
    date: input.date,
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
    ...state,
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
  const sat = parseRecordDate(weekSaturday);
  if (!sat) return state;
  const key = reviewSaturdayKey(sat);
  const bounded = weeklyCommitment.slice(0, MAX_COMMITMENT_CHARS);
  const existing = state.reviews[key];
  if (existing && existing.weeklyCommitment === bounded) return state;
  return {
    ...state,
    reviews: {
      ...state.reviews,
      [key]: {
        ...existing,
        weekSaturday: key,
        weeklyInsight: existing?.weeklyInsight ?? null,
        weeklyCommitment: bounded,
        organizedAt: existing?.organizedAt ?? null,
        updatedAt: nowIso,
      },
    },
  };
}
