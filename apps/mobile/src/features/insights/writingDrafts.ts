import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { claimedAccountId } from '@/data/client';
import { uuid } from '@/lib/ids';
import { createLocalStore } from '@/lib/localStore';
import { warnLocalWrite } from '@/lib/toast';

import { insights, resolutionLines } from './store';
import { useSaving } from './useSaving';
import { type Draft, type Drafts, noteKey, parseDrafts, sameDraft, tidyDrafts } from './writingDraftsModel';

/** 오늘의 한 줄, 깨달음 적기 and the notes beside a 깨달음, left without saving. On this phone only: never synced, never in a backup. */
const drafts = createLocalStore<Drafts>({
  key: 'dayframe-writing-drafts-v1', initial: {}, accountScoped: true, parse: parseDrafts, onError: warnLocalWrite,
  retryRead: true, mergeOnHydrate: (stored, early) => ({ ...stored, ...early }),
});
export const useDrafts = (): Drafts => drafts.useValue();

/** Saves under way, also of screens that were closed. */
const saves = new Set<Promise<unknown>>();

/** True once what was left is read and tidied. No box may show before: its words would replace unread ones. */
export function useDraftsReady(): boolean {
  const read = [drafts.useHydrated(), insights.useHydrated(), resolutionLines.useHydrated()].every(Boolean);
  const [ready, setReady] = useState(false), [turn, again] = useState(0);
  useLayoutEffect(() => {
    if (!read || ready) return;
    // What is being saved right now is in memory already, but may still come back as a draft.
    if (saves.size) return void Promise.allSettled(saves).then(() => again(turn + 1));
    drafts.set(all => tidyDrafts(all, insights.get(), resolutionLines.get()));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReady(true);
  }, [read, ready, turn]);
  return ready;
}

const without = (all: Drafts, keys: readonly string[]): Drafts =>
  keys.some(key => key in all) ? Object.fromEntries(Object.entries(all).filter(([key]) => !keys.includes(key))) : all;

/** Takes drafts away. Gives back what returns them, for 실행 취소. */
export function dropDrafts(keys: readonly string[]): () => void {
  const owner = claimedAccountId(), gone = Object.entries(drafts.get()).filter(([key]) => keys.includes(key));
  drafts.set(all => without(all, keys));
  return () => { if (claimedAccountId() === owner) drafts.set(all => ({ ...Object.fromEntries(gone), ...all })); };
}
export const dropNotes = (ids: readonly string[]) => dropDrafts(ids.map(noteKey));

const SAVE_DELAY = 1000;
type Change = (now: never) => Draft;
/** The boxes on screen by target, so that a late 실행 취소 or a share reaches them. */
const open = new Map<string, (change: Change) => void>();

/**
 * One writing until it is saved, always kept as a whole. `saved`: how it is without a draft, `left`: the draft it opens with.
 * Only while `useDraftsReady`. `round` changes when the app put other words into the boxes, `waiting` is a draft not touched yet.
 */
export function useDraft<T extends Draft>(key: string, saved: T, left: T | null) {
  const [owner] = useState(claimedAccountId), [base] = useState(saved);
  const [now, setNow] = useState({ value: left ?? saved, round: 0, resumed: !!left, waiting: !!left });
  const live = useRef({ value: now.value, touched: false });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const { saving, run, shown } = useSaving();

  /** Another account must never get this text. */
  const store = useCallback((change: (all: Drafts) => Drafts) => {
    if (owner && claimedAccountId() === owner) drafts.set(change);
  }, [owner]);
  const hold = useCallback((all: Drafts, value: T): Drafts => sameDraft(value, base) ? without(all, [key]) : { ...all, [key]: value }, [base, key]);
  const keep = useCallback(() => {
    clearTimeout(timer.current);
    const { value, touched } = live.current;
    live.current.touched = false;
    if (touched) store(all => hold(all, value));
  }, [hold, store]);
  const put = useCallback((value: T, typed: boolean) => {
    live.current = { value, touched: true };
    setNow(({ round, resumed }) => ({ value, round: typed ? round : round + 1, resumed, waiting: false }));
    clearTimeout(timer.current);
    timer.current = setTimeout(keep, SAVE_DELAY);
  }, [keep]);
  /** For every key. */
  const type = useCallback((patch: Partial<T>) => put({ ...live.current.value, ...patch, sent: undefined }, true), [put]);
  /** Puts words in from outside, also once the boxes are gone: then into what they left. */
  const amend = useCallback((change: (value: T) => T) => {
    const boxes = open.get(key);
    if (boxes) boxes(change);
    else store(all => hold(all, change((all[key] as T | undefined) ?? base)));
  }, [base, hold, key, store]);
  /** On the disk once this resolves. */
  const settle = useCallback(async () => {
    keep();
    if (!owner || claimedAccountId() !== owner) throw new Error('Another account');
    await drafts.commit(all => all);
  }, [keep, owner]);
  /** Given up, or gone with its entry. Gives back what returns it. */
  const drop = useCallback(() => {
    keep();
    return dropDrafts([key]);
  }, [keep, key]);

  /**
   * Hands `work` the whole object, kept until then under the ID it will be saved with. Only that very object goes from the
   * drafts after it, whatever is on screen by now. False when it did not reach the disk: it waits again.
   */
  const save = useCallback(async (work: (value: T, id: string) => Promise<unknown>): Promise<boolean> => {
    let sent = live.current.value;
    const going = run(async () => {
      const id = uuid();
      sent = { ...live.current.value, sent: id };
      live.current = { value: sent, touched: true };
      keep();
      try {
        await work(sent, id);
      } catch (error) {
        store(all => key in all ? all : hold(all, sent));
        throw error;
      }
      store(all => sameDraft(all[key], sent) ? without(all, [key]) : all);
    });
    saves.add(going);
    try {
      return await going;
    } finally { saves.delete(going); }
  }, [hold, keep, key, run, store]);

  useLayoutEffect(() => {
    const boxes = (change: Change) => put({ ...change(live.current.value as never) as T, sent: undefined }, false);
    open.set(key, boxes);
    return () => { if (open.get(key) === boxes) open.delete(key); };
  }, [key, put]);
  useEffect(() => {
    const state = AppState.addEventListener('change', (next) => { if (next !== 'active') keep(); });
    return () => {
      state.remove();
      keep();
    };
  }, [keep]);
  return { ...now, saving, shown, type, amend, settle, save, drop, run };
}
