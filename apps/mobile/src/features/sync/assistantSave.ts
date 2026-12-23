import { useCallback, useSyncExternalStore } from 'react';

import { auth } from '@/lib/auth';
import { env } from '@/lib/env';

import { dayKeys, dayTransaction, equalData, readDayData, sameAssignments,
  type DayData, type DayHabit, type Removal } from '../../../../../packages/shared/dayChanges';
import { syncFetchJson } from './http';
import { exchangeRecords, onRecordChange, recoveryRow, syncedRows } from './storage';

export function useRecovery(owner: string, key: string) {
  const read = () => recoveryRow(owner, key);
  const subscribe = useCallback((notify: () => void) => onRecordChange(key, notify), [key]);
  return useSyncExternalStore(subscribe, read, read);
}

export function accountRpc<T>(owner: string, name: string, input: object, signal?: AbortSignal) {
  return syncFetchJson<T>({
    url: env.supabaseUrl + '/rest/v1/rpc/' + name, method: 'POST', apikey: env.supabaseKey,
    body: JSON.stringify(input), accountId: owner, signal: signal ?? new AbortController().signal,
    errorLabel: 'Account save failed', getSession: () => auth.getSession(), refreshSession: () => auth.refreshSession(),
  });
}

export async function refreshAccount(owner: string) {
  await drainAccount(owner, 8);
}

export async function drainAccount(owner: string, limit = 256) {
  // Bound the loop if another device is actively editing. Normal sync will continue.
  for (let i = 0; i < limit; i++) {
    if (!await exchangeRecords(owner, (known, changes) =>
      accountRpc(owner, 'dayframe_exchange_records', { known, changes }))) return true;
  }
  return false;
}

// One atomic, revision-guarded day-type transaction (assistant and 하루 유형 관리). An undo may also pin all three
// revisions it was previewed from, so what the owner confirmed is exactly what is replayed.
export async function saveDays(owner: string, habits: DayHabit[], request:
  { changes: Removal[]; preview: DayData; revisions?: number[]; results: unknown[] } | { undoRevision: number; revisions?: number[] }) {
  const rows = syncedRows(owner, dayKeys);
  const undo = 'undoRevision' in request;
  const revisions = rows.map(r => r?.revision ?? 0);
  if (undo ? request.undoRevision !== rows[2]?.revision || (request.revisions !== undefined && !equalData(request.revisions, revisions))
    : !equalData(request.revisions, revisions) || !sameAssignments(request.preview, readDayData(rows[0]?.payload, rows[1]?.payload))) throw new Error('Stale');
  const { updates, results } = dayTransaction(rows, habits, undo ? 'undo' : request.changes);
  if (!undo && !equalData(results, request.results)) throw new Error('Changed preview');
  if (await accountRpc(owner, 'dayframe_save_day_types', { updates }) !== true) throw new Error('Save failed');
  // The server already committed. A delayed pull must not encourage a duplicate submission.
  return refreshAccount(owner).then(() => true, () => false);
}

export async function saveMemo(owner: string, op: { key: string; revision: number; value: unknown; prior: unknown }) {
  const { key, revision, value } = op;
  const [row] = syncedRows(owner, [key]);
  if ((row?.revision ?? 0) !== revision || !equalData(row?.payload ?? null, op.prior ?? null)) throw new Error('Stale');
  const saved = await accountRpc<number>(owner, 'dayframe_save_weekly_memo',
    { record_name: key, expected: revision, memo: value });
  if (saved !== revision + 1) throw new Error('Changed');
  return refreshAccount(owner).then(() => true, () => false);
}
