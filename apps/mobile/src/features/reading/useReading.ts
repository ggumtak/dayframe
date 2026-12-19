import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { accessReading, onRecordChange, readingSnapshot, retryReading } from '@/features/sync/storage';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import { uuid } from '@/lib/ids';
import { showToast } from '@/lib/toast';

import * as c from './copy';
import {
  finishEvent, type ReadingPage, readingStamp, readingView, type ReadingWrite, saveChanges,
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

// Called only by a user save or an explicitly approved assistant preview.
// Neither mounting an already-finished book nor receiving a sync can cheer.
export async function persistReading(owner: string, day: string, writes: ReadingWrite[], guard?: ReadingPage[]) {
  let before: ReadingReplica | undefined;
  const after = await accessReading(owner, replica => {
    if (logicalToday(deviceTimeZone(), getPersonalPrefs().dayStartHour).toString() !== day) throw new ReadingChanged();
    before = replica;
    return saveChanges(replica, writes, guard);
  });
  const event = before && finishEvent(before, after, day, writes);
  if (event && readingSnapshot(owner)) {
    showToast(event.reached ? c.monthToast(event.title, event.count) : c.finishToast(event.title), { cheer: true });
  }
  return !!event;
}

export function useReadingSave(owner: string, day: string, close: () => void) {
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async (build: () => ReadingWrite[], guard?: ReadingPage[]) => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      await persistReading(owner, day, build(), guard);
      close();
    } catch (e) {
      setError(e instanceof ReadingChanged ? c.stale : e instanceof RangeError ? c.limitError : c.saveError);
      busy.current = false;
      setSaving(false);
    }
  };
  return { save, saving, error, setError };
}
