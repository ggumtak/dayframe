import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from 'react';

import { saveFailed } from '@/lib/toast';

/** Saves under way by what they write to, also of screens that were closed. */
const going = new Set<{ target: string; done: Promise<void> }>();
/** Resolves once those are over, null when there is none. Without `target`: all of them. */
export function savesOver(target?: string): Promise<unknown> | null {
  const those = [...going].filter(save => target === undefined || save.target === target);
  return those.length ? Promise.all(those.map(save => save.done)) : null;
}

/**
 * An editor of `target` opens only when no save of it runs any more: until then the words on screen may still be taken back.
 * Once open it stays, through its own saves too. Give it a `key` with the target.
 */
export function Settled({ target, wait, children }: { target: string; wait: ReactNode; children: ReactNode }) {
  const [settled, setSettled] = useState(() => !savesOver(target));
  useEffect(() => {
    if (settled) return undefined;
    let here = true;
    const look = () => {
      if (!here) return;
      const over = savesOver(target);
      if (over) void over.then(look);
      else setSettled(true);
    };
    look();
    return () => { here = false; };
  }, [settled, target]);
  return settled ? children : wait;
}

/**
 * One save of `target` at a time. `run` gives false, after a message, when the writing did not reach the disk: its draft has to stay.
 * `shown`: whether what was saved from is still on screen, to close it.
 */
export function useSaving(target: string): { saving: boolean; run: (save: () => Promise<unknown>) => Promise<boolean>; shown: RefObject<boolean> } {
  const [saving, setSaving] = useState(false);
  const busy = useRef(false), shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => { shown.current = false; };
  }, []);
  const run = useCallback(async (save: () => Promise<unknown>) => {
    if (busy.current) return false;
    busy.current = true;
    setSaving(true);
    let end = () => {};
    const one = { target, done: new Promise<void>(resolve => { end = resolve; }) };
    going.add(one);
    try {
      await save();
      return true;
    } catch {
      saveFailed();
      return false;
    } finally {
      busy.current = false;
      setSaving(false);
      going.delete(one);
      end();
    }
  }, [target]);
  return { saving, run, shown };
}
