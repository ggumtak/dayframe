import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import { createLocalStore } from '@/lib/localStore';

import {
  type DayKind, dayKindOn, isDayKind, KEEP_PAST_DAYS, parseWeek, shiftDate, type WeekPattern, withDayKind, withWeekdayKind,
} from './model';

export interface DayTypeState {
  /** The days the owner set by hand, by ISO date (past, today or ahead). Other days follow `week`. */
  kinds: Record<string, DayKind>;
  /** Frozen habit logs written for days a habit sits out ("habitId|date"), so only those are ever taken back. */
  auto: string[];
  /** The owner's usual week (ISO weekday → kind); weekdays left out are 월–금 출근, 토·일 쉬는 날. */
  week: Partial<Record<number, DayKind>>;
}

export const dayTypes = createLocalStore<DayTypeState>({
  key: 'dayframe-day-type-v1', initial: { kinds: {}, auto: [], week: {} }, accountScoped: true,
  // Older builds stored only `kinds` and `auto`; a build that does not know `week` keeps reading those two.
  parse: raw => {
    const value = JSON.parse(raw) as Partial<DayTypeState> | null;
    const kinds: Record<string, DayKind> = {};
    for (const [date, kind] of Object.entries(value?.kinds ?? {})) if (isDayKind(kind)) kinds[date] = kind;
    return {
      kinds,
      auto: Array.isArray(value?.auto) ? value.auto.filter((key): key is string => typeof key === 'string') : [],
      week: parseWeek(value?.week),
    };
  },
});

const todayIso = () => logicalToday(deviceTimeZone(), getPersonalPrefs().dayStartHour).toString();

/** Keeps auto-freeze keys within `KEEP_PAST_DAYS` so past freezes can still be released cleanly. */
const recentAuto = (keys: string[], today: string): string[] => {
  const oldest = shiftDate(today, -KEEP_PAST_DAYS);
  return keys
    .filter((key) => {
      const sep = key.indexOf('|');
      return sep >= 0 && key.slice(sep + 1) >= oldest;
    })
    .sort((a, b) => a.slice(a.indexOf('|') + 1).localeCompare(b.slice(b.indexOf('|') + 1)))
    .slice(-KEEP_PAST_DAYS * 16);
};

/** Sets one date's kind (null: back to the usual week for that weekday). */
export function setDayKind(isoDate: string, kind: DayKind | null): void {
  dayTypes.set((previous) => ({ ...previous, kinds: withDayKind(previous.kinds, isoDate, kind, previous.week, todayIso()) }));
}

/** Sets the usual kind of one weekday (1 = 월 … 7 = 일) and prunes overrides on that weekday that now match the default. */
export function setWeekdayKind(weekday: number, kind: DayKind): void {
  dayTypes.set((previous) => {
    const updated = withWeekdayKind(previous.kinds, previous.week, weekday, kind);
    return { ...previous, week: updated.week, kinds: updated.kinds };
  });
}

export function recordAutoFreezes(added: string[], removed: string[]): void {
  const current = new Set(dayTypes.get().auto);
  if (added.every((key) => current.has(key)) && !removed.some((key) => current.has(key))) return;
  const today = todayIso();
  dayTypes.set((previous) => {
    const gone = new Set(removed);
    const next = new Set([...previous.auto.filter((key) => !gone.has(key)), ...added]);
    return { ...previous, auto: recentAuto([...next], today) };
  });
}

/** The kind of a date by the one rule (`dayKindOn`) and the stored state. */
export const kindOfDate = (state: Pick<DayTypeState, 'kinds' | 'week'>) => (isoDate: string): DayKind =>
  dayKindOn(isoDate, state.kinds, state.week);

export const getDayKind = (isoDate: string): DayKind => kindOfDate(dayTypes.get())(isoDate);

export function useDayKind(isoDate: string): DayKind {
  const state = dayTypes.useValue();
  return dayKindOn(isoDate, state.kinds, state.week);
}

export type { WeekPattern };
