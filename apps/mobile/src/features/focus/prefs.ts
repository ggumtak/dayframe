import { onRecordChange, recordStorage } from '@/features/sync/storage';
import { useSyncExternalStore } from 'react';

import { readPreference, useParsedPreference, writePreference } from '@/features/settings/accountPreferences';

import { defaultFocusPrefs, type FocusPrefs, normalizeFocusPrefs } from './model';

export {
  clampInt, defaultFocusPrefs, FOCUS_LIMITS, type FocusDayBar, focusDoneTitle, type FocusMode, type FocusPrefs, nextBreak, normalizeFocusPrefs,
  STOPWATCH_MAX_SECONDS, weeklyFocusStats,
} from './model';

const KEY = 'dayframe-focus-prefs';
function parse(raw: string | null): FocusPrefs {
  try { return normalizeFocusPrefs(JSON.parse(raw ?? '{}')); } catch { return defaultFocusPrefs; }
}
export const loadFocusPrefs = async () => parse(await readPreference(KEY));
export const useFocusPrefs = () => useParsedPreference(KEY, parse);
export function setFocusPrefs(patch: Partial<FocusPrefs>): void {
  void writePreference(KEY, JSON.stringify(patch)).catch(() => {});
}

/** Persisted pause & +5m extension state for the currently running focus session so restarts never lose it. */
export interface FocusSessionMod {
  id: string;
  pausedAt: number | null;
  pausedMs: number;
  extraSeconds: number;
}

export const EMPTY_SESSION_MOD: FocusSessionMod = { id: '', pausedAt: null, pausedMs: 0, extraSeconds: 0 };
const MOD_KEY = 'dayframe-focus-session-mod';
let currentMod: FocusSessionMod = EMPTY_SESSION_MOD;
let modLoaded = false;
let modRead: Promise<void> = Promise.resolve();
/** The stored value has been read (never true when that failed), so changing it loses no earlier pause or extension. */
let modReady = false;
const modListeners = new Set<() => void>();

function normalizeSessionMod(raw: string | null): FocusSessionMod {
  if (!raw) return EMPTY_SESSION_MOD;
  try {
    const parsed = JSON.parse(raw) as Partial<FocusSessionMod> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || typeof parsed.id !== 'string' || !parsed.id) {
      return EMPTY_SESSION_MOD;
    }
    return {
      id: parsed.id,
      pausedAt: typeof parsed.pausedAt === 'number' && Number.isFinite(parsed.pausedAt) ? parsed.pausedAt : null,
      pausedMs: typeof parsed.pausedMs === 'number' && Number.isFinite(parsed.pausedMs) && parsed.pausedMs >= 0 ? parsed.pausedMs : 0,
      extraSeconds: typeof parsed.extraSeconds === 'number' && Number.isFinite(parsed.extraSeconds)
        ? Math.max(-28_740, Math.min(28_800, Math.round(parsed.extraSeconds)))
        : 0,
    };
  } catch {
    return EMPTY_SESSION_MOD;
  }
}

function ensureModLoaded() {
  if (modLoaded) return;
  modLoaded = true;
  modRead = recordStorage.getItem(MOD_KEY)
    .then((raw) => {
      modReady = true;
      const next = normalizeSessionMod(raw);
      if (next.id) currentMod = next;
      modListeners.forEach((listener) => listener());
    })
    .catch(() => {});
}

onRecordChange(MOD_KEY, raw => {
  modLoaded = modReady = true;
  currentMod = normalizeSessionMod(raw);
  modListeners.forEach(listener => listener());
});

export function setFocusSessionMod(next: FocusSessionMod): void {
  currentMod = next;
  modListeners.forEach((listener) => listener());
  if (!next.id) recordStorage.removeItem(MOD_KEY).catch(() => {});
  else recordStorage.setItem(MOD_KEY, JSON.stringify(next)).catch(() => {});
}

function subscribeSessionMod(listener: () => void): () => void {
  ensureModLoaded();
  modListeners.add(listener);
  return () => { modListeners.delete(listener); };
}

export function getSessionModSnapshot(): FocusSessionMod {
  ensureModLoaded();
  return currentMod;
}

/** The same once the stored value is read, for writes sent again right after a restart. */
export async function focusSessionModReady(): Promise<FocusSessionMod> {
  ensureModLoaded();
  await modRead;
  return currentMod;
}

function getSessionModServerSnapshot(): FocusSessionMod {
  return EMPTY_SESSION_MOD;
}

export function useFocusSessionMod(): FocusSessionMod {
  return useSyncExternalStore(subscribeSessionMod, getSessionModSnapshot, getSessionModServerSnapshot);
}

const getModReady = () => modReady;
export const useFocusSessionModReady = () => useSyncExternalStore(subscribeSessionMod, getModReady, getModReady);
