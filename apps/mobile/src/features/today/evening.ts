import type { TaskLinks } from '../tasks/taskChain.ts';

type Entry = { kind: 'task'; key: string; task: { id: string } } | { kind: 'habit'; key: string; habit: { id: string } };

/**
 * The tasks of the evening: marked 오늘 저녁 or falling in the evening slot, and whatever follows one of them or an
 * evening habit, whatever its own time (so a follower never moves ahead of what it waits for).
 */
export function eveningTasks<T extends { id: string }>(
  tasks: readonly T[], links: TaskLinks, inEvening: (task: T) => boolean, eveningHabit: (id: string) => boolean = () => false,
): string[] {
  const own = new Set(tasks.filter(inEvening).map((task) => task.id));
  const listed = new Set(tasks.map((task) => task.id));
  return tasks.filter(({ id }) => {
    const seen = new Set<string>();
    for (let at: string | undefined = id; at && listed.has(at) && !seen.has(at);) {
      if (own.has(at)) return true;
      seen.add(at);
      const link: TaskLinks[string] | undefined = links[at];
      if (link?.kind === 'habit') return eveningHabit(link.id);
      at = link?.id;
    }
    return false;
  }).map((task) => task.id);
}

const isEvening = (entry: Entry, tasks: ReadonlySet<string>, groups: ReadonlyMap<string, string>) =>
  entry.kind === 'task' ? tasks.has(entry.task.id) : groups.get(entry.habit.id) === 'evening';

/** Evening rows last, everything else in its place. For the automatic day order only: a dropped order is kept. */
export function eveningLast<E extends Entry>(entries: E[], tasks: ReadonlySet<string>, groups: ReadonlyMap<string, string>): E[] {
  const late = entries.filter((entry) => isEvening(entry, tasks, groups));
  if (!late.length) return entries;
  return [...entries.filter((entry) => !isEvening(entry, tasks, groups)), ...late];
}

/**
 * The row the 저녁 heading stands above: where the evening rows close the list. Null when there are none or when some
 * stand among the others, as in 직접 정렬 (`lead` was moved to the top on purpose and does not count).
 */
export function eveningFrom(
  entries: readonly Entry[], tasks: ReadonlySet<string>, groups: ReadonlyMap<string, string>, lead?: string,
): string | null {
  let start = entries.length;
  while (start > 0 && isEvening(entries[start - 1], tasks, groups)) start--;
  if (start === entries.length) return null;
  return entries.slice(0, start).some((entry) => entry.key !== lead && isEvening(entry, tasks, groups)) ? null : entries[start].key;
}

