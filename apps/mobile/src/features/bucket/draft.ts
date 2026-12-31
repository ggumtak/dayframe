import type { BucketWish } from './list.ts';

/** The title as it was, or one of the versions other devices left: nothing typed yet. */
const untouched = ({ wish, title }: NonNullable<Writing['rename']>) => title === wish.title || !!wish.alternatives?.includes(title);

type Writing = { draft: string; rename?: { wish: BucketWish; title: string } };

/** One owner's unsent text, shared by every 기록 screen that is open (a search result opens a second one). */
let shared: ReturnType<typeof createBucketDraft> | undefined;
export function bucketDraft(owner: string) {
  if (shared?.owner !== owner) shared = createBucketDraft(owner);
  return shared;
}

/** Only the explicit save action writes to the list. */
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
    pending: () => !!current.draft.trim() || (!!current.rename && !untouched(current.rename)),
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
    /** Leaving the notebook ends a rename that was only opened. */
    leave() { if (current.rename && untouched(current.rename)) change({ draft: current.draft }); },
    async save(write: (title: string, wish?: BucketWish) => Promise<unknown>) {
      const submitted = current;
      const title = submitted.rename?.title ?? submitted.draft;
      if (saving || !title.trim()) return false;
      saving = true;
      try {
        await write(title, submitted.rename?.wish);
        // A slow save may finish after the owner has left and resumed typing.
        if (current !== submitted) {
          // The next save starts from the title just written.
          const { rename } = current;
          if (rename && rename.wish === submitted.rename?.wish) {
            change({ draft: current.draft, rename: { ...rename, wish: { ...rename.wish, title: title.trim(), alternatives: undefined } } });
          }
          return false;
        }
        change({ draft: submitted.rename ? submitted.draft : '' });
        return true;
      } finally {
        saving = false;
      }
    },
  };
}
