import { type ReactNode, useDeferredValue } from 'react';

/**
 * Leaves its children out of the first drawing and adds them right after, when nothing more urgent waits. For parts
 * nobody can see yet (the buttons behind an unswiped row), so a list shows sooner.
 */
export function Later({ children }: { children: ReactNode }) {
  return useDeferredValue(true, false) ? children : null;
}
