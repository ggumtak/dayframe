import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { claimedAccountId } from '@/data/client';
import { uuid } from '@/lib/ids';
import { dropOldInsight, oldInsight, useOldBoxRead } from '@/features/diary/boxDrafts';
import { createDraftStore } from '@/lib/draftStore';

import { insights, resolutionLines } from './store';
import { savesOver, useSaving } from './useSaving';
import {
  BOX, type Draft, type Drafts, isBlank, noteKey, parseDrafts, readNote, sameDraft, targetOf, tidyDrafts, withOldBox,
} from './writingDraftsModel';

/** 오늘의 한 줄, 깨달음 적기, the 깨달음 box and the notes beside a 깨달음, left without saving. */
const drafts = createDraftStore<Drafts>('dayframe-writing-drafts-v1', parseDrafts);
export const useDrafts = (): Drafts => drafts.useValue();

/** True once what was left is read and tidied. No box may show before: its words would replace unread ones. */
export function useDraftsReady(): boolean {
  const read = [drafts.useHydrated(), insights.useHydrated(), resolutionLines.useHydrated()].every(Boolean);
  const [ready, setReady] = useState(false), [turn, again] = useState(0);
  useLayoutEffect(() => {
    if (!read || ready) return;
    // What is being saved right now is in memory already, but may still come back as a draft.
    const over = savesOver();
    if (over) return void over.then(() => again(turn + 1));
    drafts.set(all => tidyDrafts(all, insights.get(), resolutionLines.get()));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReady(true);
  }, [read, ready, turn]);
  return ready;
}

/** `useDraftsReady` for the 깨달음 box, once it holds what an older version kept elsewhere. That goes only after it is on the disk here. */
export function useBoxReady(): boolean {
  const read = [useDraftsReady(), useOldBoxRead()].every(Boolean), [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    if (!read || ready) return;
    const old = oldInsight(), owner = claimedAccountId();
    if (old) {
      drafts.set(all => ({ ...all, [BOX]: withOldBox(readNote(all[BOX]), old) }));
      void drafts.commit(all => all).then(() => { if (claimedAccountId() === owner) dropOldInsight(); }, () => {});
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReady(true);
  }, [read, ready]);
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
/** The boxes on screen by target, so that a late 실행 취소 or a share reaches them, and their way to the store. */
const open = new Map<string, { change: (change: Change) => void; keep: () => void }>();

/**
 * One writing until it is saved, always kept as a whole. `saved`: how it is without a draft, `left`: the draft it opens with.
 * Only while `useDraftsReady`. `round` changes when the app put other words into the boxes, `waiting` is a draft not touched yet.
 */
export function useDraft<T extends Draft>(key: string, saved: T, left: T | null) {
  const [owner] = useState(claimedAccountId), [base] = useState(saved);
  const [now, setNow] = useState({ value: left ?? saved, round: 0, resumed: !!left, waiting: !!left });
  const live = useRef({ value: now.value, touched: false });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const { saving, run, shown } = useSaving(targetOf(key));

  /** Another account must never get this text. */
  const store = useCallback((change: (all: Drafts) => Drafts) => {
    if (owner && claimedAccountId() === owner) drafts.set(change);
  }, [owner]);
  const hold = useCallback((all: Drafts, value: T): Drafts => sameDraft(value, base) || isBlank(value) ? without(all, [key]) : { ...all, [key]: value }, [base, key]);
  const keep = useCallback(() => {
    clearTimeout(timer.current);
    const { value, touched } = live.current;
    live.current.touched = false;
    // Also with nothing new: what the disk refused before is written then.
    store(all => touched ? hold(all, value) : all);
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
    if (boxes) boxes.change(change);
    else store(all => hold(all, change((all[key] as T | undefined) ?? base)));
  }, [base, hold, key, store]);
  /** On the disk once this resolves, with what `amend` put into the boxes on screen now. */
  const settle = useCallback(async () => {
    (open.get(key)?.keep ?? keep)();
    if (!owner || claimedAccountId() !== owner) throw new Error('Another account');
    await drafts.commit(all => all);
  }, [keep, key, owner]);
  /** Given up, or gone with its entry. Gives back what returns it. */
  const drop = useCallback(() => {
    keep();
    return dropDrafts([key]);
  }, [keep, key]);

  /**
   * Hands `work` the whole object, kept until then under the ID it will be saved with. Only that very object goes from the
   * drafts after it, whatever is on screen by now. False when it did not reach the disk: it waits again.
   */
  const save = useCallback((work: (value: T, id: string) => Promise<unknown>): Promise<boolean> => {
    let sent = live.current.value;
    return run(async () => {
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
  }, [hold, keep, key, run, store]);

  useLayoutEffect(() => {
    const boxes = { change: (change: Change) => put({ ...change(live.current.value as never) as T, sent: undefined }, false), keep };
    open.set(key, boxes);
    return () => { if (open.get(key) === boxes) open.delete(key); };
  }, [keep, key, put]);
  useEffect(() => {
    const state = AppState.addEventListener('change', (next) => { if (next !== 'active') keep(); });
    return () => {
      state.remove();
      keep();
    };
  }, [keep]);
  const front = useRef(false);
  useFocusEffect(useCallback(() => {
    front.current = true;
    return () => {
      front.current = false;
      // Covered: a new one of this screen may open from the store.
      keep();
    };
  }, [keep]));
  /** After a save: `close` leaves the page in front. One lying under another page stays there and gets rid of its saved words. */
  const finish = useCallback((close: () => void, retire: () => void) => {
    if (shown.current) (front.current ? close : retire)();
  }, [shown]);
  return { ...now, saving, shown, finish, type, amend, settle, save, drop, run };
}
