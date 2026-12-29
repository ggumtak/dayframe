import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { createLocalStore, type LocalStore } from './localStore';
import { warnLocalWrite } from './toast';

const stores: LocalStore<object>[] = [];

/** Writing left unsaved, by its box. On this phone only: never synced, never in a backup. */
export function createDraftStore<T extends object>(key: string, parse: (raw: string) => T): LocalStore<T> {
  const store = createLocalStore<T>({
    key, initial: {} as T, accountScoped: true, parse, onError: warnLocalWrite, retryRead: true, mergeOnHydrate: (stored, early) => ({ ...stored, ...early }),
  });
  // What the disk refused gets another try before the app may be stopped, also once its box is closed.
  AppState.addEventListener('change', next => { if (next !== 'active') store.set(value => value); });
  stores.push(store as unknown as LocalStore<object>);
  return store;
}

const subscribe = (listener: () => void) => {
  const off = stores.map(store => store.subscribe(listener));
  return () => off.forEach(stop => stop());
};
const unread = () => stores.some(store => store.unread());
/** Some of it could not be read several times: say so, and offer `retryDrafts`. */
export const useDraftsUnread = (): boolean => useSyncExternalStore(subscribe, unread, unread);
export const retryDrafts = (): void => stores.filter(store => store.unread()).forEach(store => void store.reload());
