import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { useSession } from '@/data/session';
import {
  accessPlanningDrafts, onRecordChange, planningDraftConflicts, planningDraftsProtection, planningDraftsSnapshot,
  retryPlanningDrafts,
} from '@/features/sync/storage';

import { draftConflictPrefix, planningDraft, planningDraftsPrefix } from './draft';
import { planningDraftKey, type PlanningDraft } from './extras';

const NO_COPIES: PlanningDraft[] = [];

/**
 * The evening draft for `date`, read from disk even offline. Only the planning screen uses it: Today never loads
 * the drafts book. `draft`: undefined while loading, null when there is none, otherwise the draft.
 * `blocked`: a newer version saved this day's draft; this one can neither read nor replace it.
 */
export function usePlanningDraft(date: string) {
  const { account } = useSession();
  const owner = account?.id ?? '';
  const subscribe = useCallback((notify: () => void) => onRecordChange(planningDraftsPrefix(owner), notify), [owner]);
  const read = useCallback(() => planningDraftsSnapshot(owner), [owner]);
  const book = useSyncExternalStore(subscribe, read, read);
  const [failure, setFailure] = useState('');
  const load = useCallback(() => {
    if (!owner) return;
    void accessPlanningDrafts(owner).catch(() => setFailure(owner));
  }, [owner]);
  useEffect(() => { if (read() === undefined) load(); }, [read, load]);
  const error = book === null || (!book && !!owner && failure === owner);
  const blocked = !!book && !!planningDraftsProtection(owner)?.has(planningDraftKey(date));
  const draft: PlanningDraft | null | undefined = error || blocked ? null : !book ? undefined : planningDraft(book, date) ?? null;
  return {
    owner, draft, blocked, error,
    retry: () => { setFailure(''); retryPlanningDrafts(owner); load(); },
  };
}

/**
 * Local copies of drafts for `date` that lost to a save on another device. Read once when a screen shows them,
 * and again only when copies are written or removed (never on every sync). Copies before `today` are dropped.
 */
export function useDraftConflicts(owner: string, date: string, today: string) {
  const [copies, setCopies] = useState<{ key: string; list: PlanningDraft[] }>({ key: '', list: NO_COPIES });
  const key = owner + '\n' + date + '\n' + today;
  useEffect(() => {
    if (!owner) return;
    let live = true;
    const read = () => {
      planningDraftConflicts(owner, date, today)
        .then(list => { if (live) setCopies({ key, list: list.length ? list : NO_COPIES }); })
        .catch(() => { /* Unavailable after an account change: nothing to show. */ });
    };
    read();
    const off = onRecordChange(draftConflictPrefix(owner), read);
    return () => { live = false; off(); };
  }, [owner, date, today, key]);
  return copies.key === key ? copies.list : NO_COPIES;
}
