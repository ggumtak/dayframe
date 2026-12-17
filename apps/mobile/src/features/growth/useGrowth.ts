import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { accessGrowth, growthSnapshot, onRecordChange, retryGrowth } from '@/features/sync/storage';

import { type Journal, journal } from './journal';
import { type Book, growthPrefix } from './state';

const journals = new WeakMap<Book, Journal>();
export function snapshot(book: Book) {
  let log = journals.get(book);
  if (!log) {
    log = journal(book);
    journals.set(book, log);
  }
  return log;
}

export function useGrowth(owner: string, load = true) {
  const read = useCallback(() => growthSnapshot(owner), [owner]);
  const subscribe = useCallback((notify: () => void) => onRecordChange(growthPrefix(owner), notify), [owner]);
  const book = useSyncExternalStore(subscribe, read, read);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!owner || !load || book !== undefined) return;
    let live = true;
    void accessGrowth(owner).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [owner, book, attempt, load]);
  return {
    log: book ? snapshot(book) : undefined,
    failed: book === null || (!book && failed),
    retry: () => {
      if (book === null) retryGrowth(owner);
      else { setFailed(false); retry(n => n + 1); }
    },
  };
}
