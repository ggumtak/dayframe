// Groups completed subtasks under their completed parent so finishing a checklist task stays one clean row.
import type { TaskCompletion } from '@/lib/shared';

export interface DoneTodayLike {
  completion: TaskCompletion;
  undoable: boolean;
}

export interface GroupedDoneItem<T extends DoneTodayLike = DoneTodayLike> {
  item: T;
  subtasks: T[];
}

/**
 * Collapses completed subtasks whose parent (or ancestor) is also in `items` beneath that ancestor,
 * preserving top-level chronological order. Prevents completing a parent checklist from exploding into N flat rows.
 */
export function groupDoneToday<T extends DoneTodayLike>(items: readonly T[]): GroupedDoneItem<T>[] {
  const byId = new Map<string, T>();
  for (const entry of items) {
    const id = entry.completion.task.id;
    if (!byId.has(id)) byId.set(id, entry);
  }

  const rootAncestorId = (entry: T): string | null => {
    let parentId = entry.completion.task.parent_task_id;
    let topFound: string | null = null;
    const guard = new Set<string>([entry.completion.task.id]);
    while (parentId && !guard.has(parentId)) {
      guard.add(parentId);
      const parent = byId.get(parentId);
      if (!parent) break;
      topFound = parent.completion.task.id;
      parentId = parent.completion.task.parent_task_id;
    }
    return topFound;
  };

  const childrenByRoot = new Map<string, T[]>();
  const roots: T[] = [];

  for (const entry of items) {
    const ancestor = rootAncestorId(entry);
    if (ancestor) {
      const bucket = childrenByRoot.get(ancestor) ?? [];
      bucket.push(entry);
      childrenByRoot.set(ancestor, bucket);
    } else {
      roots.push(entry);
    }
  }

  return roots.map((item) => {
    const subtasks = childrenByRoot.get(item.completion.task.id) ?? [];
    // Order subtasks by original position so checklists read in their natural sequence.
    subtasks.sort((a, b) => a.completion.task.position - b.completion.task.position);
    return { item, subtasks };
  });
}

/**
 * Returns the subset of grouped subtasks that were completed together with their parent (within 10s),
 * so unchecking the parent restores them cleanly without undoing subtasks finished much earlier.
 */
export function subtasksCompletedWithParent<T extends DoneTodayLike>(group: GroupedDoneItem<T>): T[] {
  const parentMs = Date.parse(group.item.completion.completed_at);
  if (!Number.isFinite(parentMs)) return group.subtasks;
  return group.subtasks.filter((sub) => {
    const subMs = Date.parse(sub.completion.completed_at);
    return !Number.isFinite(subMs) || Math.abs(parentMs - subMs) <= 10_000;
  });
}
