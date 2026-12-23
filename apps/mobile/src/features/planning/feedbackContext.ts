import { flushRecordEditors, recordOwner, recordStorage } from '@/features/sync/storage';
import { Temporal } from '@/lib/dates';

import { feedbackDomain, parseFeedbacks, writeFeedback } from '../../../../../packages/shared/scheduleFeedback';
import { parseRecordDate } from '../../../../../packages/shared/recordDate';
import { DraftChanged } from './draft';
import { feedbackStore } from './feedbackStore';

/** The main text only, never the other copies, for an AI request whose writing switch is on. */
export async function feedbackContext(owner: string, today: string, selected?: string) {
  if (recordOwner() !== owner) return [];
  flushRecordEditors();
  // Read through the record queue: the screen that keeps the store loaded may never have opened.
  const raw = await recordStorage.getItem(feedbackDomain);
  let map: ReturnType<typeof parseFeedbacks>;
  try { map = parseFeedbacks(JSON.parse(raw ?? '{}')); } catch { return []; }
  if (recordOwner() !== owner) return [];
  const dates = new Set([today, Temporal.PlainDate.from(today).subtract({ days: 1 }).toString()]);
  if (selected && selected < today && parseRecordDate(selected)) dates.add(selected);
  return [...dates].map(date => ({ owner, date, text: map[date]?.content ?? '' }));
}

/** Writes an approved preview, only while the text it was made from is still the one stored. */
export async function applyFeedback(owner: string, { date, text, expected }: { date: string; text: string; expected: string }) {
  flushRecordEditors();
  await feedbackStore.commit(map => {
    if (recordOwner() !== owner || (map[date]?.content ?? '') !== expected) throw new DraftChanged();
    return writeFeedback(map, date, text, expected);
  });
}
