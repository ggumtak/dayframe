import { createLocalStore } from '@/lib/localStore';

import { renameInFilters, type Renames } from './filterNames';
import {
  addSavedFilter,
  DEFAULT_SAVED_FILTERS,
  type NewSavedFilterInput,
  parseSavedFilters,
  pinnedSavedFilters,
  removeSavedFilter,
  renameSavedFilter,
  type SavedFilter,
  togglePinSavedFilter,
} from './savedFiltersLogic';

export {
  addSavedFilter,
  DEFAULT_SAVED_FILTERS,
  normalizeSavedFilter,
  parseSavedFilters,
  pinnedSavedFilters,
  removeSavedFilter,
  renameSavedFilter,
  togglePinSavedFilter,
} from './savedFiltersLogic';
export type { NewSavedFilterInput, SavedFilter } from './savedFiltersLogic';

const KEY = 'dayframe-saved-filters-v1';

const store = createLocalStore<SavedFilter[]>({
  key: KEY,
  initial: DEFAULT_SAVED_FILTERS,
  parse: parseSavedFilters,
  accountScoped: true,
});

export function useSavedFilters(): SavedFilter[] {
  return store.useValue();
}

export function getSavedFilters(): SavedFilter[] {
  return store.get();
}

export function saveFilter(input: NewSavedFilterInput): void {
  store.set((prev) => addSavedFilter(prev, input));
}

/** Filters find lists and tags by name, so a new name goes into them too. `renames` is empty most of the time. */
export async function followRenames(renames: Renames, current: () => boolean): Promise<void> {
  if (!renames.lists.size && !renames.tags.size) return;
  // Written before the stored filters are read, this would replace them with the starter set.
  if (!await store.getWhenReady().then(() => true, () => false) || !current()) return;
  store.set((prev) => renameInFilters(prev, renames));
}

/** Undo just the last edit if the filter collection is still the one the user approved. */
export function undoFilterChange(before: SavedFilter[], after: SavedFilter[]): boolean {
  if (store.get() !== after) return false;
  store.set(() => before);
  return true;
}

export function deleteSavedFilter(id: string): void {
  store.set((prev) => removeSavedFilter(prev, id));
}

export function toggleSavedFilterPin(id: string): void {
  store.set((prev) => togglePinSavedFilter(prev, id));
}

export function renameFilter(id: string, name: string, icon?: string): void {
  store.set((prev) => renameSavedFilter(prev, id, name, icon));
}

export function resetSavedFilters(): Promise<void> {
  return store.reset();
}

export function getPinnedSavedFilters(): SavedFilter[] {
  return pinnedSavedFilters(store.get());
}
