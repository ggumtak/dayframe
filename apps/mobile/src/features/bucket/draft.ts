import type { BucketWish } from './list.ts';

type Writing = { draft: string; rename?: { wish: BucketWish; title: string } };

/** One owner's unsent text. Only the explicit save action writes to the list. */
export function createBucketDraft(owner: string) {
  let current: Writing = { draft: '' };
  let saving = false;
  const listeners = new Set<() => void>();
  function change(next: Writing) {
    current = next;
    listeners.forEach(notify => notify());
  }
  return {
    owner,
    read: () => current,
    pending: () => !!current.draft.trim() || !!current.rename,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
    edit(wish: BucketWish, title: string) {
      if (!saving) change({ draft: current.draft, rename: { wish, title } });
    },
    type(title: string) {
      const { draft, rename } = current;
      change(rename ? { draft, rename: { ...rename, title } } : { draft: title });
    },
    cancel() { change({ draft: current.draft }); },
    async save(write: (title: string, wish?: BucketWish) => Promise<unknown>) {
      const submitted = current;
      const title = submitted.rename?.title ?? submitted.draft;
      if (saving || !title.trim()) return false;
      saving = true;
      try {
        await write(title, submitted.rename?.wish);
        // A slow save may finish after the owner has left and resumed typing.
        if (current !== submitted) return false;
        change({ draft: submitted.rename ? submitted.draft : '' });
        return true;
      } finally {
        saving = false;
      }
    },
  };
}
