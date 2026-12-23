import type { FocusSession } from '../../../../../packages/shared/types.ts';
import { isMeditation, type Settlement, type Resolution, type Meditation } from './state.ts';

export type Frozen = Omit<Settlement, 'finished' | 'elapsed' | 'session' | 'target'> & {
  target: Settlement['target'] | null; name?: string; settings: Meditation; revision: number;
};
export type Receipt = {
  owner: string; id: string; started: number; finished: number; active: number; total: number;
  elapsed?: number; clockChanged?: boolean;
  outcome: 'natural' | 'save' | 'complete'; spec: Frozen;
  step: 'terminal' | 'focusPending' | 'unlinked' | 'focusSaved' | 'sending' | 'resolved' | 'review';
  row?: FocusSession; request?: Settlement; result?: Resolution;
};

export function completed(r: Receipt): FocusSession | undefined {
  if (!isMeditation(r.id) || !['natural', 'save', 'complete'].includes(r.outcome)
    || r.active < 60000 || r.active > r.total || r.total > 10800000 || (r.outcome === 'natural' && r.active !== r.total)) return;
  const start = new Date(r.started).toISOString();
  const t = r.spec.target;
  return { id: r.id, user_id: r.owner, created_at: start, started_at: start, status: 'completed',
    ended_at: new Date(r.started + r.active).toISOString(), planned_seconds: r.total / 1000,
    task_id: t?.kind === 'task' ? t.id : null, habit_id: t?.kind === 'habit' ? t.id : null };
}
/** Anything still to send. A row waiting for the owner needs no timer, and one not yet on the disk is only counted. */
export const waiting = (pending: number, receipts: readonly Receipt[]) =>
  pending > receipts.filter(r => r.step === 'review').length;
function matches(a: FocusSession, b: FocusSession) {
  return a.user_id === b.user_id && a.id === b.id && a.status === b.status && a.planned_seconds === b.planned_seconds
    && a.task_id === b.task_id && a.habit_id === b.habit_id && Date.parse(a.started_at) === Date.parse(b.started_at)
    && Date.parse(a.ended_at!) === Date.parse(b.ended_at!);
}
type IO = {
  current(): boolean;
  checkpoint(id: string, step: Receipt['step'], patch: Partial<Receipt>): Promise<void>;
  insert(row: FocusSession): Promise<void>;
  read(id: string): Promise<FocusSession | undefined>;
  missing(t: Settlement['target']): Promise<boolean>;
  apply(req: Settlement): Promise<Resolution>;
  refresh(r: Receipt): Promise<void>;
  ack(id: string): Promise<void>;
};

// The journal owns the cursor. Losing any reply resumes at the last durable boundary.
export async function reconcile(r: Receipt, io: IO) {
  const guard = () => { if (!io.current()) throw new Error('Owner changed'); };
  const save = async (patch: Partial<Receipt>) => {
    guard();
    await io.checkpoint(r.id, r.step, patch);
    guard();
    r = { ...r, ...patch };
  };
  guard();
  const t = r.spec.target;
  if (r.step === 'terminal') {
    const row = completed(r);
    if (!row) return io.ack(r.id);
    await save({ step: 'focusPending', row });
  }
  if (r.step === 'focusPending' || r.step === 'unlinked') {
    try { await io.insert(r.row!); }
    catch (error) {
      guard();
      const existing = await io.read(r.id);
      guard();
      if (!existing) {
        if ((error as { code?: string }).code !== 'INVALID_REFERENCE' || !t || r.step === 'unlinked' || !await io.missing(t)) throw error;
        await save({ step: 'unlinked', row: { ...r.row!, task_id: null, habit_id: null } });
        return reconcile(r, io);
      }
      if (!matches(r.row!, existing)) return save({ step: 'review', result: 'review' });
    }
    await save({ step: 'focusSaved' });
  }
  if (r.step === 'focusSaved') {
    if (t && r.outcome !== 'save' && (r.row?.task_id || r.row?.habit_id)) {
      const { zone, date, hour } = r.spec;
      if (t.kind === 'task' && (r.clockChanged || r.elapsed == null ||
        r.elapsed < r.active || Math.abs(r.finished - r.started - r.elapsed) > 60000)) {
        await save({ step: 'review', result: 'review' });
      } else await save({ step: 'sending', request: { zone, date, hour, session: r.id, target: t,
        elapsed: r.elapsed, finished: new Date(r.finished).toISOString() } });
    } else await save({ step: 'resolved', ...(t && r.outcome !== 'save' && { result: 'skipped' }) });
  }
  if (r.step === 'sending') {
    // Pre-ledger clients could have committed an untracked write and lost its reply.
    const result = r.request!.elapsed == null ? 'review' : await io.apply(r.request!);
    if (!['review', 'skipped', 'applied'].includes(result)) throw new Error('Invalid settlement');
    await save({ step: result === 'review' ? 'review' : 'resolved', result });
  }
  if (r.step === 'resolved' || r.step === 'review') {
    guard();
    await io.refresh(r);
    guard();
    if (r.step === 'resolved') await io.ack(r.id);
  }
}
