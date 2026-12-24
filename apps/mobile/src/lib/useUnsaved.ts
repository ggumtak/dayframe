import { useEffect } from 'react';

import { noteOpen } from './inUse';

/**
 * For text or a choice that is only in memory and stays there after its box or sheet is gone, or while another tab is in
 * front: true while there is some. A box on screen reports itself (`noteTyped`).
 */
export function useUnsaved(unsaved: boolean): void {
  useEffect(() => unsaved ? noteOpen() : undefined, [unsaved]);
}
