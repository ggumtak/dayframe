import type { api } from '../lib/api.ts';

export type Receipt = { created_at: string; version: string };
export type StepLogIntent = { owner: string; habitId: string; date: string } & (
  { mode: 'insert'; cancelled?: boolean } | { mode: 'undo'; receipt: Receipt }
);

// This is also the mutation function on cold resume. Never dispatch an ordinary log write here.
export async function sendStepLog(client: Pick<typeof api, 'insertStepLog' | 'undoStepLog'>, intent: StepLogIntent) {
  const { owner, habitId, date } = intent;
  if (!owner) return null;
  if (intent.mode === 'undo') {
    const response = await client.undoStepLog(owner, habitId, date, intent.receipt);
    return (response as { deleted?: boolean } | null)?.deleted === true;
  }
  if (intent.mode !== 'insert' || intent.cancelled) return null;
  const result = await client.insertStepLog(owner, habitId, date) as { inserted?: boolean; receipt?: Receipt } | null;
  const row = result?.receipt;
  if (result?.inserted !== true || !row || typeof row.created_at !== 'string'
    || !Number.isFinite(Date.parse(row.created_at)) || typeof row.version !== 'string' || !/^[0-9]{1,10}$/.test(row.version)) return null;
  return { created_at: row.created_at, version: row.version };
}
