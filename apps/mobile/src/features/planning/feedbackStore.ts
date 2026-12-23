import { recordOwner } from '@/features/sync/storage';
import { createLocalStore } from '@/lib/localStore';
import { warnLocalWrite } from '@/lib/toast';

import {
  feedbackDomain, hydrateFeedbacks, parseFeedbacks, resolveFeedbackCopy, type ScheduleFeedbacks, writeFeedback,
} from '../../../../../packages/shared/scheduleFeedback';

export const feedbackStore = createLocalStore<ScheduleFeedbacks>({
  key: feedbackDomain,
  initial: {},
  parse: raw => parseFeedbacks(JSON.parse(raw)),
  mergeOnHydrate: hydrateFeedbacks,
  accountScoped: true,
  // The text stays in memory, and the next sync or edit retries the write.
  onError: warnLocalWrite,
});

/** False when `owner` is no longer the open account: its draft must not reach the next one. */
export function saveFeedback(owner: string, date: string, text: string, expected: string): boolean {
  if (recordOwner() !== owner) return false;
  feedbackStore.set(map => writeFeedback(map, date, text, expected));
  return true;
}

export function resolveFeedback(owner: string, date: string, copy: string, restore: boolean) {
  if (recordOwner() === owner) feedbackStore.set(map => resolveFeedbackCopy(map, date, copy, restore));
}
