import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { accessNotes, notesProtection, notesSnapshot, onRecordChange, retryNotes } from '@/features/sync/storage';
import { uuid } from '@/lib/ids';
import { showToast } from '@/lib/toast';

import { type NotePage, restoreNote } from '../../../../../packages/shared/notes';
import * as c from './copy';
import { notePage, notePrefix, saveNote } from './state';
import type { NoteStore } from './writer';

export const noteStore = (owner: string): NoteStore => ({ access: change => accessNotes(owner, change), uuid });

/** Loads the notes at the first screen that shows them, never at the start of the app. */
export function useNotes(owner: string) {
  const subscribe = useCallback((notify: () => void) => onRecordChange(notePrefix(owner), notify), [owner]);
  const read = useCallback(() => notesSnapshot(owner), [owner]);
  const book = useSyncExternalStore(subscribe, read, read) ?? undefined;
  const [failed, fail] = useState(false);
  const [attempt, restart] = useState(0);
  useEffect(() => {
    if (book) return undefined;
    let live = true;
    void accessNotes(owner).catch(() => { if (live) fail(true); });
    return () => { live = false; };
  }, [owner, book, attempt]);
  const retry = useCallback(() => {
    if (book) retryNotes(owner);
    else { fail(false); restart(n => n + 1); }
  }, [book, owner]);
  return { book, failed: !book && failed, unreadable: notesProtection(owner), retry };
}

/** Changes a note as it is now, from a list or a toast. */
export async function changeNote(owner: string, id: string, change: (page: NotePage, op: string, now: number) => NotePage) {
  await accessNotes(owner, book => {
    const page = notePage(book, id);
    return page ? saveNote(book, page, change(page, uuid(), Date.now())) : book;
  });
}
export function restoreById(owner: string, id: string) {
  return changeNote(owner, id, restoreNote).catch(() => showToast(c.actionFailed, { tone: 'error' }));
}
export function showRemoved(owner: string, id: string) {
  showToast(c.removed, { actionLabel: c.undo, onAction: () => { void restoreById(owner, id); } });
}
