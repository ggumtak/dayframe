// What the left drawer lists, built from data the screens already hold (no request of its own): the smart lists with
// the same counts 오늘 and 목록 show, every list in 목록's order, the tags and the saved filters.

import type { Project, Tag, Task } from '../../lib/shared';
import type { SavedFilter } from '../tasks/savedFiltersLogic.ts';
import { splitToday } from '../tasks/todayList.ts';

/** Where a drawer row goes. `scope` is a 목록 tab scope: `all`, `inbox`, a list id or `view:<saved filter id>`. */
export type DrawerTarget =
  | { kind: 'today' }
  | { kind: 'upcoming' }
  | { kind: 'matrix' }
  | { kind: 'completed' }
  | { kind: 'scope'; scope: string }
  | { kind: 'tag'; name: string };

export interface DrawerItem {
  key: string;
  label: string;
  /** A Feather icon name. */
  icon: string;
  /** Open tasks behind the row; left out where the screen it opens shows no count either. */
  count?: number;
  /** A list's stored colour (features/tasks/listColors.ts draws it). */
  color?: string;
  target: DrawerTarget;
}

export interface DrawerSections {
  smart: DrawerItem[];
  lists: DrawerItem[];
  tags: DrawerItem[];
  filters: DrawerItem[];
}

/** The part of a list's local settings the drawer reads. */
export interface DrawerProjectMeta {
  color?: string;
  icon?: string;
  pinned?: boolean;
}

export const VIEW_PREFIX = 'view:';

/** 목록's order for lists: pinned first, then the server position, then the name. */
export function orderProjects<P extends Pick<Project, 'id' | 'name' | 'position'>>(
  projects: readonly P[], meta: Readonly<Record<string, DrawerProjectMeta | undefined>>,
): P[] {
  return [...projects].sort((a, b) => {
    const aPinned = meta[a.id]?.pinned ? 1 : 0;
    const bPinned = meta[b.id]?.pinned ? 1 : 0;
    if (aPinned !== bPinned) return bPinned - aPinned;
    return a.position - b.position || a.name.localeCompare(b.name, 'ko');
  });
}

/** Open top-level tasks, as 목록 counts them: a subtask whose parent is no longer open counts on its own. */
export function openRoots(tasks: readonly Task[]): Task[] {
  const open = new Set(tasks.map((task) => task.id));
  return tasks.filter((task) => !task.parent_task_id || !open.has(task.parent_task_id));
}

/** Open root tasks per list id (`null` = 미분류), the numbers on 목록's chips. */
export function listCounts(roots: readonly Task[]): Map<string | null, number> {
  const counts = new Map<string | null, number>();
  for (const task of roots) counts.set(task.project_id, (counts.get(task.project_id) ?? 0) + 1);
  return counts;
}

export function drawerSections(input: {
  tasks: readonly Task[];
  projects: readonly Project[];
  projectMeta: Readonly<Record<string, DrawerProjectMeta | undefined>>;
  tags: readonly Tag[];
  savedFilters: readonly SavedFilter[];
  nowMs: number;
  dayStartHour: number;
}): DrawerSections {
  const { tasks, projects, projectMeta, tags, savedFilters, nowMs, dayStartHour } = input;
  const roots = openRoots(tasks);
  const counts = listCounts(roots);
  // 오늘's own split: what is past its day plus what is due today (the number the 오늘 list holds).
  const today = splitToday(tasks, () => 0, nowMs, dayStartHour);

  const smart: DrawerItem[] = [
    { key: 'today', label: '할 일', icon: 'sun', count: today.overdue.length + today.due.length, target: { kind: 'today' } },
    { key: 'upcoming', label: '앞으로 7일', icon: 'calendar', target: { kind: 'upcoming' } },
    { key: 'inbox', label: '미분류', icon: 'inbox', count: counts.get(null) ?? 0, target: { kind: 'scope', scope: 'inbox' } },
    { key: 'all', label: '전체', icon: 'layers', count: roots.length, target: { kind: 'scope', scope: 'all' } },
    { key: 'matrix', label: '우선순위표', icon: 'grid', target: { kind: 'matrix' } },
    { key: 'completed', label: '완료한 일', icon: 'check-circle', target: { kind: 'completed' } },
  ];

  const lists = orderProjects(projects, projectMeta).map((project): DrawerItem => ({
    key: 'list:' + project.id,
    label: project.name,
    icon: projectMeta[project.id]?.icon ?? 'hash',
    color: projectMeta[project.id]?.color,
    count: counts.get(project.id) ?? 0,
    target: { kind: 'scope', scope: project.id },
  }));

  const tagItems = [...tags]
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'))
    .map((tag): DrawerItem => ({ key: 'tag:' + tag.id, label: tag.name, icon: 'tag', target: { kind: 'tag', name: tag.name } }));

  const filters = savedFilters.map((filter): DrawerItem => ({
    key: 'filter:' + filter.id,
    label: filter.name,
    icon: filter.icon.trim() || 'filter',
    target: { kind: 'scope', scope: VIEW_PREFIX + filter.id },
  }));

  return { smart, lists, tags: tagItems, filters };
}

/** Formats a tag name as a search query token, quoting names that contain whitespace or punctuation. */
export function formatTagQuery(name: string): string {
  const trimmed = name.trim().replace(/"/g, '');
  if (!trimmed) return '';
  return /^[\p{L}\p{N}_-]+$/u.test(trimmed) ? '@' + trimmed : `@"${trimmed}"`;
}

export interface ActiveDrawerOptions {
  /** Known project ids (omit while projects are still loading). */
  projectIds?: ReadonlySet<string>;
  /** Known saved filter ids. */
  filterIds?: ReadonlySet<string>;
}

/**
 * Which drawer row stands for the screen in front: the tab (and, on 목록, its scope) or `/completed`. Only one row is
 * marked; when a stored 목록 scope points at a deleted list or saved filter, fall back to 미분류 just like 목록 does.
 */
export function activeDrawerKey(
  route: string | undefined,
  listScope: string | null,
  todayView: string | null,
  known?: ActiveDrawerOptions,
): string | null {
  if (route === 'completed') return 'completed';
  if (route === 'index') return todayView === 'matrix' ? 'matrix' : 'today';
  if (route === 'upcoming') return 'upcoming';
  if (route !== 'inbox') return null;
  const scope = listScope ?? 'inbox';
  if (scope === 'all' || scope === 'inbox') return scope;
  if (scope.startsWith(VIEW_PREFIX)) {
    const id = scope.slice(VIEW_PREFIX.length);
    if (known?.filterIds && !known.filterIds.has(id)) return 'inbox';
    return 'filter:' + id;
  }
  if (known?.projectIds && !known.projectIds.has(scope)) return 'inbox';
  return 'list:' + scope;
}
