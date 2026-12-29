import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { claimedAccountId } from '@/data/client';
import { createDraftStore } from '@/lib/draftStore';

import { type BoxDrafts, mergeBoxDrafts, parseBoxDrafts } from './boxDraftsModel';

/** Typed in the 실수노트 box and not saved yet. An older version kept the 깨달음 box here too (`useBoxReady`). */
const boxDrafts = createDraftStore<BoxDrafts>('dayframe-box-drafts-v1', parseBoxDrafts);

export const useOldBoxRead = (): boolean => boxDrafts.useHydrated();
export function oldInsight(): { kind: 'insight' | 'resolve'; text: string } | null {
  const { insight, resolve } = boxDrafts.get(), text = [insight, resolve].filter(Boolean).join('\n\n');
  return text ? { kind: insight ? 'insight' : 'resolve', text } : null;
}
export const dropOldInsight = (): void => boxDrafts.set(drafts => mergeBoxDrafts(drafts, { insight: '', resolve: '' }));

const SAVE_DELAY = 1000;

/**
 * Keeps what is in the box a second after the last key, when the app leaves the screen and when the view goes away, and
 * puts it back the next time. `current` gives the text now ('' once saved), `restore` fills an empty box.
 * `typed` is for every key, `keep` saves at once ("just added"). No box takes text before `ready`: a draft not read yet would go.
 */
export function useBoxDraft(current: () => BoxDrafts, restore: (drafts: BoxDrafts) => void): { ready: boolean; keep: () => void; typed: () => void } {
  const [owner] = useState(claimedAccountId);
  const hydrated = boxDrafts.useHydrated();
  const ready = useRef(false);
  const box = useRef({ current, restore });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => { box.current = { current, restore }; });

  const keep = useCallback(() => {
    clearTimeout(timer.current);
    // Before the stored draft is back an empty box means nothing, and another account must never get this text.
    if (!ready.current || !owner || claimedAccountId() !== owner) return;
    boxDrafts.set((drafts) => mergeBoxDrafts(drafts, box.current.current()));
  }, [owner]);
  const typed = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(keep, SAVE_DELAY);
  }, [keep]);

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
  return { ready: hydrated, keep, typed };
}
