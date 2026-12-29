import { onRecordChange, recordStorage } from '@/features/sync/storage';
import { useSyncExternalStore } from 'react';

import { deviceAccountKeys } from './deviceAccountKeys.ts';

export interface LocalStoreOptions<T> {
  key: string;
  initial: T;
  /** Turns stored raw text back into a valid value; thrown errors fall back to `initial`. */
  parse: (raw: string) => T;
  /** Optional custom serializer; defaults to `JSON.stringify`. */
  serialize?: (value: T) => string;
  /** Optional equality check used when hydrating from disk; defaults to serialized comparison. */
  equals?: (a: T, b: T) => boolean;
  /**
   * Optional merger invoked if a write happened before initial disk hydration finished, preventing
   * cold-start writes from wiping persisted history on disk.
   */
  mergeOnHydrate?: (stored: T, current: T) => T;
  /**
   * When true, `resetAccountLocalStores()` (called by `clearLocalData()`) wipes both
   * the in-memory cache and the AsyncStorage key so another account never inherits it.
   */
  accountScoped?: boolean;
  /**
   * For writing that is only on this phone: a failed first read is tried again until it works. Until then the store is not
   * hydrated, so an early write waits in memory for `mergeOnHydrate` instead of replacing what could not be read.
   */
  retryRead?: boolean;
  /** Report disk failures without passing the stored value or the underlying error to the UI. */
  onError?: (operation: 'read' | 'write') => void;
}

export interface LocalStore<T> {
  get: () => T;
  getWhenReady: () => Promise<T>;
  set: (next: T | ((prev: T) => T)) => void;
  /**
   * Like `set`, but waits for the stored value first and resolves only once the new value is on disk (through the
   * same record queue). Rejects when the stored value can't be read, the write fails, or the store is reset meanwhile.
   * For multi-step flows that must not report success just because React updated.
   */
  commit: (next: T | ((prev: T) => T)) => Promise<void>;
  subscribe: (listener: () => void) => () => void;
  useValue: () => T;
  /** Whether the stored value has been read (or replaced): before that `useValue` gives `initial`. */
  useHydrated: () => boolean;
  /** Only with `retryRead`: several reads in a row have failed. `reload` tries at once. */
  unread: () => boolean;
  reset: () => Promise<void>;
  /** Re-reads AsyncStorage and updates in-memory state (e.g. after restoring a backup). */
  reload: () => Promise<void>;
}

const RETRY_FIRST = 1000, RETRY_LONGEST = 30_000, UNREAD_AFTER = 3;
const accountResetters = new Set<() => void | Promise<void>>();
const accountReloaders = new Set<() => void | Promise<void>>();

/** Registers a reset handler invoked whenever local account data is cleared (sign-out or account switch). */
export function registerAccountStoreReset(fn: () => void | Promise<void>): () => void {
  accountResetters.add(fn);
  return () => {
    accountResetters.delete(fn);
  };
}

/** Registers a reload handler invoked whenever device backup data is restored. */
export function registerAccountStoreReload(fn: () => void | Promise<void>): () => void {
  accountReloaders.add(fn);
  return () => {
    accountReloaders.delete(fn);
  };
}

/** Clears every account-scoped local store's in-memory cache and persisted AsyncStorage entry. */
export async function resetAccountLocalStores(): Promise<void> {
  // A store whose module was never loaded has no resetter. The next account must not find its row: this may not fail unnoticed.
  await Promise.all(deviceAccountKeys.map(key => recordStorage.removeItem(key)));
  await Promise.all([...accountResetters].map((fn) => Promise.resolve().then(fn).catch(() => {})));
}

/** Re-reads every account-scoped local store from AsyncStorage (used after importing a backup). */
export async function reloadAccountLocalStores(): Promise<void> {
  await Promise.all([...accountReloaders].map((fn) => Promise.resolve().then(fn).catch(() => {})));
}

/**
 * Creates a lightweight AsyncStorage-backed external store safe for `useSyncExternalStore`.
 * Early writes before initial hydration completes are preserved via `mergeOnHydrate` (when supplied)
 * or a `changedBeforeLoad` guard, and `reset()` / `set()` invalidate stale async reloads.
 */
