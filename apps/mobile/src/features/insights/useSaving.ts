import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';

import { saveFailed } from '@/lib/toast';

/**
 * One save at a time. `run` gives false, after a message, when the writing did not reach the disk: its draft has to stay.
 * `shown`: whether what was saved from is still on screen, to close it.
 */
export function useSaving(): { saving: boolean; run: (save: () => Promise<unknown>) => Promise<boolean>; shown: RefObject<boolean> } {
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
    try {
      await save();
      return true;
    } catch {
      saveFailed();
      return false;
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }, []);
  return { saving, run, shown };
}
