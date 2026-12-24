import type { QueryCacheNotifyEvent } from '@tanstack/react-query';

import type { HabitLog, Page } from '../lib/shared.ts';

// A missing date is meaningful only after the server has returned the last page, in log_date.desc order.
// Do not apply the generic 5,000-row cap to a read that can cause writes or a destructive goal change.
export function addHistory(id: string, all: HabitLog[], rows: readonly HabitLog[]) {
  for (const row of rows) {
    if (row.habit_id !== id || !['completed', 'frozen', 'skipped'].includes(row.status)
      || !Number.isSafeInteger(row.count) || row.count < 0 || !/^\d{4}-\d{2}-\d{2}$/.test(row.log_date)
      || (all.length && all[all.length - 1].log_date <= row.log_date)) {
      throw new Error('Invalid habit log order');
    }
    all.push(row);
  }
  return all;
}

export async function readHabitHistory(id: string, read: (offset: number, limit: number) => Promise<Page<HabitLog>>) {
  const all: HabitLog[] = [];
  const limit = 100;
  for (;;) {
    const { items, nextOffset } = await read(all.length, limit);
    if (!Array.isArray(items) || items.length > limit) throw new Error('Invalid habit log page');
    addHistory(id, all, items);
    if (nextOffset === null) return all;
    if (items.length !== limit || nextOffset !== all.length) throw new Error('Incomplete habit log page');
  }
}

// Trust belongs to the actual array. A restore, a partial import, a recent-only query or a failed refresh
// must never acquire permission to write auto marks merely because React Query reports success.
type Coverage = { from: string; live: boolean };
const coverage = new WeakMap<object, Coverage>();
const FULL = 'full';
export const markHistory = (logs: HabitLog[], from = FULL) => coverage.set(logs, { from, live: from === FULL });
export const historyFrom = (logs: unknown) => Array.isArray(logs) ? coverage.get(logs)?.from : undefined;

/** Failure invalidates authority to auto-write, not the last successful contents. An optimistic
 * edit can change query.status back to success, so this must also live on the array itself. */
export function staleHistory(logs: unknown) {
  const proof = Array.isArray(logs) && coverage.get(logs);
  if (proof) proof.live = false;
}

export function inheritHistory(before: readonly unknown[], after: readonly unknown[]) {
  const proof = coverage.get(before);
  if (proof) coverage.set(after, proof);
}

export function provenHistoryQuery(key: readonly unknown[], data: unknown) {
  return key[0] === 'habit-logs' && key.length === 2 && historyFrom(data) !== undefined;
}

/** Only a complete network response can restore automatic writes. In particular, local cache
 * patches (including optimistic manual taps) do not count as a successful refresh. */
export function trackHabitHistory(event: QueryCacheNotifyEvent) {
  if (event.type !== 'updated') return;
  const { queryKey, state } = event.query;
  if (queryKey[0] !== 'habit-logs' || queryKey.length !== 2) return;
  if (event.action.type === 'success' && !event.action.manual && Array.isArray(state.data)) markHistory(state.data);
  if (event.action.type === 'error' || event.action.type === 'failed') staleHistory(state.data);
}

type ReadState = {
  data?: HabitLog[];
  status: string;
  fetchStatus: string;
  fetchFailureCount: number;
  isInvalidated: boolean;
};

export function availableHistory(state: ReadState | undefined, date: string, automatic = false): HabitLog[] | undefined {
  if (!state?.data) return;
  const proof = coverage.get(state.data);
  if (!proof) return;
  if (automatic) {
    if (!proof.live || state.status !== 'success' || state.fetchFailureCount
      || state.fetchStatus !== 'idle' || state.isInvalidated) return;
  } else if (proof.from !== FULL && date < proof.from) return;
  return state.data;
}

export function cachedHistoryStart(data: unknown, cutoff: string): string | undefined {
  const from = historyFrom(data);
  return !from ? undefined : from === FULL || from < cutoff ? cutoff : from;
}