export function createLocalStore<T>(options: LocalStoreOptions<T>): LocalStore<T> {
  const { key, initial, parse, mergeOnHydrate, accountScoped = false } = options;
  const serialize = options.serialize ?? ((v: T) => JSON.stringify(v));
  const equals = options.equals ?? ((a: T, b: T) => serialize(a) === serialize(b));

  let value: T = initial;
  let lastRaw: string | null | undefined;
  let loaded = false;
  let hydrated = false;
  let changedBeforeLoad = false;
  let readFailed = false;
  let failures = 0, nextRead: ReturnType<typeof setTimeout> | undefined;
  /** The disk refused the value in memory: the next `set` writes it even when it changes nothing. */
  let unwritten = false;
  // A received sync can satisfy a pending read. An explicit reset must cancel the old account's callers.
  let resetCount = 0;
  let resetGeneration = 0;
  let reloadGeneration = 0;
  const listeners = new Set<() => void>();

  const notify = () => {
    listeners.forEach((listener) => listener());
  };

  const persist = (raw: string) => {
    const gen = resetGeneration;
    recordStorage.setItem(key, raw).then(() => {
      if (gen === resetGeneration && lastRaw === raw) unwritten = false;
    }, () => {
      if (gen !== resetGeneration || lastRaw !== raw) return;
      unwritten = true;
      options.onError?.('write');
    });
  };

  /** The account's record as it was opened or changed, kept as text until this store is first used. */
  let waiting: { raw: string | null } | undefined;

  const receive = (raw: string | null) => {
    waiting = undefined;
    resetGeneration += 1;
    reloadGeneration += 1;
    const wasHydrated = hydrated;
    loaded = hydrated = true;
    readFailed = unwritten = false;
    changedBeforeLoad = false;
    if (lastRaw !== undefined && raw === lastRaw) {
      if (!wasHydrated) notify();
      return;
    }
    lastRaw = raw;
    const next = safeParse(raw);
    if (!equals(value, next)) {
      value = next;
      notify();
    } else if (!wasHydrated) {
      notify();
    }
  };

  const ensureLoaded = () => {
    if (loaded) return;
    if (waiting) return receive(waiting.raw);
    loaded = true;
    read(resetGeneration, RETRY_FIRST);
  };

  const read = (gen: number, retryIn: number) => {
    recordStorage.getItem(key)
      .then((raw) => {
        if (gen !== resetGeneration) return;
        hydrated = true;
        // Listeners hear of it once the value below is in place (a microtask runs after this handler).
        void Promise.resolve().then(notify);
        if (!changedBeforeLoad && lastRaw !== undefined && raw === lastRaw) return;
        if (raw === null) {
          if (changedBeforeLoad && mergeOnHydrate) {
            const serialized = serialize(value);
            lastRaw = serialized;
            persist(serialized);
          } else if (!changedBeforeLoad) {
            lastRaw = null;
          }
          return;
        }
        let stored: T;
        try {
          stored = parse(raw);
        } catch {
          console.warn(`[localStore] Corrupt data for ${key}; falling back to initial value.`);
          if (changedBeforeLoad && mergeOnHydrate) {
            const serialized = serialize(value);
            lastRaw = serialized;
            persist(serialized);
          }
          return;
        }
        if (changedBeforeLoad) {
          if (!mergeOnHydrate) return;
          const merged = mergeOnHydrate(stored, value);
          const changed = !equals(merged, value);
          value = merged;
          const serialized = serialize(merged);
          lastRaw = serialized;
          persist(serialized);
          if (changed) notify();
          return;
        }
        lastRaw = raw;
        if (equals(stored, value)) return;
        value = stored;
        notify();
      })
      .catch(() => {
        if (gen !== resetGeneration) return;
        if (options.retryRead) {
          nextRead = setTimeout(() => {
            nextRead = undefined;
            if (gen === resetGeneration) read(gen, Math.min(retryIn * 2, RETRY_LONGEST));
          }, retryIn);
          failures += 1;
          return notify();
        }
        options.onError?.('read');
        readFailed = true;
        hydrated = true;
        notify();
      });
  };

  const subscribe = (listener: () => void) => {
    ensureLoaded();
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const getSnapshot = () => value;

  const get = (): T => {
    ensureLoaded();
    return value;
  };

  const set = (next: T | ((prev: T) => T)): void => {
    ensureLoaded();
    const resolved = typeof next === 'function' ? (next as (prev: T) => T)(value) : next;
    if (Object.is(resolved, value) && !unwritten) return;
    reloadGeneration += 1;
    if (!hydrated) changedBeforeLoad = true;
    value = resolved;
    // When mergeOnHydrate is provided and disk hydration hasn't completed yet, defer writing to disk
    // until hydration finishes and merges the persisted history with this early write.
    const serialized = hydrated || !mergeOnHydrate ? serialize(resolved) : undefined;
    lastRaw = serialized;
    notify();
    if (serialized !== undefined) persist(serialized);
  };

  const whenHydrated = () => new Promise<void>((resolve) => {
    if (hydrated) return resolve();
    const off = subscribe(() => {
      if (!hydrated) return;
      off();
      resolve();
    });
    if (hydrated) {
      off();
      resolve();
    }
  });

  // Overlapping commits share the last successful value. A set, reload or reset starts a new sequence.
  let rollback: { value: T; raw: string | null | undefined; last: number } | undefined;
  const commit = async (next: T | ((prev: T) => T)): Promise<void> => {
    const started = resetCount;
    await whenHydrated();
    if (started !== resetCount) throw new Error('Store reset');
    if (readFailed) throw new Error('Stored value unreadable');
    const gen = resetGeneration;
    const resolved = typeof next === 'function' ? (next as (prev: T) => T)(value) : next;
    const serialized = serialize(resolved);
    if (rollback?.last !== reloadGeneration) rollback = { value, raw: lastRaw, last: reloadGeneration };
    const saved = rollback;
    const write = ++reloadGeneration;
    saved.last = write;
    if (!Object.is(resolved, value)) {
      value = resolved;
      notify();
    }
    lastRaw = serialized;
    try {
      await recordStorage.setItem(key, serialized);
      saved.value = resolved;
      saved.raw = serialized;
      if (lastRaw === serialized) unwritten = false;
    } catch (error) {
      // The value never reached the disk: unless something replaced it meanwhile, show what is stored again, so a
      // retry never mistakes an unsaved value in memory for a saved one.
      if (write === reloadGeneration) {
        const beforeRaw = saved.raw;
        lastRaw = beforeRaw;
        if (!Object.is(value, saved.value)) {
          reloadGeneration += 1;
          value = saved.value;
          notify();
        }
        // The record replica holds the rejected value and would write and upload it later. Give it the old one back.
        if (beforeRaw !== undefined) {
          void (beforeRaw === null ? recordStorage.removeItem(key) : recordStorage.setItem(key, beforeRaw)).catch(() => {});
        }
      }
      throw error;
    } finally {
      if (rollback === saved && saved.last === write) rollback = undefined;
    }
    if (gen !== resetGeneration) throw new Error('Store reset');
  };

  const useValue = (): T => {
    ensureLoaded();
    return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  };

  const reset = async (): Promise<void> => {
    const wasHydrated = hydrated;
    waiting = undefined;
    resetCount += 1;
    resetGeneration += 1;
    reloadGeneration += 1;
    loaded = true;
    hydrated = true;
    changedBeforeLoad = unwritten = false;
    lastRaw = null;
    if (!wasHydrated || !Object.is(value, initial)) {
      value = initial;
      notify();
    }
    await recordStorage.removeItem(key).catch(() => {});
  };

  const safeParse = (raw: string | null): T => {
    if (raw === null) return initial;
    try {
      return parse(raw);
    } catch {
      console.warn(`[localStore] Corrupt data for ${key}; falling back to initial value.`);
      return initial;
    }
  };

  const reload = async (): Promise<void> => {
    // Shown until the new read is back, so that a write meanwhile builds on it.
    if (waiting) receive(waiting.raw);
    // A read that fails is tried again until it works, and nothing may wait for it.
    if (!hydrated && options.retryRead) {
      ensureLoaded();
      if (!nextRead) return;
      clearTimeout(nextRead);
      nextRead = undefined;
      failures = UNREAD_AFTER - 1;
      notify();
      return read(resetGeneration, RETRY_FIRST);
    }
    if (!hydrated) {
      const started = reloadGeneration;
      await whenHydrated();
      if (started !== reloadGeneration) return;
    }
    resetGeneration += 1;
    reloadGeneration += 1;
    const gen = reloadGeneration;
    loaded = true;
    hydrated = true;
    changedBeforeLoad = false;
    try {
      const raw = await recordStorage.getItem(key);
      if (gen !== reloadGeneration) return;
      readFailed = false;
      if (lastRaw !== undefined && raw === lastRaw) return;
      lastRaw = raw;
      const next = safeParse(raw);
      if (equals(next, value)) return;
      value = next;
      notify();
    } catch {
      // Keep existing state if storage itself cannot be read.
      if (gen === reloadGeneration) options.onError?.('read');
    }
  };

  const getHydrated = () => hydrated;
  const useHydrated = (): boolean => {
    ensureLoaded();
    return useSyncExternalStore(subscribe, getHydrated, getHydrated);
  };

  const unread = () => !hydrated && failures >= UNREAD_AFTER;
  const getWhenReady = async () => {
    const started = resetCount;
    await whenHydrated();
    if (started !== resetCount) throw new Error('Store reset');
    if (readFailed) throw new Error('Stored value unreadable');
    return value;
  };
  const store: LocalStore<T> = { get, getWhenReady, set, commit, subscribe, useValue, useHydrated, unread, reset, reload };
  if (accountScoped) {
    // Opening the account hands every store its record, and years of writing take long to read.
    onRecordChange(key, (raw) => {
      if (loaded) receive(raw);
      else waiting = { raw };
    }, true);
    registerAccountStoreReset(() => store.reset());
    registerAccountStoreReload(() => store.reload());
  }
  return store;
}
