import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { claimedAccountId } from '@/data/client';
import { createLocalStore } from '@/lib/localStore';
import { warnLocalWrite } from '@/lib/toast';

import { type BoxDrafts, mergeBoxDrafts, parseBoxDrafts } from './boxDraftsModel';

/** Typed in the 실수노트 or 깨달음 box and not saved yet. On this phone only: never synced, never in a backup. */
const boxDrafts = createLocalStore<BoxDrafts>({
  key: 'dayframe-box-drafts-v1', initial: {}, accountScoped: true, parse: parseBoxDrafts, onError: warnLocalWrite,
});

/**
 * Keeps what is in the box when the app leaves the screen or the view goes away, and puts it back the next time.
 * `current` gives the text now ('' once saved), `restore` fills an empty box. Returns the same save for "just added".
 */
export function useBoxDraft(current: () => BoxDrafts, restore: (drafts: BoxDrafts) => void): () => void {
  const [owner] = useState(claimedAccountId);
  const hydrated = boxDrafts.useHydrated();
  const ready = useRef(false);
  const box = useRef({ current, restore });
  useEffect(() => { box.current = { current, restore }; });

  const keep = useCallback(() => {
    // Before the stored draft is back an empty box means nothing, and another account must never get this text.
    if (!ready.current || !owner || claimedAccountId() !== owner) return;
    boxDrafts.set((drafts) => mergeBoxDrafts(drafts, box.current.current()));
  }, [owner]);

  useEffect(() => {
    if (!hydrated || ready.current) return;
    ready.current = true;
    box.current.restore(boxDrafts.get());
  }, [hydrated]);
  useEffect(() => {
    const state = AppState.addEventListener('change', (next) => { if (next !== 'active') keep(); });
    return () => {
      state.remove();
      keep();
    };
  }, [keep]);
  return keep;
}
