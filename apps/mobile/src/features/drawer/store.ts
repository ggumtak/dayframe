import { useSyncExternalStore } from 'react';

import { registerAccountStoreReset } from '@/lib/localStore';

// Whether the left drawer (components/AppDrawer.tsx) is open. One drawer for the whole app, opened by the ☰ button in
// the 할 일 · 목록 · 예정 app bars and by the command palette.
let open = false;
const listeners = new Set<() => void>();

function set(next: boolean) {
  if (open === next) return;
  open = next;
  listeners.forEach((listener) => listener());
}

export const openDrawer = () => set(true);
export const closeDrawer = () => set(false);
export const isDrawerOpen = () => open;

registerAccountStoreReset(closeDrawer);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useDrawerOpen(): boolean {
  return useSyncExternalStore(subscribe, isDrawerOpen, isDrawerOpen);
}
