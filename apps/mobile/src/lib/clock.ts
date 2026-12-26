import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { deviceTimeZone, logicalToday, Temporal } from './dates';

const listeners = new Set<() => void>();
let minute = Math.floor(Date.now() / 60_000);
let timer: ReturnType<typeof setInterval> | null = null;
let appState: { remove: () => void } | null = null;

function check() {
  const next = Math.floor(Date.now() / 60_000);
  if (next === minute) return;
  minute = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!appState) {
    // A headless widget job can run JavaScript timers while the screens are hidden.
    const update = (state: string) => {
      if (state === 'active') {
        timer ??= setInterval(check, 15_000);
        check();
      } else if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };
    appState = AppState.addEventListener('change', update);
    update(AppState.currentState ?? 'active');
  } else if (timer !== null) {
    check();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      if (timer !== null) clearInterval(timer);
      appState?.remove();
      timer = null;
      appState = null;
    }
  };
}

const getMinute = () => minute;

/**
 * A number that changes once a minute and when the app returns to the foreground. Screens that sort
 * by "today" or show relative dates depend on it, so an app left open overnight rolls over on its own.
 */
export function useMinute(): number {
  return useSyncExternalStore(subscribe, getMinute, getMinute);
}

// Per-minute cached ISO date lookup so 20+ subscribers checking the same (zone, dayStartHour, minute)
// compute `logicalToday` at most once per minute and trigger React re-renders ONLY when the YYYY-MM-DD changes.
let cachedIsoMinute = -1;
const cachedIsoByKey = new Map<string, string>();

function logicalTodayIsoForMinute(zone: string, dayStartHour: number, currentMinute: number): string {
  if (currentMinute !== cachedIsoMinute) {
    cachedIsoMinute = currentMinute;
    cachedIsoByKey.clear();
  }
  const cacheKey = `${zone}|${dayStartHour}`;
  let iso = cachedIsoByKey.get(cacheKey);
  if (iso === undefined) {
    iso = logicalToday(zone, dayStartHour, Temporal.Instant.fromEpochMilliseconds(currentMinute * 60_000)).toString();
    cachedIsoByKey.set(cacheKey, iso);
  }
  return iso;
}

/**
 * Current logical date (`YYYY-MM-DD`) respecting `dayStartHour`.
 * Unlike `useMinute()`, this returns a primitive string so React only re-renders when the logical date
 * actually rolls over (once a day) or on foreground resume across midnight.
 */
export function useLogicalTodayKey(dayStartHour = 0, timeZone?: string): string {
  const zone = timeZone ?? deviceTimeZone();
  const getSnapshot = useCallback(
    () => logicalTodayIsoForMinute(zone, dayStartHour, minute),
    [zone, dayStartHour],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** One shared subscription for a mixed-zone list. Change identity only at a logical boundary. */
export function useHabitDates(habits: readonly { timezone: string }[] | undefined, hour: number) {
  const zones = useMemo(() => [...new Set(habits?.map(h => h.timezone))], [habits]);
  const read = useCallback(() => zones.map(zone => logicalTodayIsoForMinute(zone, hour, minute)).join(','), [zones, hour]);
  const snapshot = useSyncExternalStore(subscribe, read, read);
  return useMemo(() => {
    const days = snapshot.split(',');
    return new Map(zones.map((zone, i) => [zone, days[i]]));
  }, [zones, snapshot]);
}
