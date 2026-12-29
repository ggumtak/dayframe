import AsyncStorage from '@react-native-async-storage/async-storage';
import { useMemo, useSyncExternalStore } from 'react';

import { acceptPreferences, decodeRemote, type Fields, joinPreference, preferenceKeys, preferencePatch, type PreferenceState, safeFields, splitPreference } from './preferenceFields';

type Owner = { id: string; state: PreferenceState; syncing: boolean };
export const preferenceOwnerKey = 'settings-sync/owner';
const cacheKey = (id: string) => 'settings-sync/account/' + id;
let owner: Owner | null = null;
let raw: Record<string, string | null> = {};
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const onPreferenceChange = subscribe;
let disk = Promise.resolve();
function ordered(work: () => Promise<void>) {
  const next = disk.then(work);
  disk = next.catch(() => {});
  return next;
}

function publish(values: Fields) {
  const next: Record<string, string | null> = {};
  let changed = false;
  for (const key of preferenceKeys) {
    const value = joinPreference(key, values);
    next[key] = value;
    if (value !== (raw[key] ?? null)) changed = true;
  }
  raw = next;
  if (changed) listeners.forEach((listener) => listener());
}

// The native widgets, backup and headless reminder task read the original keys too.
function save(
  current: Owner,
  mirrorKeys: readonly string[],
  options?: { writeCache?: boolean; writeOwner?: boolean; serializedState?: string },
) {
  const pairs: [string, string][] = [];
  if (options?.writeCache !== false) {
    pairs.push([cacheKey(current.id), options?.serializedState ?? JSON.stringify(current.state)]);
  }
  if (options?.writeOwner !== false) {
    pairs.push([preferenceOwnerKey, current.id]);
  }
  const removed: string[] = [];
  for (const key of mirrorKeys) {
    const value = joinPreference(key, current.state.values);
    if (value === null) removed.push(key);
    else pairs.push([key, value]);
  }
  if (!pairs.length && !removed.length) return Promise.resolve();
  return ordered(async () => {
    if (pairs.length) await AsyncStorage.multiSet(pairs);
    if (removed.length) await AsyncStorage.multiRemove(removed);
  });
}

// Called serially by the session's ownership queue before exposing the signed-in screens.
export async function bindPreferences(id: string, previousId: string | null, loginMetadata?: unknown) {
  if (owner?.id === id) return;
  await disk;
  const stored = Object.fromEntries(await AsyncStorage.multiGet([cacheKey(id), preferenceOwnerKey, ...preferenceKeys]));
  let state: PreferenceState = { values: {}, pending: {}, revisions: {}, migrating: true };
  if (stored[cacheKey(id)]) {
    try {
      const parsed = JSON.parse(stored[cacheKey(id)]!);
      state = { values: safeFields(parsed.values), pending: safeFields(parsed.pending), revisions: safeFields(parsed.revisions), migrating: parsed.migrating === true };
    } catch { Object.assign(state, decodeRemote(safeFields(loginMetadata))); }
  } else if (!stored[preferenceOwnerKey] && (!previousId || previousId === id)) {
    for (const key of preferenceKeys) {
      if (stored[key] != null) Object.assign(state.values, splitPreference(key, stored[key]!));
    }
  }
  // A fresh sign-in already carries the server choices, including the startup tab.
  if (!stored[cacheKey(id)]) {
    const cloud = decodeRemote(safeFields(loginMetadata));
    Object.assign(state.values, cloud.values);
    state.revisions = cloud.revisions;
  }
  owner = { id, state, syncing: false };
  publish(state.values);
  const serializedState = JSON.stringify(state);
  const writeCache = stored[cacheKey(id)] !== serializedState;
  const writeOwner = stored[preferenceOwnerKey] !== id;
  const changedMirrorKeys = preferenceKeys.filter((key) => (raw[key] ?? null) !== (stored[key] ?? null));
  if (writeCache || writeOwner || changedMirrorKeys.length) {
    await save(owner, changedMirrorKeys, { writeCache, writeOwner, serializedState });
  }
}

