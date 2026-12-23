import { type DoneStep, isBreakStepId } from './plan.ts';

/** A stretch shorter than this is not kept as focus time, as with the focus timer. */
export const MIN_FOCUS_SECONDS = 60;
/** The server's bounds for a focus session's planned length. */
const PLANNED_MIN = 60;
const PLANNED_MAX = 8 * 60 * 60;
/** What could not be recorded in this long (two weeks offline, a habit that never loads) is given up. */
export const PENDING_KEEP_MS = 14 * 24 * 60 * 60_000;

/**
 * One finished routine (or 뽀모도로 focus round) on its way to the server. It is stored on this device before the
 * engine lets go of it and stays until each part is through, so a run recorded offline or a process killed half way
 * loses nothing, and each part is sent once.
 */
export interface PendingDone extends DoneStep {
  /** The same entry read twice is kept once. */
  key: string;
  /** The focus session's id, fixed when the entry is first kept, so a retry never writes a second one ('' : none). */
  focusId: string;
  /** The habit check-in is queued (a 뽀모도로 round has none to make). */
  checked: boolean;
  /** Its 뽀모도로 set is counted, though the check-in still waits for the habit's history. */
  counted?: boolean;
  /** The focus session was created on the server (still running until `focusDone`). */
  focusStarted: boolean;
  /** The focus session is finished on the server, or there is no focus time to keep. */
  focusDone: boolean;
}

export const doneKey = (step: DoneStep): string =>
  `${step.id}:${step.round ? 'round' : 'habit'}:${step.startedAt}:${step.endedAt}`;

export const focusSeconds = (step: DoneStep): number => Math.round((step.endedAt - step.startedAt) / 1000);

/** The planned length sent with the focus session, inside the server's bounds. */
export function plannedSeconds(step: DoneStep): number {
  const planned = step.seconds > 0 ? step.seconds : focusSeconds(step);
  return Math.min(PLANNED_MAX, Math.max(PLANNED_MIN, Math.round(planned)));
}

/** Adds what the engine just handed over; an entry already held (read again after a restart) is not added twice, and synthetic break steps are ignored. */
export function addDone(queue: PendingDone[], done: DoneStep[], newId: () => string): PendingDone[] {
  const known = new Set(queue.map((entry) => entry.key));
  const next = [...queue];
  for (const step of done) {
    if (isBreakStepId(step.id)) continue;
    const key = doneKey(step);
    if (known.has(key)) continue;
    known.add(key);
    const focus = focusSeconds(step) >= MIN_FOCUS_SECONDS;
    next.push({
      id: step.id, startedAt: step.startedAt, endedAt: step.endedAt, seconds: step.seconds,
      ...(step.round ? { round: true } : {}),
      key, focusId: focus ? newId() : '', checked: !!step.round, focusStarted: false, focusDone: !focus,
    });
  }
  return next;
}

export const isSettled = (entry: PendingDone): boolean => entry.checked && entry.focusDone;

/** What still has something to send, and is not too old to bother with. */
export function prunePending(queue: PendingDone[], now: number): PendingDone[] {
  return queue.filter((entry) => !isSettled(entry) && now - entry.endedAt < PENDING_KEEP_MS);
}

/**
 * Builds the pruned queue to persist after processing index `currentIndex` of an immutable `initialQueue` snapshot,
 * without mutating `initialQueue` or relying on `indexOf` lookups that can duplicate entries.
 */
export function reconcileCheckpoint(
  processed: readonly PendingDone[],
  initialQueue: readonly PendingDone[],
  currentIndex: number,
  now: number,
): PendingDone[] {
  return prunePending([...processed, ...initialQueue.slice(currentIndex + 1)], now);
}

/** Reads the stored queue; anything malformed or synthetic break entries are dropped. */
export function parsePending(raw: string | null | undefined): PendingDone[] {
  try {
    const value: unknown = JSON.parse(raw ?? '[]');
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is PendingDone => {
      if (!item || typeof item !== 'object') return false;
      const entry = item as PendingDone;
      return typeof entry.id === 'string' && !isBreakStepId(entry.id) && typeof entry.key === 'string' && typeof entry.focusId === 'string'
        && Number.isFinite(entry.startedAt) && Number.isFinite(entry.endedAt) && Number.isFinite(entry.seconds)
        && typeof entry.checked === 'boolean' && typeof entry.focusStarted === 'boolean'
        && typeof entry.focusDone === 'boolean';
    });
  } catch {
    return [];
  }
}
