import { useCallback, useRef, useState } from 'react';

import { saveFailed } from '@/lib/toast';

/** One save at a time. `run` gives false, after a message, when the writing did not reach the disk: its draft has to stay. */
export function useSaving(): { saving: boolean; run: (save: () => Promise<unknown>) => Promise<boolean> } {
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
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
  return { saving, run };
}
