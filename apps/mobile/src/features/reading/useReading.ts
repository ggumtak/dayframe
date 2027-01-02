import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { accessEbooks, accessReading, accessReadingWithEbooks, ebookProtection, ebookSnapshot, onRecordChange, readingSnapshot, retryReading } from '@/features/sync/storage';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import { uuid } from '@/lib/ids';
import { showToast } from '@/lib/toast';

import * as c from './copy';
import { ebookKey, type EbookNote, ebookPage, type EbookReplica, noteEbooks } from './ebook';
import {
  finishEvent, moveBookmark, type ReadingPage, readingStamp, readingView, type ReadingWrite, saveChanges,
} from './model';
import { ReadingChanged, readingPrefix, type ReadingReplica } from './state';

export const newStamp = (day: string) => readingStamp(day, uuid(), Date.now());

export function useReading(owner: string, day: string) {
  const subscribe = useCallback((notify: () => void) => onRecordChange(readingPrefix(owner), notify), [owner]);
  const read = useCallback(() => readingSnapshot(owner), [owner]);
  const book = useSyncExternalStore(subscribe, read, read);
  const [failure, fail] = useState<'oversized' | 'load'>();
  const [attempt, restart] = useState(0);
  useEffect(() => {
    if (book !== undefined) return;
    let live = true;
    void accessReading(owner).catch(error => {
      if (live) fail(error instanceof RangeError ? 'oversized' : 'load');
    });
    return () => { live = false; };
  }, [owner, book, attempt]);
  const retry = () => {
    if (book === null) retryReading(owner);
    else { fail(undefined); restart(n => n + 1); }
  };
  return { view: book ? readingView(book, day) : undefined, protected: book === null,
    failed: book === undefined && !!failure, oversized: book === undefined && failure === 'oversized', retry };
}

// The e-book rows for one open sheet: read once and kept, like the sheet's reading view.
// Undefined while loading. Null means unavailable, and the sheet then works on original pages only.
export function useEbooks(owner: string) {
  const [book, set] = useState<EbookReplica | null | undefined>(() => ebookSnapshot(owner));
  useEffect(() => {
    if (book !== undefined) return;
    let live = true;
    accessEbooks(owner).then(loaded => { if (live) set(loaded); }, () => { if (live) set(null); });
    return () => { live = false; };
  }, [owner, book]);
  return book;
}

/** Null when this book's row can't be used here, for example one from a newer version. */
export const ebookFor = (owner: string, book: EbookReplica | null, id: string) =>
  !book || ebookProtection(owner)?.has(ebookKey(id)) ? null : ebookPage(book, id);

const sameDay = (day: string) => logicalToday(deviceTimeZone(), getPersonalPrefs().dayStartHour).toString() === day;

/** One tap on the bookmark. It waits for the saves before it, so each tap counts from the page the last one left. */
export const moveReading = (owner: string, day: string, id: string, to: (at: number) => number) => accessReading(owner, replica => {
  if (!sameDay(day)) throw new ReadingChanged();
  return moveBookmark(replica, id, day, newStamp(day), to);
});

// Called only by a user save or an explicitly approved assistant preview.
// Neither mounting an already-finished book nor receiving a sync can cheer.
export async function persistReading(owner: string, day: string, writes: ReadingWrite[], guard?: ReadingPage[],
  notes: EbookNote[] = [], quiet = false) {
  let before: ReadingReplica | undefined;
  const change = (replica: ReadingReplica) => {
    if (!sameDay(day)) throw new ReadingChanged();
    before = replica;
    return saveChanges(replica, writes, guard);
  };
  const after = await (notes.length
    ? accessReadingWithEbooks(owner, change, book => noteEbooks(book, notes, newStamp(day).op)) : accessReading(owner, change));
  const event = before && finishEvent(before, after, day, writes);
  const text = event && (event.reached ? c.monthToast(event.title, event.count) : c.finishToast(event.title));
  if (text && !quiet && readingSnapshot(owner)) showToast(text, { cheer: true, why: 'unseen' });
  return text;
}

/** `finished` takes the place of the toast and of closing when the save finished a book. */
export function useReadingSave(owner: string, day: string, close: () => void, finished?: (text: string) => void) {
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async (build: () => ReadingWrite[], guard?: ReadingPage[], notes?: EbookNote[]) => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      const text = await persistReading(owner, day, build(), guard, notes, !!finished);
      if (text && finished) finished(text);
      else close();
    } catch (e) {
      setError(e instanceof ReadingChanged ? c.stale : e instanceof RangeError ? c.limitError : c.saveError);
      busy.current = false;
      setSaving(false);
    }
  };
  return { save, saving, error, setError };
}
