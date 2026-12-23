import { parseRecordDate } from './recordDate.ts';
import {
  CUSTOM_DAY_KIND_ICONS, DAY_KIND_LABEL, type DayKind, type DayKindIcon, type DayTypeState, hiddenBuiltinOptions, isBuiltinDayKind,
  isDayKind, KEEP_PAST_DAYS, MAX_CUSTOM_DAY_KINDS, MAX_DAY_KIND_LABEL_CHARS, shiftDate, weekdayKind,
  withAddedCustomDayKind, withDayKind, withRestoredBuiltinDayKind, withWeekdayKind,
} from './dayTypes.ts';

/**
 * One change to the 하루 유형 calendar, by the same rules for 하루 유형 관리, 에일리 and MCP. Merging and deleting are not
 * here: they also move habit links and keep a recovery frame (dayChanges.ts).
 */
export type DayTypeEdit =
  | { action: 'add'; name: string; icon?: string; newId: string }
  | { action: 'restore'; id: string }
  | { action: 'update'; id: string; name?: string; icon?: string }
  | { action: 'reorder'; orderedIds: readonly string[] }
  | { action: 'set_date'; dates: readonly string[]; kind: DayKind | null; today: string }
  | { action: 'set_weekday'; weekday: number; kind: DayKind };

export type DayTypeProblem = 'name' | 'long' | 'duplicate' | 'limit' | 'icon' | 'builtin' | 'missing' | 'shown' | 'order' | 'date' | 'old' | 'weekday';
export type DayTypeEdited = {
  state: DayTypeState;
  /** The type the change is about, when there is one. */
  id?: string;
  /** Typing the name of a hidden built-in brings that one back instead of making a second one. */
  restored?: boolean;
  /** ISO weekdays whose usual type is different now. */
  weekdays: number[];
};

const tidy = (name: string) => name.replace(/\s+/g, ' ').trim();
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const isIcon = (value: string): value is DayKindIcon => (CUSTOM_DAY_KIND_ICONS as readonly string[]).includes(value);
const weekOf = (state: DayTypeState) => [1, 2, 3, 4, 5, 6, 7].map((day) => weekdayKind(day, state.week, state.custom, state.hiddenBuiltins));

/** Renames or changes the icon, keeping the ID: every habit, date and weekday that uses the type stays linked. */
function update(state: DayTypeState, { id, name, icon }: Extract<DayTypeEdit, { action: 'update' }>): DayTypeState | DayTypeProblem {
  if (isBuiltinDayKind(id)) return 'builtin';
  const old = state.custom.find((item) => item.id === id);
  if (!old) return 'missing';
  const label = name === undefined ? old.label : tidy(name);
  if (!label) return 'name';
  if (label.length > MAX_DAY_KIND_LABEL_CHARS) return 'long';
  // The names of the built-ins stay theirs even while hidden: bringing one back would otherwise drop this type.
  if (label !== old.label && (['출근', ...Object.values(DAY_KIND_LABEL)].some((other) => same(label, other))
    || state.custom.some((item) => item.id !== id && same(item.label, label)))) return 'duplicate';
  if (icon !== undefined && !isIcon(icon)) return 'icon';
  if (label === old.label && (icon === undefined || icon === old.icon)) return state;
  const next = { ...old, label, ...(icon !== undefined && { icon: icon as DayKindIcon }) };
  return { ...state, custom: state.custom.map((item) => (item.id === id ? next : item)) };
}

/** The listed types first, the others after them as they were. The two built-ins always come first and never move. */
function reorder(state: DayTypeState, orderedIds: readonly string[]): DayTypeState | DayTypeProblem {
  if (orderedIds.some(isBuiltinDayKind)) return 'builtin';
  if (!orderedIds.length || new Set(orderedIds).size !== orderedIds.length) return 'order';
  const byId = new Map(state.custom.map((item) => [item.id, item]));
  if (!orderedIds.every((id) => byId.has(id))) return 'missing';
  const custom = [...orderedIds.map((id) => byId.get(id)!), ...state.custom.filter((item) => !orderedIds.includes(item.id))];
  if (custom.every((item, i) => item === state.custom[i])) return state;
  // While a built-in is hidden, a weekday without its own setting takes the first type. Moving types is only about how
  // they are listed, so such a weekday is written down before the first one changes.
  const week = { ...state.week };
  weekOf(state).forEach((kind, i) => {
    if (weekdayKind(i + 1, state.week, custom, state.hiddenBuiltins) !== kind) week[i + 1] = kind;
  });
  return { ...state, custom, week };
}

function change(state: DayTypeState, edit: DayTypeEdit): DayTypeState | DayTypeProblem | { state: DayTypeState; id: string; restored?: boolean } {
  const active = (kind: DayKind) => isDayKind(kind, state.custom, state.hiddenBuiltins);
  switch (edit.action) {
    case 'add': {
      const name = tidy(edit.name);
      if (!name) return 'name';
      if (name.length > MAX_DAY_KIND_LABEL_CHARS) return 'long';
      if (edit.icon !== undefined && !isIcon(edit.icon)) return 'icon';
      const added = withAddedCustomDayKind(state, { id: edit.newId, label: name, icon: edit.icon as DayKindIcon | undefined });
      if (!added.created) return added.reason === 'limit' ? 'limit' : 'duplicate';
      return { state: added.state, id: added.created.id, ...(added.restoredBuiltin && { restored: true }) };
    }
    case 'restore': {
      const { id } = edit;
      if (!isBuiltinDayKind(id)) return 'missing';
      if (!hiddenBuiltinOptions(state.hiddenBuiltins).some((option) => option.id === id)) return 'shown';
      return { state: withRestoredBuiltinDayKind(state, id), id, restored: true };
    }
    case 'update': return update(state, edit);
    case 'reorder': return reorder(state, edit.orderedIds);
    case 'set_date': {
      if (!edit.dates.length || !edit.dates.every(parseRecordDate)) return 'date';
      if (edit.dates.some((date) => date < shiftDate(edit.today, -KEEP_PAST_DAYS))) return 'old';
      if (edit.kind !== null && !active(edit.kind)) return 'missing';
      const kinds = edit.dates.reduce((all, date) =>
        withDayKind(all, date, edit.kind, state.week, edit.today, state.custom, state.hiddenBuiltins), state.kinds);
      return { ...state, kinds };
    }
    case 'set_weekday': {
      if (!Number.isInteger(edit.weekday) || edit.weekday < 1 || edit.weekday > 7) return 'weekday';
      if (!active(edit.kind)) return 'missing';
      return { ...state, ...withWeekdayKind(state.kinds, state.week, edit.weekday, edit.kind, state.custom, state.hiddenBuiltins) };
    }
  }
}

/** The calendar after one change, or why it is refused. The input is never changed. */
export function editDayTypes(state: DayTypeState, edit: DayTypeEdit): DayTypeEdited | { problem: DayTypeProblem } {
  const result = change(state, edit);
  if (typeof result === 'string') return { problem: result };
  const next = 'state' in result ? result.state : result;
  const before = weekOf(state);
  return {
    state: next,
    ...('state' in result ? { id: result.id, ...(result.restored && { restored: true }) } : edit.action === 'update' ? { id: edit.id } : {}),
    weekdays: weekOf(next).flatMap((kind, i) => (kind === before[i] ? [] : [i + 1])),
  };
}
