import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import { uuid } from '@/lib/ids';
import { createLocalStore } from '@/lib/localStore';

import { equalData } from '../../../../../packages/shared/dayChanges';
import { type DayTypeEdit, type DayTypeProblem, editDayTypes } from '../../../../../packages/shared/dayTypeEdits';

import {
  allDayKinds,
  type BuiltinDayKind,
  type CustomDayKind,
  type DayKind,
  type DayKindIcon,
  type DayKindOption,
  dayKindOn,
  type DayTypeState,
  EMPTY_DAY_TYPE_STATE,
  KEEP_PAST_DAYS,
  mergeDayTypeStates,
  parseDayTypeState,
  shiftDate,
  type WeekPattern,
  withAddedCustomDayKind,
  withDayKind,
  withRestoredBuiltinDayKind,
  withWeekdayKind,
} from './model';

export type { DayTypeState };

export const dayTypes = createLocalStore<DayTypeState>({
  key: 'dayframe-day-type-v1',
  initial: EMPTY_DAY_TYPE_STATE,
  accountScoped: true,
  // Older builds stored only `kinds` and `auto`; a build that does not know `week` or `custom` keeps reading what it knows.
  parse: parseDayTypeState,
  mergeOnHydrate: mergeDayTypeStates,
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
  dayTypes.set((previous) => ({
    ...previous,
    kinds: withDayKind(previous.kinds, isoDate, kind, previous.week, todayIso(), previous.custom, previous.hiddenBuiltins),
  }));
}

/** Sets the usual kind of one weekday (1 = 월 … 7 = 일) and prunes overrides on that weekday that now match the default. */
export function setWeekdayKind(weekday: number, kind: DayKind): void {
  dayTypes.set((previous) => {
    const updated = withWeekdayKind(previous.kinds, previous.week, weekday, kind, previous.custom, previous.hiddenBuiltins);
    return { ...previous, week: updated.week, kinds: updated.kinds };
  });
}

/** Creates a new custom day category (or restores a hidden built-in if typed by name). */
export function addCustomDayKind(
  label: string,
  icon?: DayKindIcon,
): { created: CustomDayKind | null; restoredBuiltin?: BuiltinDayKind; reason?: 'empty' | 'duplicate' | 'limit' } {
  let outcome: { created: CustomDayKind | null; restoredBuiltin?: BuiltinDayKind; reason?: 'empty' | 'duplicate' | 'limit' } = {
    created: null,
  };
  const id = `c_${uuid().slice(0, 8)}`;
  dayTypes.set((previous) => {
    const res = withAddedCustomDayKind(previous, { id, label, icon });
    outcome = { created: res.created, restoredBuiltin: res.restoredBuiltin, reason: res.reason };
    return res.state;
  });
  return outcome;
}

/**
 * Rename, icon, order and the like, by the rules MCP follows too. Null when it no longer changes anything. The undo
 * takes back only this edit, and throws when the types, dates or weekdays are no longer as it left them.
 */
export function applyDayTypeEdit(edit: DayTypeEdit): { undo: () => void } | { problem: DayTypeProblem } | null {
  const before = dayTypes.get();
  const result = editDayTypes(before, edit.action === 'add' ? { ...edit, newId: `c_${uuid().slice(0, 8)}` } : edit);
  if ('problem' in result) return result;
  const after = result.state;
  if (after === before || equalData(after, before)) return null;
  dayTypes.set(after);
  return { undo: () => {
    // The freeze marks belong to the habit engine, which may have moved them on since.
    if (!equalData({ ...dayTypes.get(), auto: [] }, { ...after, auto: [] })) throw new Error('Day types changed since this edit');
    dayTypes.set((current) => ({ ...before, auto: current.auto }));
  } };
}

// Deleting or merging a day type is never a local edit: it goes through the atomic server transaction in
// `cleanup.ts` / `saveDays()`, which moves habit, date and weekday links together and keeps an undo frame.

/** Restores a previously deleted built-in day category (`work` or `rest`). */
export function restoreBuiltinDayKind(id: BuiltinDayKind): void {
  dayTypes.set((previous) => withRestoredBuiltinDayKind(previous, id));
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
export const kindOfDate = (
  state: Pick<DayTypeState, 'kinds' | 'week'> & { custom?: readonly CustomDayKind[]; hiddenBuiltins?: readonly BuiltinDayKind[] },
) => (isoDate: string): DayKind => dayKindOn(isoDate, state.kinds, state.week, state.custom, state.hiddenBuiltins);

export const getDayKind = (isoDate: string): DayKind => kindOfDate(dayTypes.get())(isoDate);

export function useDayKind(isoDate: string): DayKind {
  const state = dayTypes.useValue();
  return dayKindOn(isoDate, state.kinds, state.week, state.custom, state.hiddenBuiltins);
}

export function useDayKinds(): DayKindOption[] {
  const state = dayTypes.useValue();
  return allDayKinds(state.custom, state.hiddenBuiltins);
}

export type { WeekPattern };
