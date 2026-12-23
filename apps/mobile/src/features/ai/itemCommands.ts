import type { Priority, Project, Section, Task } from '../../../../../packages/shared/types.ts';
import type { ChecklistTemplate, NewTemplate } from '../../../../../packages/shared/templates.ts';
import { placeFirst } from '../../../../../packages/shared/taskOrdering.ts';
import { itemCopy, itemLabels } from './itemCopy.ts';

// Copying a task, the order of tasks, lists and sections, and checklist templates. Pure: the screen passes what it holds.

/** `group`: what an item is ordered within. Only items of one group can change places. */
export interface OrderRow { id: string; name: string; position: number; group: string }
export type OrderKind = 'reorder_tasks' | 'reorder_lists' | 'reorder_sections';
export type ItemOrder = Record<OrderKind, readonly OrderRow[]>;
export type ItemOperation =
  | { kind: 'duplicate_task'; target: { id: string; name: string } }
  | { kind: OrderKind; ids: string[] }
  | { kind: 'add_template'; input: NewTemplate }
  | { kind: 'delete_template'; template: ChecklistTemplate };

export const isItemKind = (kind: string): kind is ItemOperation['kind'] => Object.hasOwn(itemLabels, kind);

/** As the lists show them: tasks within a parent, or within a list and section; pinned lists apart from the others. */
export function itemOrder(
  tasks: readonly Pick<Task, 'id' | 'title' | 'position' | 'parent_task_id' | 'project_id' | 'section_id'>[],
  lists: readonly Pick<Project, 'id' | 'name' | 'position'>[],
  sections: readonly Pick<Section, 'id' | 'name' | 'position' | 'project_id'>[],
  pinned: (id: string) => boolean,
): ItemOrder {
  return {
    reorder_tasks: tasks.map(({ id, title, position, parent_task_id, project_id, section_id }) => ({
      id, name: title, position, group: parent_task_id ?? (project_id ?? '') + '|' + (section_id ?? ''),
    })),
    reorder_lists: lists.map(({ id, name, position }) => ({ id, name, position, group: String(pinned(id)) })),
    reorder_sections: sections.map(({ id, name, position, project_id }) => ({ id, name, position, group: project_id })),
  };
}

const groupOf = (rows: readonly OrderRow[], id: string) => {
  const group = rows.find(row => row.id === id)?.group;
  return group === undefined ? [] : rows.filter(row => row.group === group);
};

/** What to save now, and what to put back. Null when an item left the group or the order already holds. */
export function orderChange(order: ItemOrder, kind: OrderKind, ids: readonly string[]) {
  const group = groupOf(order[kind], ids[0]);
  const next = placeFirst(group, ids);
  return next && { next, before: next.map(({ id }) => ({ id, position: group.find(row => row.id === id)!.position })) };
}

export function parseItemOperation(
  kind: ItemOperation['kind'], id: string, fields: ReadonlyMap<string, unknown>,
  w: { tasks: readonly { id: string; name: string }[]; subtasks?: (id: string) => number; order?: ItemOrder; templates?: readonly ChecklistTemplate[] },
): (ItemOperation & { title: string; detail: string }) | null {
  const only = (...allowed: string[]) => [...fields.keys()].every(key => allowed.includes(key));
  if (kind === 'duplicate_task') {
    const target = w.tasks.find(task => task.id === id);
    return target && only() ? { kind, target: { id, name: target.name }, title: target.name, detail: itemCopy.duplicate(w.subtasks?.(id) ?? 0) } : null;
  }
  if (kind === 'delete_template') {
    const template = w.templates?.find(item => item.id === id);
    return template && only() ? { kind, template, title: template.title, detail: itemCopy.deleteTemplate } : null;
  }
  if (id) return null;
  if (kind === 'add_template') {
    if (!only('title', 'subtask', 'notes', 'priority', 'duration_minutes', 'add_tag')) return null;
    const text = (value: unknown, max: number) =>
      typeof value === 'string' && value.trim() && value.trim().length <= max ? value.trim() : null;
    const texts = (key: string, count: number, max: number) => {
      const list = fields.get(key) ?? [];
      const kept = Array.isArray(list) && list.length <= count ? list.map(value => text(value, max)) : [null];
      return kept.every(value => value !== null) ? kept : null;
    };
    const whole = (key: string, max: number) => {
      const value = String(fields.get(key) ?? '').trim();
      return !fields.has(key) ? undefined : /^\d+$/.test(value) && +value >= 1 && +value <= max ? +value : null;
    };
    const title = text(fields.get('title'), 500);
    const items = texts('subtask', 100, 500);
    const tags = texts('add_tag', 20, 120);
    const notes = fields.has('notes') ? text(fields.get('notes'), 10_000) : undefined;
    const priority = whole('priority', 4);
    const minutes = whole('duration_minutes', 1440);
    if (!title || !items?.length || !tags || notes === null || priority === null || minutes === null) return null;
    if (w.templates?.some(item => item.title.trim().toLowerCase() === title.toLowerCase())) return null;
    return { kind, title, detail: itemCopy.items(items.length) + ' · ' + items.join(' · '), input: {
      title, icon: 'check-square', items, notes, priority: priority as Priority | undefined, defaultDurationMinutes: minutes,
      tags: tags.length ? tags : undefined,
    } };
  }
  const raw = fields.get('ordered_ids');
  if (!only('ordered_ids') || typeof raw !== 'string' || !w.order) return null;
  const ids = raw.split(',').map(token => token.trim());
  if (!orderChange(w.order, kind, ids)) return null;
  const group = groupOf(w.order[kind], ids[0]);
  const names = ids.map(token => group.find(row => row.id === token)!.name);
  const rest = group.length - ids.length;
  return { kind, ids, title: names[0], detail: [...names, ...(rest ? [itemCopy.rest(rest)] : [])].join(' → ') };
}
