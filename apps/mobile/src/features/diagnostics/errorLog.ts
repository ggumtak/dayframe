import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

import { appendEntry, type ErrorEntry, type ErrorKind, makeEntry, parseEntries } from './log';

export const ERROR_LOG_KEY = 'dayframe-error-log';

// The last 50 failures, kept on the device so they survive the crash that caused them. The stored list is read
// before the first append, so an early error never overwrites the entries from the previous run.
let entries: ErrorEntry[] = [];
let loaded: Promise<void> | null = null;
let ready = false;
let screen: string | undefined;
const listeners = new Set<() => void>();

function load(): Promise<void> {
  loaded ??= AsyncStorage.getItem(ERROR_LOG_KEY)
    .then((raw) => {
      // Anything recorded while the read was in flight goes after the stored entries.
      const early = entries;
      entries = parseEntries(raw);
      for (const entry of early) entries = appendEntry(entries, entry);
    })
    .catch(() => {})
    .finally(() => {
      ready = true;
      listeners.forEach((listener) => listener());
    });
  return loaded;
}

function save(): void {
  AsyncStorage.setItem(ERROR_LOG_KEY, JSON.stringify(entries)).catch(() => {});
}

/** The route that is open, for the next entry. */
export function setCurrentScreen(name: string | undefined): void {
  screen = name;
}

/** Adds one failure to the log. Never throws: logging must not become a second failure. */
export function recordError(error: unknown, kind: ErrorKind, context?: string): void {
  try {
    const next = appendEntry(entries, makeEntry(error, kind, new Date(), screen, context));
    if (next === entries) return;
    entries = next;
    listeners.forEach((listener) => listener());
    // Once the stored list is in memory the write is sent at once, before a fatal error ends the process.
    if (ready) save();
    else void load().then(save);
  } catch {
    // Ignore.
  }
}

export async function readErrorLog(): Promise<ErrorEntry[]> {
  await load();
  return entries;
}

const subscribe = (listener: () => void) => {
  void load();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const snapshot = () => entries;

export function useErrorLog(): ErrorEntry[] {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

type GlobalHandler = (error: unknown, isFatal?: boolean) => void;
interface HermesTracker {
  enablePromiseRejectionTracker?: (options: {
    allRejections: boolean; onUnhandled: (id: number, rejection: unknown) => void; onHandled: (id: number) => void;
  }) => void;
}

let installed = false;

/**
 * Feeds the log from React Native's global error handler (the previous handler still runs, so a fatal error still
 * ends the app as before) and, in release builds, from promise rejections nothing handled. In development React
 * Native already tracks rejections for its own warnings, and that tracker is left alone.
 */
export function installGlobalErrorHandlers(): void {
  if (installed) return;
  installed = true;
  void load();
  const utils = (globalThis as { ErrorUtils?: { getGlobalHandler: () => GlobalHandler; setGlobalHandler: (handler: GlobalHandler) => void } }).ErrorUtils;
  if (utils) {
    const previous = utils.getGlobalHandler();
    utils.setGlobalHandler((error, isFatal) => {
      recordError(error, isFatal ? 'crash' : 'error');
      // Give the log's storage write a moment to leave before a fatal error ends the process.
      if (isFatal) setTimeout(() => previous(error, isFatal), 250);
      else previous(error, isFatal);
    });
  }
  const hermes = (globalThis as { HermesInternal?: HermesTracker }).HermesInternal;
  if (!__DEV__ && hermes?.enablePromiseRejectionTracker) {
    hermes.enablePromiseRejectionTracker({
      allRejections: true,
      onUnhandled: (_id, rejection) => recordError(rejection, 'promise'),
      onHandled: () => {},
    });
  }
}
