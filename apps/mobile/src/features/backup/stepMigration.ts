import { isGrowthKey, readPage } from '../../../../../packages/shared/growth.ts';
import { catalogKey, isStepKey, stepIndex, type StepPage } from '../../../../../packages/shared/habitSteps.ts';
import { planningBindingsKey } from '../../../../../packages/shared/planningExtras.ts';
import { stepCopy } from '../habitSteps/copy.ts';
import { currentPage, importSteps, type StepBook } from '../habitSteps/state.ts';
import type { BackupFile, BackupServerData } from './format.ts';

type Resolve = (id: string) => string | undefined;

// Resolve a whole connected family at once. A fork or cycle has no safe automatic mapping.
function resolver(current: BackupServerData, incoming: BackupServerData, catalog: StepPage, blocked: boolean) {
  const { members, links } = stepIndex(catalog);
  const present = new Set([...current.habits, ...incoming.habits].map(h => h.id));
  const targets = new Map<string, string | undefined>();
  for (const family of members.values()) {
    const ends = [...family].filter(id => !links.has(id));
    if (ends.length !== 1 || [...family].some(id => (links.get(id)?.size ?? 0) > 1)) {
      for (const id of family) targets.set(id, undefined);
      continue;
    }
    // Walk back from the unique sink, preferring the furthest present successor.
    const parents = new Map<string, string[]>();
    for (const id of family) for (const to of links.get(id) ?? []) {
      if (!parents.has(to)) parents.set(to, []);
      parents.get(to)!.push(id);
    }
    const queue: [string, string | undefined][] = [[ends[0], undefined]];
    while (queue.length) {
      const [id, successor] = queue.pop()!;
      const target = successor ?? (present.has(id) ? id : undefined);
      targets.set(id, target);
      for (const parent of parents.get(id) ?? []) queue.push([parent, target]);
    }
  }
  const unresolved = new Set<string>();
  const resolve: Resolve = id => {
    const result = blocked ? undefined : targets.has(id) ? targets.get(id) : id;
    if (!result) unresolved.add(id);
    return result;
  };
  return { resolve, unresolved };
}

function serverRows(incoming: BackupServerData, resolve: Resolve): BackupServerData {
  const logs = new Map<string, BackupServerData['habit_logs'][number]>();
  for (const log of incoming.habit_logs) {
    const target = resolve(log.habit_id);
    if (!target) continue;
    const key = target + ':' + log.log_date;
    if (!logs.has(key) || target === log.habit_id) logs.set(key, { ...log, habit_id: target });
  }
  return {
    ...incoming,
    habits: incoming.habits.filter(h => h.id === resolve(h.id)),
    habit_logs: [...logs.values()],
    focus_sessions: incoming.focus_sessions.flatMap(row => {
      if (!row.habit_id) return [row];
      const habit_id = resolve(row.habit_id);
      return habit_id ? [{ ...row, habit_id }] : [];
    }),
  };
}

