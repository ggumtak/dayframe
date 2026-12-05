/**
 * Where a habit is listed, in one place for every surface that shows habits in order: the 습관 tab's time groups,
 * 할 일's habit circles and rows (automatic order), the routine bar and runs, and the habit widget. Pure and free of
 * React Native so it can be tested on its own.
 *
 * The rule: a habit set to start after another (시작 조건 → "X 완료 후") belongs to X's time group and comes right after
 * X; several habits after the same X keep the owner's order (습관 순서); chains of chains follow the same way. The group
 * of a chain is the group of the habit at its head (기상 후: 아침).
 *
 * Fallbacks, so a row is never lost, invented or shown twice:
 * - the habit it follows is archived or not listed now (another kind of day, another weekday, the view filter): it is
 *   still listed in that habit's group (its group is read from what is stored about it), at the place that habit would
 *   take, as a habit of its own;
 * - the habit it follows is deleted and nothing is stored about it any more: its own time of day (set to the group of
 *   the habit it was linked to when the link was made);
 * - a loop (A after B, B after A, which the editor does not allow but a merge of two devices could make): each keeps its
 *   own time of day and every habit is still listed once.
 */
import { WAKE } from './chain.ts';
import type { HabitTimeOfDay } from './habitMeta.ts';

/** The time groups in the order they are listed. */
export const TIME_GROUP_ORDER: readonly HabitTimeOfDay[] = ['morning', 'afternoon', 'evening', 'anytime'];

/** What placing a habit reads from its HabitMeta. */
export interface HabitPlacementInfo {
  timeOfDay?: HabitTimeOfDay;
  after?: string;
}

type InfoOf = (id: string) => HabitPlacementInfo | undefined;

const groupOf = (value: unknown): HabitTimeOfDay =>
  (TIME_GROUP_ORDER as readonly unknown[]).includes(value) ? (value as HabitTimeOfDay) : 'anytime';

/**
 * The time group a habit is listed in (see the file comment). `known` holds the ids of habits that exist (archived or
 * not); a link to anything else that has nothing stored either is a dangling link.
 */
export function habitTimeGroup(id: string, infoOf: InfoOf, known: ReadonlySet<string>): HabitTimeOfDay {
  const seen = new Set([id]);
  let cursor = id;
  for (;;) {
    const info = infoOf(cursor);
    const parent = info?.after;
    if (!parent) return groupOf(info?.timeOfDay);
    if (parent === WAKE) return 'morning';
    // A loop: a habit in it keeps its own setting; one that leads into it takes the setting of the habit it enters at.
    if (seen.has(parent)) return groupOf(infoOf(parent)?.timeOfDay);
    // Linked to a habit that is gone: its own setting (the group it was linked into).
    if (!known.has(parent) && !infoOf(parent)) return groupOf(info?.timeOfDay);
    seen.add(parent);
    cursor = parent;
  }
}

export interface PlacedHabit<H> {
  habit: H;
  group: HabitTimeOfDay;
  /** Set when it is listed right after the habit it starts after (that habit is in this list, in the same group). */
  parent?: string;
}

/**
 * `habits` (the live ones, in the owner's order) in the order they are listed, each with its group: the groups in
 * TIME_GROUP_ORDER, and in each group every habit followed at once by the habits set to start after it. Every habit
 * of `habits` comes back exactly once, whatever the links say. `known` adds the ids of habits not in `habits` that
 * still exist (archived), so a link to them is not taken for a dangling one.
 */
export function placeHabits<H extends { id: string }>(
  habits: readonly H[], infoOf: InfoOf, known: Iterable<string> = [],
): PlacedHabit<H>[] {
  const unique: H[] = [];
  const byId = new Map<string, H>();
  for (const habit of habits) {
    if (byId.has(habit.id)) continue;
    byId.set(habit.id, habit);
    unique.push(habit);
  }
  const exists = new Set([...byId.keys(), ...known]);
  const group = new Map(unique.map((habit) => [habit.id, habitTimeGroup(habit.id, infoOf, exists)]));
  // A habit hangs under the nearest ancestor listed here in the same group (passing over archived/unlisted middle steps).
  const parentOf = (id: string): string | undefined => {
    const seen = new Set([id]);
    let cursor = infoOf(id)?.after;
    while (cursor && cursor !== WAKE && !byId.has(cursor) && !seen.has(cursor)) {
      if (!exists.has(cursor) && !infoOf(cursor)) return undefined;
      seen.add(cursor);
      cursor = infoOf(cursor)?.after;
    }
    return cursor && cursor !== WAKE && cursor !== id && byId.has(cursor) && group.get(cursor) === group.get(id)
      ? cursor
      : undefined;
  };
  const children = new Map<string, H[]>();
  for (const habit of unique) {
    const parent = parentOf(habit.id);
    if (parent) {
      const list = children.get(parent);
      if (list) list.push(habit);
      else children.set(parent, [habit]);
    }
  }
  const placed: PlacedHabit<H>[] = [];
  const visited = new Set<string>();
  const visit = (habit: H, parent?: string) => {
    if (visited.has(habit.id)) return;
    visited.add(habit.id);
    placed.push(parent ? { habit, group: group.get(habit.id)!, parent } : { habit, group: group.get(habit.id)! });
    for (const child of children.get(habit.id) ?? []) visit(child, habit.id);
  };
  for (const key of TIME_GROUP_ORDER) {
    const members = unique.filter((habit) => group.get(habit.id) === key);
    for (const habit of members) if (!parentOf(habit.id)) visit(habit);
    // Only loops (and what hangs under them) are left over here: list each from the habit where the loop closes.
    for (const habit of members) {
      if (visited.has(habit.id)) continue;
      const walked = new Set<string>();
      let start = habit;
      for (let up = parentOf(start.id); up && !walked.has(start.id); up = parentOf(start.id)) {
        walked.add(start.id);
        start = byId.get(up)!;
      }
      visit(start);
    }
  }
  return placed;
}

/** `habits` in the order they are listed (placeHabits), without the groups. */
export function habitDisplayOrder<H extends { id: string }>(habits: readonly H[], infoOf: InfoOf, known?: Iterable<string>): H[] {
  return placeHabits(habits, infoOf, known).map((entry) => entry.habit);
}

export interface HabitGroup<H> {
  key: HabitTimeOfDay;
  items: H[];
  /** Placed entries preserving each item's resolved `parent` link for chain display. */
  entries: PlacedHabit<H>[];
}

/**
 * The 습관 tab's cards: the placed habits that `shown` keeps, by group in order, empty groups left out. With no habit
 * outside 언제든 there is one card (`timed` false) and it carries no title.
 */
export function habitGroups<H extends { id: string }>(
  placed: readonly PlacedHabit<H>[], shown: (habit: H) => boolean,
): { groups: HabitGroup<H>[]; timed: boolean } {
  const kept = placed.filter((entry) => shown(entry.habit));
  const groups = TIME_GROUP_ORDER
    .map((key) => {
      const entries = kept.filter((entry) => entry.group === key);
      return { key, items: entries.map((entry) => entry.habit), entries };
    })
    .filter((entry) => entry.items.length > 0);
  return { groups, timed: kept.some((entry) => entry.group !== 'anytime') };
}
