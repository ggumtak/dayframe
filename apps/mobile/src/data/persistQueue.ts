import type { PersistedClient } from '@tanstack/react-query-persist-client';

type Writes = PersistedClient['clientState']['mutations'];

// React Query dehydrates again for every cache notification, including unrelated reads, retry
// counts and pause/resume. Only the membership and payload of the outbox need an urgent save.
function sameQueue(a: Writes, b: Writes) {
  return a.length === b.length && a.every((item, i) => {
    const next = b[i];
    return item.state === next.state || (item.state.submittedAt === next.state.submittedAt
      && item.mutationKey === next.mutationKey && item.state.variables === next.state.variables);
  });
}

/**
 * One ordered writer for the existing cache row. Collapse synchronous bursts before serializing,
 * and keep only the newest snapshot behind an outstanding write. Query-only traffic stays throttled.
 * A transition to zero mutations is urgent too: a restart must not replay a settled queue.
 */
export function createPersistQueue(
  write: (snapshot: PersistedClient) => Promise<void>, remove: () => Promise<void>, onFailure: () => void,
  delay = 4000,
) {
  let latest: PersistedClient | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: Promise<boolean> | undefined;
  let pending: Writes = [];
  let urgent = false;
  let generation = 0;
  let failed = false;
  const stopTimer = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    urgent = false;
  };
  const throttle = () => {
    timer ??= setTimeout(() => { void flush(); }, delay);
  };
  const drain = async (epoch: number) => {
    while (latest && epoch === generation) {
      const snapshot = latest;
      latest = undefined;
      try {
        await write(snapshot);
        failed = false;
      } catch {
        if (epoch !== generation) return false;
        latest ??= snapshot;
        throttle();
        if (!failed) onFailure();
        failed = true;
        return false;
      }
    }
    return epoch === generation;
  };

  function flush(): Promise<boolean> {
    stopTimer();
    if (active) return active;
    const epoch = generation;
    const run = Promise.resolve().then(() => drain(epoch)).finally(() => {
      if (active !== run) return;
      active = undefined;
      // A notification can land between the final await and this callback.
      if (latest && !timer) void flush();
    });
    active = run;
    return run;
  }

  function persistClient(snapshot: PersistedClient) {
    const writes = snapshot.clientState.mutations;
    const changed = !sameQueue(pending, writes);
    pending = writes;
    latest = snapshot;
    if (active || urgent) return;
    if (!changed) {
      throttle();
      return;
    }
    // One turn joins the pending event with onMutate's optimistic query edits, including async
    // cancellation of stale fetches. A second tap cannot push this deadline back.
    stopTimer();
    urgent = true;
    timer = setTimeout(() => { void flush(); }, 0);
  }

  function removeClient() {
    generation++;
    latest = undefined;
    pending = [];
    failed = false;
    stopTimer();
    // A previous account's in-flight write must finish before deletion and any later account's save.
    const cleared = (active ?? Promise.resolve()).then(remove);
    const barrier = cleared.then(() => true, () => false).finally(() => {
      if (active !== barrier) return;
      active = undefined;
      if (latest) void flush();
    });
    active = barrier;
    return cleared;
  }

  async function flushThroughLatest() {
    const epoch = generation;
    do {
      if (!await flush() || epoch !== generation) return false;
    } while (active || latest);
    return true;
  }

  // A restored write might finish before the first notification we receive. Its removal still
  // needs to reach disk immediately, even if the first new snapshot already has an empty queue.
  function restored(snapshot?: PersistedClient) {
    pending = snapshot?.clientState.mutations ?? [];
  }

  return { persistClient, removeClient, restored, flush: flushThroughLatest };
}
