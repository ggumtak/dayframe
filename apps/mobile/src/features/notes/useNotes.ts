import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { accessNotes, notesProtection, notesSnapshot, onRecordChange, retryNotes } from '@/features/sync/storage';
import { uuid } from '@/lib/ids';
import { showToast } from '@/lib/toast';

import { emptied, newNote, type NoteFields, type NotePage, removeNote, restoreNote } from '../../../../../packages/shared/notes';
import * as c from './copy';
import { notePage, notePrefix, purgeExpired, saveNote } from './state';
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
/** A finished new note, stored when this resolves. The result takes it back: to the trash, with anything written in it since. */
export async function addNote(owner: string, fields: Partial<NoteFields>) {
  const id = uuid();
  await accessNotes(owner, book => saveNote(book, undefined, newNote(id, uuid(), Date.now(), fields)));
  return () => changeNote(owner, id, removeNote);
}
/** Once each time the list is opened. Nothing runs for people who never open it. */
export function usePurge(owner: string, ready: boolean) {
  useEffect(() => {
    if (ready) void accessNotes(owner, book => purgeExpired(book, uuid, Date.now())).catch(() => { /* The next visit. */ });
  }, [owner, ready]);
}
/** Only after the person confirmed it. Writing from another device that this one has not seen yet still brings the note back. */
export function purgeById(owner: string, id: string) {
  return changeNote(owner, id, (page, op, now) => page.removed.value === null ? page : emptied(page, op, now))
    .catch(() => showToast(c.actionFailed, { tone: 'error' }));
}
export function restoreById(owner: string, id: string) {
  return changeNote(owner, id, restoreNote).catch(() => showToast(c.actionFailed, { tone: 'error' }));
}
export function showRemoved(owner: string, id: string) {
  showToast(c.removed, { actionLabel: c.undo, onAction: () => { void restoreById(owner, id); } });
}
