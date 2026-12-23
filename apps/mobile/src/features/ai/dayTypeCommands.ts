// 하루 유형 추가, 이름과 아이콘, 순서, 기본 유형 되살리기. The rules are the shared ones (packages/shared/dayTypeEdits.ts);
// merging, deleting and their undo stay with the guarded account transaction in workspaceCommands.ts.
import { dayTypeCopy as copy } from '../dayType/copy.ts';

import { type DayTypeEdit, editDayTypes } from '../../../../../packages/shared/dayTypeEdits.ts';
import { CUSTOM_DAY_KIND_ICONS, dayKindLabel, type DayTypeState } from '../../../../../packages/shared/dayTypes.ts';

export const dayTypeLabels = {
  add_day_type: copy.aiAdd, restore_day_type: copy.aiRestore, update_day_type: copy.aiUpdate, reorder_day_types: copy.aiReorder,
} as const;
export const dayTypeKinds: ReadonlySet<string> = new Set(Object.keys(dayTypeLabels));
export type DayTypeOperation = { kind: keyof typeof dayTypeLabels; edit: DayTypeEdit };

type Get = (key: string, max?: number) => string | undefined;

/** Previewed against the types as they are now; applying runs the same edit again on what is there then, with a real new ID. */
export function parseDayTypeOperation(kind: DayTypeOperation['kind'], id: string, get: Get, only: (...keys: string[]) => boolean,
  calendar: DayTypeState | undefined): DayTypeOperation & { title: string; detail: string } | null {
  if (!calendar) return null;
  const name = get('title'), icon = get('day_icon');
  let edit: DayTypeEdit;
  if (kind === 'add_day_type') {
    if (id || !name || !only('title', 'day_icon')) return null;
    edit = { action: 'add', name, icon, newId: 'c_new' };
  } else if (kind === 'update_day_type') {
    if ((!name && !icon) || !only('title', 'day_icon')) return null;
    edit = { action: 'update', id, name, icon };
  } else if (kind === 'reorder_day_types') {
    const orderedIds = get('ordered_ids')?.split(',').map(token => token.trim());
    if (id || !orderedIds || !only('ordered_ids')) return null;
    edit = { action: 'reorder', orderedIds };
  } else {
    if (!only()) return null;
    edit = { action: 'restore', id };
  }
  const result = editDayTypes(calendar, edit);
  if ('problem' in result || result.state === calendar) return null;
  const label = (kind: string, state: DayTypeState) => dayKindLabel(kind, state.custom, state.hiddenBuiltins);
  const after = result.id ? label(result.id, result.state) : '';
  const before = kind === 'update_day_type' ? label(id, calendar) : after;
  const moved = result.weekdays.length ? copy.weekdaysMove(result.weekdays) : '';
  if (kind === 'reorder_day_types') {
    return { kind, edit, title: copy.aiReorder, detail: result.state.custom.map(item => item.label).join(' → ') };
  }
  return { kind, edit, title: before === after ? after : before + ' → ' + after,
    detail: [result.restored && copy.restored, icon && before === after && kind === 'update_day_type' && copy.iconChange, moved].filter(Boolean).join(' · ')
      || dayTypeLabels[kind] };
}

export const dayTypeInstructions = '- `add_day_type` (`target_id: ""`): `title` (1–16 chars), optional `day_icon` (' + CUSTOM_DAY_KIND_ICONS.join('|')
  + '). `update_day_type`: target_id = an own type ID (builtin false), `title` and/or `day_icon`; every link stays. '
  + '`reorder_day_types` (`target_id: ""`): `ordered_ids` = own type IDs in the wanted order, the rest follow. `restore_day_type`: target_id = a dayTypes.hidden ID. '
  + 'work and rest keep their name and place. Types have no colour. A new type has no ID until it is applied, so assign it in the next request and say so.\n';
