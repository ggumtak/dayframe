import { same } from '../sync/records.ts';
import { accessBucket, onRecordChange } from '../sync/storage.ts';

import { type BucketWish, parseList, validId, validTitle, type Wish } from './list.ts';
import { bucketDiskKey, bucketKey, type BucketState, currentList, editList } from './state.ts';

export { bucketKey, type BucketWish, type Wish };

function titleOf(value: string) {
  const title = value.trim();
  if (!validTitle(title)) throw new Error('Invalid wish title');
  return title;
}

const plain = ({ id, title, done }: Wish): Wish => ({ id, title, done });

export async function exportWishes(owner: string): Promise<{ wishes: BucketWish[]; deletedIds: string[] }> {
  const state = await accessBucket(owner);
  const { wishes, deletedIds } = currentList(state);
  const blocked = new Set([...deletedIds, ...state.blocked]);
  for (const row of wishes) blocked.delete(row.id);
  return parseList({ wishes, deletedIds: [...blocked] });
}

export async function importWishes(owner: string, wishes: BucketWish[], deletedIds: string[] = []) {
  const incoming = parseList({ wishes, deletedIds });
  let added = 0;
  await accessBucket(owner, state => {
    const list = currentList(state);
    const seen = new Set([...list.wishes.map(w => w.id), ...list.deletedIds, ...state.blocked]);
    const additions = incoming.wishes.filter(w => !seen.has(w.id));
    const blocked = incoming.deletedIds.filter(id => !seen.has(id));
    added = additions.length;
    if (!added && !blocked.length) return state;
    return editList({
      ...state, blocked: [...state.blocked, ...blocked], imported: [...state.imported, ...additions.map(w => w.id)],
    }, { ...list, wishes: [...list.wishes, ...additions] });
  });
  return { added, skipped: wishes.length - added };
}

export class StaleWishError extends Error {}

export function bucketFor(owner: string) {
  bucketKey(owner); // Reject empty owners before any I/O.
  function change(edit: (before: BucketState) => BucketState) {
    return accessBucket(owner, edit).then(state => currentList(state).wishes.map(plain));
  }

  function update(id: string, edit: (before: BucketWish) => BucketWish | null) {
    return change(state => {
      const list = currentList(state);
      const index = list.wishes.findIndex(row => row.id === id);
      if (index < 0) throw new StaleWishError();
      const row = edit(list.wishes[index]);
      const wishes = list.wishes.slice();
      if (row) wishes[index] = row;
      else wishes.splice(index, 1);
      return editList(state, { wishes, deletedIds: row ? list.deletedIds : [...list.deletedIds, id] });
    });
  }

  return {
    read: async () => currentList(await accessBucket(owner)).wishes.map(plain),
    snapshot: async () => currentList(await accessBucket(owner)).wishes,
    subscribe: (notify: () => void) => onRecordChange(bucketDiskKey(owner), notify),
    add: (id: string, title: string) => change(state => {
      const list = currentList(state);
      if (!validId(id) || list.deletedIds.includes(id) || state.blocked.includes(id)
        || list.wishes.some(row => row.id === id)) throw new Error('Invalid wish ID');
      return editList(state, { ...list, wishes: [{ id, title: titleOf(title), done: false }, ...list.wishes] });
    }),
    rename: (id: string, title: string, expected?: BucketWish) => update(id, row => {
      if (expected && (row.title !== expected.title || !same(row.alternatives, expected.alternatives))) {
        throw new StaleWishError();
      }
      return { id, title: titleOf(title), done: row.done };
    }),
    toggle: (id: string) => update(id, row => ({ ...row, done: !row.done })),
    remove: (id: string, expected?: BucketWish) => update(id, row => {
      if (expected && !same(row, expected)) throw new StaleWishError();
      return null;
    }),
  };
}
