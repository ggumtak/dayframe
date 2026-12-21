import type { PersistedClient } from '@tanstack/react-query-persist-client';

import { historyFrom } from './habitHistory.ts';
import { MAX_CACHE_BYTES, restoreHistory, serializePersistedClient, utf8Bytes } from './persistTrim.ts';

type Disk = {
  setItem(key: string, value: string): Promise<unknown>;
  getItem(key: string): Promise<string | null>;
  removeItem(key: string): Promise<unknown>;
};
type Query = PersistedClient['clientState']['queries'][number];
type Snapshot = PersistedClient & { reuse?: { stamp: string; hashes: string[]; tasks?: Query } };
type Base = { day: string; queries: Map<string, Query>; stamp?: string };

// React Query shares unchanged task objects. Store the new order and only the edited rows.
// Keep this outside clientState: no reader can mistake an unresolved index list for live tasks.
function taskEdits(previous: Query, current: Query): Query | undefined {
  const before = previous.state.data;
  const after = current.state.data;
  if (!Array.isArray(before) || !Array.isArray(after) || !after.length) return;
  const index = new Map(before.map((row, i) => [row, i]));
  const data = after.map(row => index.get(row) ?? row);
  if (data.filter(row => typeof row === 'number').length < after.length / 2) return;
  return { ...current, state: { ...current.state, data } };
}

// The v1 row always stands alone for writes and rejected input. During a burst
// of writes to a large cache, store unchanged, refetchable queries just once. Never overwrite a
// referenced base: first commit the full row, then stage a new base, then commit a reference.
// A crash, missing base or rollback to a v1-only reader can at worst lose refetchable reads.
export function createCacheStorage(disk: Disk, key: string, newStamp: () => string, threshold = 128 * 1024) {
  const readsKey = key + '/reads';
  const corruptKey = key + '/corrupt';
  let base: Base | undefined;
  let hasReads = false;
  let lastPending = 0;

  async function write(client: PersistedClient, day: string) {
    const { queries, mutations } = client.clientState;
    if (mutations.length) lastPending = client.timestamp;
    // A fast connection can settle a tap before the next one. Save the empty queue immediately
    // without rewriting the whole cache twice per tap. Fold back on the next idle save.
    const inBurst = mutations.length > 0 || (base?.stamp && client.timestamp - lastPending < 4000);
    if (base && base.day === day && inBurst) {
      const reuse: Query[] = [];
      const changes: Query[] = [];
      let tasks: Query | undefined;
      for (const query of queries) {
        const previous = base.queries.get(query.queryHash);
        const unchanged = previous && previous.state.data === query.state.data
          && previous.state.dataUpdatedAt === query.state.dataUpdatedAt;
        if (unchanged) reuse.push(query);
        else if (previous && query.queryKey[0] === 'tasks' && query.queryKey[1] === 'open') {
          tasks = taskEdits(previous, query);
          if (!tasks) changes.push(query);
        } else changes.push(query);
      }
      if (reuse.length || tasks) {
        if (!base.stamp) {
          const stable = tasks ? [...reuse, base.queries.get(tasks.queryHash)!] : reuse;
          try {
            const stamp = newStamp();
            const reads = { ...client, buster: stamp, clientState: { queries: stable, mutations: [] } };
            const raw = serializePersistedClient(reads, day);
            await disk.setItem(readsKey, raw);
            hasReads = true;
            base = { day, stamp, queries: new Map(stable.map(q => [q.queryHash, q])) };
          } catch {
            // Disk pressure must not make the second row a requirement for saving the queue.
            base = undefined;
          }
        }
        if (base?.stamp) {
          const snapshot: Snapshot = {
            ...client, reuse: { stamp: base.stamp, hashes: reuse.map(q => q.queryHash), tasks },
            clientState: { queries: changes, mutations },
          };
          const raw = serializePersistedClient(snapshot, day);
          if (raw.length * 3 <= MAX_CACHE_BYTES || utf8Bytes(raw) <= MAX_CACHE_BYTES) {
            await disk.setItem(key, raw);
            return;
          }
        }
      }
    }

    const full = serializePersistedClient(client, day);
    // If the queue alone exceeds the Android row budget, keep the last readable snapshot
    // and let the writer surface a storage failure instead of acknowledging an unreadable row.
    if (full.length * 3 > MAX_CACHE_BYTES && utf8Bytes(full) > MAX_CACHE_BYTES) throw new Error('Pending writes exceed the cache row budget');
    await disk.setItem(key, full);
    if (hasReads) await disk.removeItem(readsKey).then(() => { hasReads = false; }).catch(() => {});
    base = full.length >= threshold ? {
      day,
      queries: new Map(queries.filter(q => q.queryKey[0] !== 'rejected-quick-adds'
        && (q.queryKey[0] !== 'habit-logs' || historyFrom(q.state.data))).map(q => [q.queryHash, q])),
    } : undefined;
  }

  // TanStack deletes the row when a restore throws, and with it every write queued offline.
  // Never throw: a failed read is retried once, and a row that can't be read is copied aside first.
  async function restoreClient() {
    let raw: string | null;
    try { raw = await disk.getItem(key); } catch {
      try { raw = await disk.getItem(key); } catch { return undefined; }
    }
    if (!raw) return;
    try {
      return await readClient(raw);
    } catch {
      console.warn('[persistCache] Unreadable cache row; kept a copy and starting empty.');
      await disk.setItem(corruptKey, raw).catch(() => {});
      return undefined;
    }
  }

  async function readClient(raw: string) {
    const client = JSON.parse(raw) as Snapshot;
    if (!Array.isArray(client?.clientState?.queries) || !Array.isArray(client.clientState.mutations)) {
      throw new Error('Malformed cache row');
    }
    const { reuse } = client;
    if (reuse) {
      hasReads = true;
      try {
        const reads = JSON.parse(await disk.getItem(readsKey) ?? 'null') as PersistedClient | null;
        if (reads?.buster === reuse.stamp) {
          const hashes = new Set(reuse.hashes);
          client.clientState.queries.push(...reads.clientState.queries.filter(q => hashes.has(q.queryHash)));
          const tasks = reuse.tasks;
          const before = reads.clientState.queries.find(q => q.queryHash === tasks?.queryHash)?.state.data;
          if (tasks && Array.isArray(before) && Array.isArray(tasks.state.data)) {
            const data = tasks.state.data.map(row => typeof row === 'number' ? before[row] : row);
            if (data.every(row => row && typeof row === 'object')) {
              client.clientState.queries.push({ ...tasks, state: { ...tasks.state, data } });
            }
          }
        }
      } catch { /* Refetch unavailable reads. Never throw away the primary row. */ }
      delete client.reuse;
    }
    return restoreHistory(client);
  }

  async function removeClient() {
    base = undefined;
    lastPending = 0;
    hasReads = false;
    try { await disk.removeItem(key); } finally { await disk.removeItem(readsKey); }
  }
  return { write, restoreClient, removeClient };
}
