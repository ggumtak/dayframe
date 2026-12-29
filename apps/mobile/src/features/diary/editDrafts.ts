import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { claimedAccountId } from '@/data/client';
import { createLocalStore } from '@/lib/localStore';
import { warnLocalWrite } from '@/lib/toast';

import {
  type EditDraftKey, type EditDrafts, joinTexts, lastUnsavedEvening, mergeEarlyDrafts, parseEditDrafts, putEditDraft, startEdit,
} from './editDraftsModel';

/** Changes to a saved 깨달음 or 실수노트 entry, and a new 하루의 다짐, left without saving. On this phone only: never synced, never in a backup. */
const editDrafts = createLocalStore<EditDrafts>({
  key: 'dayframe-edit-drafts-v1', initial: {}, accountScoped: true, parse: parseEditDrafts, onError: warnLocalWrite,
  retryRead: true, mergeOnHydrate: mergeEarlyDrafts,
});

const SAVE_DELAY = 1000;

/** Reads them early, so an edit sheet that mounts its box late still opens with its draft. */
export const loadEditDrafts = (): void => { editDrafts.get(); };

/** Whether the drafts are read. Nothing may be put in a box by itself before: an earlier draft would be lost. */
export const useEditDraftsReady = (): boolean => editDrafts.useHydrated();

/** Whether one of them was left unsaved. */
export function useHasEditDraft(keys: EditDraftKey[]): boolean {
  const drafts = editDrafts.useValue();
  return keys.some((key) => !!drafts[key]);
}

export const useEditDrafts = (): EditDrafts => editDrafts.useValue();
export const useUnsavedEvening = (today: string): string | undefined => lastUnsavedEvening(editDrafts.useValue(), today);

/** With the entries deleted here their drafts go too. Gives back what puts them back, for 실행 취소. */
export function dropEditDrafts(keys: EditDraftKey[]): () => void {
  const owner = claimedAccountId(), before = editDrafts.get();
  editDrafts.set((drafts) => keys.reduce((rest, key) => putEditDraft(rest, key, null), drafts));
  return () => {
    if (claimedAccountId() !== owner) return;
    editDrafts.set((drafts) => keys.reduce((all, key) => (before[key] && !all[key] ? putEditDraft(all, key, before[key]) : all), drafts));
  };
}

/** Puts texts into drafts whose boxes are closed by now, after whatever waits there. */
export function addToDrafts(texts: Partial<Record<EditDraftKey, string>>): void {
  editDrafts.set((drafts) => mergeEarlyDrafts(drafts,
    Object.fromEntries(Object.entries(texts).flatMap(([key, text]) => (text?.trim() ? [[key, { from: '', text }]] : [])))));
}

/**
 * Leaving an edit sheet keeps the unsaved text as a draft; the entry itself changes only with 저장.
 * `open` starts on an entry and gives `show` the text to put in the box: the draft when there is one.
 * `typed` is for every key. `close` keeps the draft, `finish` (saved or cancelled) removes it.
 */
export function useEditDraft(show: (text: string) => void) {
  const [owner] = useState(claimedAccountId);
  const hydrated = editDrafts.useHydrated();
  const ready = useRef(false);
  const [resumed, setResumed] = useState(false);
  const live = useRef<{ key: EditDraftKey; from: string; text: string; touched: boolean } | null>(null);
  const closed = useRef<EditDraftKey | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const showRef = useRef(show);
  useEffect(() => { showRef.current = show; });

  const keep = useCallback((closing = false) => {
    clearTimeout(timer.current);
    const edit = live.current;
    // Until the stored drafts are read the text stays in its box: what is given up now is only held for them (`mergeOnHydrate`).
    // Another account must never get it.
    if (!edit?.touched || !(ready.current || closing) || !owner || claimedAccountId() !== owner) return;
    editDrafts.set((drafts) => putEditDraft(drafts, edit.key, edit));
  }, [owner]);
  const load = useCallback((key: EditDraftKey, saved: string) => {
    const start = startEdit(claimedAccountId() === owner ? editDrafts.get() : {}, key, saved);
    live.current = { key, from: start.from, text: start.text, touched: false };
    setResumed(start.resumed);
    showRef.current(start.text);
  }, [owner]);
  const close = useCallback(() => {
    keep(true);
    if (live.current) closed.current = live.current.key;
    live.current = null;
  }, [keep]);
  const open = useCallback((key: EditDraftKey, saved: string) => {
    close();
    closed.current = null;
    load(key, saved);
  }, [close, load]);
  const typed = useCallback((text: string) => {
    if (!live.current) return;
    live.current.text = text;
    live.current.touched = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => keep(), SAVE_DELAY);
  }, [keep]);
  const finish = useCallback(() => {
    clearTimeout(timer.current);
    // A save can end after the screen was closed.
    const key = live.current?.key ?? closed.current;
    live.current = closed.current = null;
    if (key && ready.current && owner && claimedAccountId() === owner) editDrafts.set((drafts) => putEditDraft(drafts, key, null));
  }, [owner]);
  /** For saving: the text the change began from. Null once finished, so a second press has nothing left to save. */
  const from = useCallback(() => live.current?.from ?? null, []);
  /** The box holds a draft from before and nothing was typed since: it was opened for something else than the text. */
  const waiting = useCallback(() => !!live.current && !live.current.touched && live.current.text !== live.current.from, []);

  useEffect(() => {
    if (!hydrated || ready.current) return;
    ready.current = true;
    const edit = live.current;
    // The sheet was open before the drafts were read. What was typed meanwhile goes after a draft that waited there.
    const waited = edit?.touched && claimedAccountId() === owner ? editDrafts.get()[edit.key] : undefined;
    if (edit && waited) {
      edit.from = waited.from;
      const text = joinTexts(waited.text, edit.text);
      if (text !== edit.text) {
        edit.text = text;
        setResumed(true);
        showRef.current(text);
      }
    }
    if (edit?.touched) keep();
    else if (edit) load(edit.key, edit.from);
  }, [hydrated, keep, load, owner]);
  useEffect(() => {
    const state = AppState.addEventListener('change', (next) => { if (next !== 'active') keep(); });
    return () => {
      state.remove();
      close();
    };
  }, [close, keep]);
  return { open, typed, close, finish, from, waiting, resumed };
}
