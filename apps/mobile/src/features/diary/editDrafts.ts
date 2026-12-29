import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { claimedAccountId } from '@/data/client';
import { createLocalStore } from '@/lib/localStore';
import { warnLocalWrite } from '@/lib/toast';

import { type EditDraftKey, type EditDrafts, parseEditDrafts, putEditDraft, startEdit } from './editDraftsModel';

/** Changes to a saved 깨달음 or 실수노트 entry, and a new 하루의 다짐, left without saving. On this phone only: never synced, never in a backup. */
const editDrafts = createLocalStore<EditDrafts>({
  key: 'dayframe-edit-drafts-v1', initial: {}, accountScoped: true, parse: parseEditDrafts, onError: warnLocalWrite,
  retryRead: true, mergeOnHydrate: (stored, early) => ({ ...stored, ...early }),
});

const SAVE_DELAY = 1000;

/** Reads them early, so an edit sheet that mounts its box late still opens with its draft. */
export const loadEditDrafts = (): void => { editDrafts.get(); };

/** With the entries deleted here their drafts go too. Gives back what puts them back, for 실행 취소. */
export function dropEditDrafts(keys: EditDraftKey[]): () => void {
  const owner = claimedAccountId(), before = editDrafts.get();
  editDrafts.set((drafts) => keys.reduce((rest, key) => putEditDraft(rest, key, null), drafts));
  return () => {
    if (claimedAccountId() !== owner) return;
    editDrafts.set((drafts) => keys.reduce((all, key) => (before[key] && !all[key] ? putEditDraft(all, key, before[key]) : all), drafts));
  };
}

/**
 * Leaving an edit sheet keeps the unsaved text as a draft; the entry itself changes only with 저장.
 * `open` starts on an entry and gives `show` the text to put in the box: the draft when there is one.
 * `typed` is for every key. `close` keeps the draft, `finish` removes it: the one that was saved (`submit`), or on 취소 the
 * one that is open. No box takes text before `ready`, or it would replace a draft not read yet.
 */
export interface SubmittedEdit { key: EditDraftKey; from: string; text: string }
export function useEditDraft(show: (text: string) => void) {
  const [owner] = useState(claimedAccountId);
  const ready = editDrafts.useHydrated();
  const [resumed, setResumed] = useState(false);
  const live = useRef<{ key: EditDraftKey; from: string; text: string; touched: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const showRef = useRef(show);
  useEffect(() => { showRef.current = show; });

  const keep = useCallback(() => {
    clearTimeout(timer.current);
    const edit = live.current;
    // Another account must never get this text.
    if (!edit?.touched || !owner || claimedAccountId() !== owner) return;
    editDrafts.set((drafts) => putEditDraft(drafts, edit.key, edit));
  }, [owner]);
  const load = useCallback((key: EditDraftKey, saved: string) => {
    const start = startEdit(claimedAccountId() === owner ? editDrafts.get() : {}, key, saved);
    live.current = { key, from: start.from, text: start.text, touched: false };
    setResumed(start.resumed);
    showRef.current(start.text);
  }, [owner]);
  const close = useCallback(() => {
    keep();
    live.current = null;
  }, [keep]);
  const open = useCallback((key: EditDraftKey, saved: string) => {
    close();
    load(key, saved);
  }, [close, load]);
  const typed = useCallback((text: string) => {
    if (!live.current) return;
    live.current.text = text;
    live.current.touched = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(keep, SAVE_DELAY);
  }, [keep]);
  /** For saving: the text and what it began from. Null once finished, so a second press has nothing left to save. */
  const submit = useCallback((): SubmittedEdit | null => {
    keep();
    const edit = live.current;
    return edit && { key: edit.key, from: edit.from, text: edit.text };
  }, [keep]);
  const finish = useCallback((saved?: SubmittedEdit) => {
    const edit = live.current, key = saved?.key ?? edit?.key;
    // A save can end after another entry was opened, or after more was written.
    if (!saved || (edit?.key === key && edit?.text === saved.text)) {
      clearTimeout(timer.current);
      live.current = null;
    }
    if (key && owner && claimedAccountId() === owner) {
      editDrafts.set((drafts) => (saved && drafts[key]?.text !== saved.text ? drafts : putEditDraft(drafts, key, null)));
    }
  }, [owner]);
  /** The box holds a draft from before and nothing was typed since: it was opened for something else than the text. */
  const waiting = useCallback(() => !!live.current && !live.current.touched && live.current.text !== live.current.from, []);

  useEffect(() => {
    // The sheet was open before the drafts were read.
    if (ready && live.current && !live.current.touched) load(live.current.key, live.current.from);
  }, [ready, load]);
  useEffect(() => {
    const state = AppState.addEventListener('change', (next) => { if (next !== 'active') keep(); });
    return () => {
      state.remove();
      close();
    };
  }, [close, keep]);
  return { ready, open, typed, close, submit, finish, waiting, resumed };
}
