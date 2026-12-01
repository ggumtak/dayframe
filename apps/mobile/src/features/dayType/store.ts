import { createLocalStore } from '@/lib/localStore';

import { type DayKind, dayKindOn } from './model';

interface DayTypeState {
  /** The days the owner set by hand, by ISO date. Other days follow the weekday. */
  kinds: Record<string, DayKind>;
  /** Frozen habit logs written for days a habit sits out ("habitId|date"), so only those are ever taken back. */
  auto: string[];
}

const KEEP = 60;

export const dayTypes = createLocalStore<DayTypeState>({
  key: 'dayframe-day-type-v1', initial: { kinds: {}, auto: [] }, accountScoped: true,
  parse: raw => {
    const value = JSON.parse(raw) as Partial<DayTypeState> | null;
    const kinds: Record<string, DayKind> = {};
    for (const [date, kind] of Object.entries(value?.kinds ?? {})) if (kind === 'work' || kind === 'duty' || kind === 'rest') kinds[date] = kind;
    return { kinds, auto: Array.isArray(value?.auto) ? value.auto.filter((key): key is string => typeof key === 'string') : [] };
  },
});

/** Only recent days matter; older entries are dropped as new ones are written. */
const recent = <T extends string>(keys: T[], dateOf: (key: T) => string): T[] =>
  [...keys].sort((a, b) => dateOf(a).localeCompare(dateOf(b))).slice(-KEEP * 8);

export function setDayKind(isoDate: string, kind: DayKind): void {
  dayTypes.set((previous) => {
    const dates = Object.keys(previous.kinds).filter((date) => date !== isoDate).sort().slice(-(KEEP - 1));
    return { ...previous, kinds: { ...Object.fromEntries(dates.map((date) => [date, previous.kinds[date]])), [isoDate]: kind } };
  });
}

export function recordAutoFreezes(added: string[], removed: string[]): void {
  const current = new Set(dayTypes.get().auto);
  if (added.every((key) => current.has(key)) && !removed.some((key) => current.has(key))) return;
  dayTypes.set((previous) => {
    const gone = new Set(removed);
    const next = new Set([...previous.auto.filter((key) => !gone.has(key)), ...added]);
    return { ...previous, auto: recent([...next], (key) => key.slice(key.indexOf('|') + 1)) };
  });
}

export const getDayKind = (isoDate: string): DayKind => dayKindOn(isoDate, dayTypes.get().kinds);

export function useDayKind(isoDate: string): DayKind {
  return dayKindOn(isoDate, dayTypes.useValue().kinds);
}
