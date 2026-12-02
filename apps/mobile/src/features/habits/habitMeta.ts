import { onRecordChange, recordStorage } from '@/features/sync/storage';
import { useSyncExternalStore } from 'react';

import type { IconName } from '@/components/ui';
import type { PomodoroStep } from '@/features/routineRun/durations';

export type HabitTimeOfDay = 'morning' | 'afternoon' | 'evening' | 'anytime';

/**
 * What this device remembers about a habit beyond what the server stores: when in the day it belongs, and
 * how it looks (an emoji on a colour, and a line to cheer oneself on). Every field is optional, so the
 * `{ timeOfDay }` objects saved by earlier versions still read as they are.
 */
export interface HabitMeta {
  timeOfDay?: HabitTimeOfDay;
  after?: string;
  /** The days it belongs to: work days only, days off only, or (absent) every day. */
  days?: 'work' | 'rest';
  /** 요일 지정: ISO weekdays 1 (월) to 7 (일) it belongs to; absent means every weekday (dayType/model normalizeWeekdays). */
  weekdays?: number[];
  /** Routine runs: the app to open (package and the name it was picked under) and its length in minutes. */
  app?: string;
  appLabel?: string;
  /** Absent: it lasts until the owner marks it done. */
  minutes?: number;
  /**
   * Run as a 뽀모도로 instead of `minutes`: focus and break minutes, and focus rounds (absent: until 완료). An older
   * version of the app does not know it, sees no `minutes` and runs the routine until 완료.
   */
  pomodoro?: PomodoroStep;
  emoji?: string;
  color?: string;
  quote?: string;
}

export const HABIT_TIME_GROUPS: { key: HabitTimeOfDay; label: string; icon: IconName }[] = [
  { key: 'morning', label: '아침', icon: 'sunrise' },
  { key: 'afternoon', label: '오후', icon: 'sun' },
  { key: 'evening', label: '저녁', icon: 'moon' },
  { key: 'anytime', label: '언제든', icon: 'clock' },
];

const KEY = 'dayframe-habit-meta-v1';
let cache: Record<string, HabitMeta> = {};
let loaded = false;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((listener) => listener());
}

function ensureLoaded() {
  if (loaded) return;
  loaded = true;
  recordStorage.getItem(KEY)
    .then((raw) => {
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, HabitMeta>;
      if (parsed && typeof parsed === 'object') {
        cache = { ...parsed, ...cache };
        notify();
      }
    })
    .catch(() => {});
}

onRecordChange(KEY, raw => {
  loaded = true;
  cache = JSON.parse(raw ?? '{}');
  notify();
});

function save() {
  recordStorage.setItem(KEY, JSON.stringify(cache)).catch(() => {});
}

/**
 * Merges `patch` into what is stored for the habit, so setting the time of day keeps its emoji and colour.
 * A field given as an empty string or undefined is removed.
 */
export function setHabitMeta(habitId: string, patch: Partial<HabitMeta>): void {
  const merged: Record<string, unknown> = { ...cache[habitId] };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === '') delete merged[key];
    else merged[key] = value;
  }
  cache = { ...cache, [habitId]: merged as HabitMeta };
  notify();
  save();
}

export function deleteHabitMeta(habitId: string): void {
  if (!(habitId in cache)) return;
  const next = { ...cache };
  delete next[habitId];
  cache = next;
  notify();
  save();
}

export function getHabitMetaMap(): Record<string, HabitMeta> {
  ensureLoaded();
  return cache;
}

export function useHabitMetaMap(): Record<string, HabitMeta> {
  ensureLoaded();
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    () => cache,
    () => cache,
  );
}
