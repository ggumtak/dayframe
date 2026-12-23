// Pure coordination helpers for the TanStack Query write queue and startup session claim.
// Kept free of React Native so every concurrency and invalidation edge case can be tested with node:test.

export type QueryKeyLike = readonly unknown[];

/**
 * Accumulates query keys whose invalidation was deferred while another write was still pending,
 * and drains the deduplicated union once the last write settles.
 */
export class SettleQueue {
  private readonly pending = new Map<string, QueryKeyLike>();

  add(...queryKeys: QueryKeyLike[]): void {
    for (const queryKey of queryKeys) {
      this.pending.set(JSON.stringify(queryKey), queryKey);
    }
  }

  /**
   * Records `queryKeys` and, when `activeWrites <= 1` (the currently-settling write is the last),
   * drains and returns every accumulated key. Otherwise keeps them queued and returns null.
   */
  collect(activeWrites: number, ...queryKeys: QueryKeyLike[]): QueryKeyLike[] | null {
    this.add(...queryKeys);
    if (activeWrites > 1) return null;
    const keys = [...this.pending.values()];
    this.pending.clear();
    return keys;
  }

  clear(): void {
    this.pending.clear();
  }

  get size(): number {
    return this.pending.size;
  }
}

/**
 * Prevents hydrated offline mutations (`resumeWrites`) from racing account ownership checks
 * (`claimLocalData` / `signOut`). `waitReady()` suspends until initial auth resolves and every
 * in-flight claim/cleanup has finished.
 */
export class SessionClaimGate {
  private initialSettled: boolean;
  private resolveInitial: (() => void) | null = null;
  private initialPromise: Promise<void>;
  private activeClaims = 0;
  private claimChain: Promise<void> = Promise.resolve();
  private accountId: string | null = null;

  constructor(waitForInitial: boolean) {
    this.initialSettled = !waitForInitial;
    if (waitForInitial) {
      this.initialPromise = new Promise<void>((resolve) => {
        this.resolveInitial = resolve;
      });
    } else {
      this.initialPromise = Promise.resolve();
    }
  }

  get claimedAccountId(): string | null {
    return this.accountId;
  }

  /** Registers an in-flight claim or sign-out cleanup so `waitReady()` waits for it to finish. */
  trackClaim(promise: Promise<unknown>): void {
    this.activeClaims += 1;
    const settled = promise.then(() => {}, () => {}).finally(() => {
      this.activeClaims = Math.max(0, this.activeClaims - 1);
    });
    this.claimChain = this.claimChain.then(() => settled);
  }

  /** Records the resolved account ownership (or null when signed out) and opens the initial startup gate. */
  setAccount(accountId: string | null): void {
    this.accountId = accountId;
    if (!this.initialSettled) {
      this.initialSettled = true;
      this.resolveInitial?.();
      this.resolveInitial = null;
    }
  }

  /** Resolves once initial auth settlement and every tracked claim/cleanup has finished. */
  async waitReady(): Promise<string | null> {
    if (!this.initialSettled) await this.initialPromise;
    while (this.activeClaims > 0) {
      await this.claimChain;
    }
    return this.accountId;
  }
}

/** Resolves once `count` reaches zero, checked at each notification, or after `ms`. Leaves no timer or listener behind. */
export function untilNone(count: () => number, subscribe: (notify: () => void) => () => void, ms: number): Promise<void> {
  return new Promise((resolve) => {
    if (!count()) return resolve();
    const finish = () => {
      clearTimeout(timer);
      stop();
      resolve();
    };
    const timer = setTimeout(finish, ms);
    const stop = subscribe(() => {
      if (!count()) finish();
    });
  });
}
