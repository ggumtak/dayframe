import { recordStorage } from '@/features/sync/storage';
import { readPreference, useParsedPreference, writePreference } from '@/features/settings/accountPreferences';

import { type AiModelId, currentModel, DEFAULT_MODEL } from './models';
import type { WeeklyReview } from './schemas';
import type { ReviewRange } from './review';

// AI settings that are not secret: the chosen model and the day window for 하루 계획. Shared within the account.
export interface AiPrefs {
  model: AiModelId;
  /** 하루 시작 / 하루 끝, minutes after midnight. */
  dayStart: number;
  dayEnd: number;
}

const KEY = 'dayframe-ai-prefs-v1';
const DEFAULTS: AiPrefs = { model: DEFAULT_MODEL, dayStart: 9 * 60, dayEnd: 22 * 60 };

function accept(raw: unknown): Partial<AiPrefs> {
  if (typeof raw !== 'object' || raw === null) return {};
  const value = raw as Record<string, unknown>;
  const minutes = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 24 * 60 ? v : undefined);
  const result: Partial<AiPrefs> = {};
  const model = currentModel(value.model);
  if (model) result.model = model;
  const start = minutes(value.dayStart);
  const end = minutes(value.dayEnd);
  if (start !== undefined && end !== undefined && end > start) Object.assign(result, { dayStart: start, dayEnd: end });
  return result;
}

function parse(raw: string | null): AiPrefs {
  try { return { ...DEFAULTS, ...accept({ ...DEFAULTS, ...JSON.parse(raw ?? '{}') }) }; } catch { return DEFAULTS; }
}
export const readAiPrefs = async () => parse(await readPreference(KEY));
export const useAiPrefs = () => useParsedPreference(KEY, parse);
export function setAiPrefs(patch: Partial<AiPrefs>): void {
  void writePreference(KEY, JSON.stringify(patch)).catch(() => {});
}

// The last weekly review, so reopening the screen shows it again without a new (paid) request.
const REVIEW_KEY = 'dayframe-ai-review-v1';

export interface CachedReview {
  range: ReviewRange;
  createdAt: string;
  model: AiModelId;
  usage: { input: number; output: number };
  review: WeeklyReview;
}

export async function readCachedReview(): Promise<CachedReview | null> {
  try {
    const raw = await recordStorage.getItem(REVIEW_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as CachedReview;
    if (!value || !value.review || typeof value.review.headline !== 'string' || !value.range) return null;
    return { ...value, model: currentModel(value.model) ?? DEFAULT_MODEL };
  } catch {
    return null;
  }
}

export function saveCachedReview(review: CachedReview): void {
  recordStorage.setItem(REVIEW_KEY, JSON.stringify(review)).catch(() => {});
}
