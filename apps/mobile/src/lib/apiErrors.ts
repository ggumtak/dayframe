// Failure kinds for the Dayframe API, kept free of React Native so the retry rules can be tested with node:test.

/** An HTTP failure from the Dayframe API, carrying the stable error `code` from the contract. */
export class ApiFailure extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields?: string[];

  constructor(status: number, code: string, message: string, fields?: string[]) {
    super(message);
    this.name = 'ApiFailure';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

/** True when the server answered and a retry cannot change that answer. */
export function isPermanentFailure(error: unknown): boolean {
  return error instanceof ApiFailure && error.status >= 400 && error.status < 500 && error.status !== 429;
}

/** Thrown when a queued mutation is cancelled because local account data was cleared (sign-out or account switch). */
export class MutationAbortedError extends Error {
  constructor() {
    super('Mutation cancelled on account clear');
    this.name = 'MutationAbortedError';
  }
}

/** True when no answer arrived at all (offline, timed out): the write is still valid and should wait for the network. */
export function isUnreachable(error: unknown): boolean {
  return !(error instanceof ApiFailure) && !(error instanceof MutationAbortedError);
}

/**
 * Whether a queued write should be tried again. Only an answer that no retry can change drops it. A rejected
 * session (401) is not one: the write waits until the owner signs in again, while the read that got the same 401
 * signs the app out.
 */
export function shouldRetryWrite(error: unknown): boolean {
  if (error instanceof MutationAbortedError) return false;
  if (error instanceof ApiFailure && error.status === 401) return true;
  return !isPermanentFailure(error);
}

/** True when the server rejected only the named input field (an older server that does not know it yet). */
export function rejectsField(error: unknown, field: string): boolean {
  return error instanceof ApiFailure && error.code === 'INVALID_INPUT'
    && (error.fields ?? []).some((issue) => issue.includes(field));
}

/** True when the server answered with a 5xx: worth retrying, but a write that keeps getting one is stuck. */
export function isServerError(error: unknown): boolean {
  return error instanceof ApiFailure && error.status >= 500;
}

/** Consecutive 5xx answers after which a queued write counts as stalled (logged once, "동기화 지연" shown). */
export const STALLED_WRITE_FAILURES = 8;

/** Longest wait between two tries of a queued write the server keeps rejecting with a 5xx. */
export const WRITE_RETRY_CAP_MS = 5 * 60_000;

/**
 * Backoff for queued writes: doubling from 1 s, up to 5 min while the server answers with a 5xx and 30 s otherwise
 * (an unreachable server comes back without notice, a failing one does not).
 */
export function writeRetryDelay(attempt: number, error: unknown): number {
  return Math.min(1000 * 2 ** attempt, isServerError(error) ? WRITE_RETRY_CAP_MS : 30_000);
}

/**
 * Counts each queued write's consecutive 5xx failures. `failed` returns true exactly once per write: the time its
 * run first reaches `STALLED_WRITE_FAILURES`, so the caller logs it once. Any other failure breaks the run; `settled`
 * forgets a write that landed or was dropped. `stalled` is true while any write's run is at the threshold.
 */
export class WriteStallTracker {
  private readonly runs = new Map<number, number>();
  private readonly logged = new Set<number>();
  private readonly threshold: number;

  constructor(threshold = STALLED_WRITE_FAILURES) {
    this.threshold = threshold;
  }

  failed(id: number, error: unknown): boolean {
    const run = isServerError(error) ? (this.runs.get(id) ?? 0) + 1 : 0;
    if (run === 0) this.runs.delete(id);
    else this.runs.set(id, run);
    if (run < this.threshold || this.logged.has(id)) return false;
    this.logged.add(id);
    return true;
  }

  settled(id: number): void {
    this.runs.delete(id);
    this.logged.delete(id);
  }

  clear(): void {
    this.runs.clear();
    this.logged.clear();
  }

  get stalled(): boolean {
    for (const run of this.runs.values()) if (run >= this.threshold) return true;
    return false;
  }
}