export function unbindPreferences() {
  owner = null;
  publish({});
  return ordered(async () => { await AsyncStorage.multiRemove(preferenceKeys); });
}

const getServerNull = () => null;
const snapshotByKey = new Map<string, () => string | null>();
function getSnapshotForKey(key: string): () => string | null {
  let getter = snapshotByKey.get(key);
  if (!getter) {
    getter = () => raw[key] ?? null;
    snapshotByKey.set(key, getter);
  }
  return getter;
}

const parsedCache = new WeakMap<
  (value: string | null) => unknown,
  Map<string, { raw: string | null; parsed: unknown }>
>();

function getCachedParsed<T>(key: string, value: string | null, parse: (value: string | null) => T): T {
  let byKey = parsedCache.get(parse);
  if (!byKey) {
    byKey = new Map();
    parsedCache.set(parse, byKey);
  }
  const hit = byKey.get(key);
  if (hit && hit.raw === value) return hit.parsed as T;
  const parsed = parse(value);
  byKey.set(key, { raw: value, parsed });
  return parsed;
}

export const getPreference = (key: string) => raw[key] ?? null;
export function usePreference(key: string): string | null {
  return useSyncExternalStore(subscribe, getSnapshotForKey(key), getServerNull);
}
export function useParsedPreference<T>(key: string, parse: (value: string | null) => T): T {
  const value = usePreference(key);
  return useMemo(() => getCachedParsed(key, value, parse), [key, parse, value]);
}
export async function readPreference(key: string) {
  return owner ? getPreference(key) : AsyncStorage.getItem(key);
}
let requestSync: (() => void) | null = null;
export function onPreferenceEdit(callback: () => void) {
  requestSync = callback;
  return () => { if (requestSync === callback) requestSync = null; };
}

// A file is a source of missing fields, not a new edit. Reuse the first-sync
// migration rule: any existing account value wins when this device reconnects.
export async function restorePreference(id: string, key: string, expected: string | null, value: string) {
  const current = owner;
  if (!current || current.id !== id || getPreference(key) !== expected) throw new Error('changed');
  const fields = splitPreference(key, value);
  const missing = Object.entries(fields).filter(([field]) => !Object.hasOwn(current.state.values, field));
  if (!missing.length) return;
  Object.assign(current.state.values, Object.fromEntries(missing));
  current.state.migrating = true;
  publish(current.state.values);
  await save(current, [key]);
  requestSync?.();
}

export function writePreference(key: string, value: string): Promise<void> {
  const current = owner;
  if (!current) return Promise.resolve();
  const fields = splitPreference(key, value);
  const changed = Object.entries(fields).filter(([field, next]) => current.state.values[field] !== next);
  if (!changed.length) return Promise.resolve();
  const patch = Object.fromEntries(changed);
  Object.assign(current.state.values, patch);
  Object.assign(current.state.pending, patch);
  publish(current.state.values);
  const saved = save(current, [key]);
  requestSync?.();
  return saved;
}

export async function syncPreferences(id: string, exchange: (patch?: Fields) => Promise<Fields>) {
  const current = owner;
  if (!current || current.id !== id || current.syncing) return;
  current.syncing = true;
  try {
    await disk;
    let remote = await exchange();
    if (owner !== current) return;
    const nonce = Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, '0');
    const sent = preferencePatch(current.state, remote, nonce);
    if (Object.keys(sent).length) remote = await exchange(sent);
    if (owner !== current) return;
    const next = acceptPreferences(current.state, remote, sent);
    const modified = preferenceKeys.filter((key) => joinPreference(key, next.values) !== getPreference(key));
    const needsSave = modified.length || current.state.migrating || Object.keys(sent).length
      || Object.keys(next.revisions).some((key) => next.revisions[key] !== current.state.revisions[key]);
    current.state = next;
    if (modified.length) publish(next.values);
    if (needsSave) await save(current, modified);
    const uploaded = decodeRemote(sent).values;
    if (Object.entries(next.pending).some(([key, value]) => uploaded[key] !== value)) requestSync?.();
    return modified;
  } finally { current.syncing = false; }
}
