import { recordStorage } from '../sync/storage.ts';

export type Wish = { id: string; title: string; done: boolean };

// Not a task or a synced record. The dayframe- prefix would include every account in device backups.
export function bucketKey(accountId: string) {
  if (!accountId.trim()) throw new Error('Missing bucket owner');
  return 'local/bucket-v1/' + encodeURIComponent(accountId);
}

function titleOf(value: string) {
  const title = value.trim();
  if (!title) throw new Error('Empty wish');
  return title;
}

// Serialize the whole read/modify/write, including a quick return to the screen while saving.
let pending = Promise.resolve();
export function bucketFor(accountId: string) {
  const key = bucketKey(accountId);
  async function load(): Promise<Wish[]> {
    const raw = await recordStorage.getItem(key);
    if (raw === null) return [];
    const rows: unknown = JSON.parse(raw);
    if (!Array.isArray(rows) || !rows.every(item => item && typeof item.id === 'string' && item.id
      && typeof item.title === 'string' && item.title.trim() && typeof item.done === 'boolean')
      || new Set(rows.map(item => item.id)).size !== rows.length) {
      throw new Error('Invalid bucket list');
    }
    return rows;
  }

  function change(update: (list: Wish[]) => Wish[]) {
    const result = pending.then(async () => {
      const next = update(await load());
      await recordStorage.setItem(key, JSON.stringify(next));
      return next;
    });
    pending = result.then(() => {}, () => {});
    return result;
  }

  return {
    read: () => pending.then(load),
    add: (id: string, title: string) => change(rows => {
      if (!id || rows.some(row => row.id === id)) throw new Error('Invalid wish ID');
      return [{ id, title: titleOf(title), done: false }, ...rows];
    }),
    rename: (id: string, title: string) => change(rows =>
      rows.map(row => row.id === id ? { ...row, title: titleOf(title) } : row)),
    toggle: (id: string) => change(rows =>
      rows.map(row => row.id === id ? { ...row, done: !row.done } : row)),
  };
}
