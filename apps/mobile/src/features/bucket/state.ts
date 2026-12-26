import type { recordDisk } from '../sync/disk.ts';
import { same, type Json } from '../sync/records.ts';

import { type BucketWish, type List, object, parseList, validIds } from './list.ts';

// Only this key goes over the account-scoped RPC. Never put a bucket under a shared
// dayframe-* disk key, where account changes and legacy device backups could expose it.
export const bucketRecord = 'dayframe-bucket-v1';
export function bucketKey(owner: string) {
  if (!owner.trim()) throw new Error('Missing bucket owner');
  return 'local/bucket-v1/' + encodeURIComponent(owner);
}
export const bucketDiskKey = (owner: string) => 'local/bucket-v2/' + encodeURIComponent(owner);

export type BucketState = {
  revision: number;
  base: List;
  pending?: List;
  // Retain an unacknowledged upload only if a later edit replaces it. A timeout
  // after the server committed it must not undo a subsequent uncheck or rename.
  unconfirmed?: List;
  // File-only markers are local. Never let a file delete server rows or overwrite unseen edits.
  blocked: string[];
  imported: string[];
};
export const currentList = (state: BucketState) => state.pending ?? state.base;

export function editList(state: BucketState, list: List): BucketState {
  return { ...state, pending: same(state.base, list) ? undefined : list };
}

export async function loadBucket(owner: string, disk: typeof recordDisk): Promise<BucketState> {
  const key = bucketDiskKey(owner);
  const raw = await disk.getStrict(key);
  if (raw !== null) {
    const data: unknown = JSON.parse(raw);
    if (!object(data)
      || typeof data.revision !== 'number' || !Number.isSafeInteger(data.revision) || data.revision < 0
      || !validIds(data.blocked) || !validIds(data.imported)) throw new Error('Invalid bucket state');
    const pending = data.pending === undefined ? undefined : parseList(data.pending);
    return {
      revision: data.revision, base: parseList(data.base), pending,
      unconfirmed: data.unconfirmed === undefined ? pending : parseList(data.unconfirmed),
      blocked: data.blocked, imported: data.imported,
    };
  }
  const state: BucketState = { revision: 0, base: { wishes: [], deletedIds: [] }, blocked: [], imported: [] };
  const legacy = await disk.getStrict(bucketKey(owner));
  if (legacy !== null) {
    state.pending = parseList({ wishes: JSON.parse(legacy), deletedIds: [] });
    if (!state.pending.wishes.length) delete state.pending;
    // Leave 3.4.1 untouched. Once v2 exists, never replay the old rows over edits or tombstones.
    await disk.setItem(key, JSON.stringify(state));
  }
  return state;
}

function mergeWish(base: BucketWish | undefined, local: BucketWish, remote: BucketWish): BucketWish {
  // Keep the accepted title and offer the other draft on a simultaneous rename.
  const ours = base && base.title === remote.title && same(base.alternatives, remote.alternatives);
  const theirs = base && base.title === local.title && same(base.alternatives, local.alternatives);
  const title = ours ? local.title : remote.title;
  const other = ours ? local.alternatives : theirs ? remote.alternatives
    : [...new Set([...(remote.alternatives ?? []), ...(local.alternatives ?? []), local.title])].filter(v => v !== title);
  const done = base ? (base.done !== local.done ? local.done : remote.done) : local.done || remote.done;
  return { id: remote.id, title, done, ...(other?.length ? { alternatives: other } : {}) };
}

// A failed compare-and-set returns the current snapshot. Merge by identity, keeping the
// order of each device's additions and never reviving a deleted ID from an old snapshot.
export function receiveBucket(state: BucketState, revision: number, payload: Json, submitted?: Json): BucketState {
  if (!Number.isSafeInteger(revision) || revision <= state.revision) throw new Error('Invalid bucket revision');
  const remote = parseList(payload);
  const local = currentList(state);
  const base = new Map(state.base.wishes.map(w => [w.id, w]));
  const byId = new Map(local.wishes.map(w => [w.id, w]));
  const deleted = new Set([...remote.deletedIds, ...local.deletedIds]);
  const accepted = revision === state.revision + 1 && (same(submitted, payload) || same(state.unconfirmed, payload));
  const imported = new Set(state.imported);
  const shared = remote.wishes.map(row => {
    const ours = byId.get(row.id);
    byId.delete(row.id);
    if (!accepted && imported.has(row.id)) {
      // A pending file import can refer to a row we hadn't downloaded yet.
      deleted.delete(row.id);
      return row;
    }
    if (!ours) return row;
    return accepted ? ours : mergeWish(base.get(row.id), ours, row);
  });
  // Anchor local additions after the nearest preceding shared ID. This keeps
  // 3.4.1 ordering even if two copies overlap and keeps file additions at the end.
  const after = new Map<string, BucketWish[]>();
  let anchor = '';
  for (const row of local.wishes) {
    if (!byId.has(row.id)) anchor = row.id;
    else {
      const additions = after.get(anchor) ?? [];
      additions.push(row);
      after.set(anchor, additions);
    }
  }
  const ordered = [...(after.get('') ?? [])];
  for (const row of shared) {
    ordered.push(row);
    for (const addition of after.get(row.id) ?? []) ordered.push(addition);
  }
  const wishes = ordered.filter(w => !deleted.has(w.id));
  return editList({
    ...state, revision, base: remote, unconfirmed: undefined,
    imported: state.imported.filter(id => byId.has(id) && !deleted.has(id)),
  }, { wishes, deletedIds: [...deleted] });
}
