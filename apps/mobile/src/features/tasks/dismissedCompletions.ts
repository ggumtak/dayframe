import { useMemo } from 'react';

import { createLocalStore } from '@/lib/localStore';

import {
  addDismissedKeys,
  completionDismissKey,
  parseDismissedCompletions,
  removeDismissedKeys,
  repeatedOccurrence,
} from './dismissedCompletionsModel';

const KEY = 'dayframe-dismissed-completions-v1';

export { addDismissedKeys, completionDismissKey, parseDismissedCompletions, removeDismissedKeys, repeatedOccurrence };

const store = createLocalStore<string[]>({
  key: KEY,
  initial: [],
  parse: parseDismissedCompletions,
  mergeOnHydrate: (stored, current) => addDismissedKeys(stored, current),
  accountScoped: true,
});

export function dismissCompletions(keysToAdd: readonly string[]): void {
  if (!keysToAdd.length) return;
  store.set((prev) => addDismissedKeys(prev, keysToAdd));
}

export function restoreDismissedCompletions(keysToRemove: readonly string[]): void {
  if (!keysToRemove.length) return;
  store.set((prev) => removeDismissedKeys(prev, keysToRemove));
}

export function useDismissedCompletions(): ReadonlySet<string> {
  const list = store.useValue();
  return useMemo(() => new Set(list), [list]);
}