// File rows have already passed sanitizeDevice. Map only typed habit references, never
// arbitrary UUID-looking text. mergeDevice still gives destination settings precedence.
function deviceRows(device: BackupFile['device'], resolve: Resolve) {
  const result: BackupFile['device'] = {};
  function keyed<T>(rows: Record<string, T>) {
    const out: Record<string, T> = Object.create(null);
    for (const [id, value] of Object.entries(rows)) {
      const target = resolve(id);
      if (target && (target === id || !Object.hasOwn(out, target))) out[target] = value;
    }
    return out;
  }
  type Subject = { habitId?: string };
  function subject(row: Subject) {
    if (row.habitId) row.habitId = resolve(row.habitId);
  }
  for (const [key, raw] of Object.entries(device)) {
    if (isStepKey(key)) continue;
    if (isGrowthKey(key)) {
      const page = readPage(key, JSON.parse(raw));
      const entryId = (id: string) => id.replace(/^h:([^:]+):/, (_, habit) => 'h:' + (resolve(habit) ?? habit) + ':');
      for (const item of [...page.items, ...page.copies ?? []]) {
        if (item.kind === 'entry' && item.habitId) {
          const target = resolve(item.habitId);
          if (target) {
            item.habitId = target;
            if (!item.focusId) item.id = entryId(item.id);
          }
        } else if (item.kind !== 'entry' && item.link?.kind === 'habit') {
          const id = resolve(item.link.id);
          if (id) item.link.id = id;
          else delete item.link;
        }
      }
      page.deletedIds = [...new Set(page.deletedIds.map(entryId))];
      const seen = new Set(page.deletedIds);
      page.items = page.items.filter(item => {
        if (seen.has(item.id)) {
          (page.copies ??= []).push(item);
          return false;
        }
        seen.add(item.id);
        return true;
      });
      result[key] = JSON.stringify(page);
      continue;
    }
    switch (key) {
      case 'dayframe-habit-order-v1':
      case 'dayframe-today-order-v1': {
        const ids: string[] = JSON.parse(raw);
        const mapped = ids.map(id => {
          if (key === 'dayframe-habit-order-v1') return resolve(id);
          if (!id.startsWith('habit:')) return id;
          const target = resolve(id.slice(6));
          return target && 'habit:' + target;
        });
        result[key] = JSON.stringify([...new Set(mapped.filter(Boolean))]);
        break;
      }
      case 'dayframe-task-links-v1': {
        const links: Record<string, { kind: string; id: string }> = JSON.parse(raw);
        for (const [task, link] of Object.entries(links)) if (link.kind === 'habit') {
          const target = resolve(link.id);
          if (target) link.id = target;
          else delete links[task];
        }
        result[key] = JSON.stringify(links);
        break;
      }
      case 'dayframe-habit-meta-v1': {
        const meta = keyed<{ after?: string; pomodoro?: { subjects?: Subject[] } }>(JSON.parse(raw));
        for (const [id, row] of Object.entries(meta)) {
          if (row.after && row.after !== 'wake') {
            const after = resolve(row.after);
            row.after = after === id ? undefined : after;
          }
          row.pomodoro?.subjects?.forEach(subject);
        }
        result[key] = JSON.stringify(meta);
        break;
      }
      case 'dayframe-reminder-overrides':
      case 'dayframe-pomodoro-progress-v1': {
        const row = JSON.parse(raw);
        if (row.habits) row.habits = keyed(row.habits);
        for (const group of Object.values<{ completedByItem: Record<string, number>; totalByItem?: Record<string, number> }>(row.groups ?? {})) {
          group.completedByItem = keyed(group.completedByItem);
          if (group.totalByItem) group.totalByItem = keyed(group.totalByItem);
        }
        result[key] = JSON.stringify(row);
        break;
      }
      case 'dayframe-pomodoro-rotations-v1': {
        const groups: { items: Subject[] }[] = JSON.parse(raw);
        for (const group of groups) group.items.forEach(subject);
        result[key] = JSON.stringify(groups);
        break;
      }
      case planningBindingsKey: {
        const row = JSON.parse(raw);
        if (row.morningHabitId) row.morningHabitId = resolve(row.morningHabitId) ?? null;
        if (row.eveningHabitId) row.eveningHabitId = resolve(row.eveningHabitId) ?? null;
        if (!row.morningHabitId || row.morningHabitId !== row.eveningHabitId) result[key] = JSON.stringify(row);
        break;
      }
      default: result[key] = raw;
    }
  }
  return result;
}

export function planStepTransfer(current: BackupServerData, incoming: BackupServerData, book: StepBook,
  blocked?: ReadonlySet<string>, device: BackupFile['device'] = {}, omitted: string[] = []) {
  const skipped = new Set([...(blocked ?? []), ...omitted]);
  const entries = Object.entries(device).filter(([key]) => isStepKey(key));
  const next = importSteps(book, entries, skipped);
  const changes = entries.filter(([key]) => next.get(key) !== book.get(key)).length;
  const { resolve, unresolved } = resolver(current, incoming, currentPage(next, catalogKey), skipped.has(catalogKey));
  const server = serverRows(incoming, resolve);
  const mapped = deviceRows(device, resolve);
  const names = new Map([...incoming.habits, ...current.habits].map(h => [h.id, h.name]));
  const affected = [...unresolved].map(id => names.get(id) ?? id);
  const warning = [skipped.size ? stepCopy.partial : '', affected.length && !skipped.has(catalogKey) ? stepCopy.multiple : '',
    ...affected].filter(Boolean).join(' · ');
  return { server, device: mapped, book: changes ? next : book, changes, warning, unresolved };
}
