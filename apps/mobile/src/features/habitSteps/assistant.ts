import { type Step, type StepAction, stepDate, stepId, stepTitle } from '../../../../../packages/shared/habitSteps.ts';
import { stepCopy as copy } from './copy.ts';

export const stepKinds = ['list_habit_steps', 'add_habit_step', 'rename_habit_step', 'move_habit_step',
  'set_habit_step', 'delete_habit_step'] as const;

export type StepContext = (id: string, requested?: string) => {
  date: string; today: string; name: string; parentLabel?: string; archived: boolean; rows: Step[]; uuid: () => string;
} | undefined;
export type Proposal = {
  title: string; detail: string; date: string; habit: string; parentLabel: string; rows: Step[];
  change?: StepAction;
};

export function parseStepOperation(item: Record<string, unknown>, resolve: StepContext): Proposal | undefined {
  const { target_id: habit, kind, params } = item;
  if (!stepId(habit) || !Array.isArray(params) || Object.keys(item).length !== 3) return;
  const fields = new Map<string, string>();
  for (const p of params) {
    if (!p || typeof p.key !== 'string' || typeof p.value !== 'string' || Object.keys(p).length !== 2 || fields.has(p.key)) return;
    fields.set(p.key, p.value);
  }
  const requested = fields.get('date');
  if (requested !== undefined && !stepDate(requested)) return;
  const source = resolve(habit, requested);
  if (!source) return;
  const { date, today, name, rows } = source;
  const title = fields.get('title'), step = fields.get('step_id'), after = fields.get('after_id');
  const index = rows.findIndex(row => row.id === step);
  const parentLabel = source.parentLabel ?? name;
  const label = (text: string) => copy.check(date, parentLabel, text);
  const base = { habit, rows, date, parentLabel };
  if (kind === 'list_habit_steps') {
    const offset = fields.get('offset') ?? '0';
    if ([...fields.keys()].some(key => !['date', 'offset'].includes(key)) || !/^\d{1,6}$/.test(offset)) return;
    const start = Number(offset);
    const lines = rows.slice(start, start + 50).map(row => (row.checked ? '☑ ' : '☐ ') + row.title + ' · ' + row.id);
    if (rows.length > start + 50) lines.push(copy.next + ' · ' + (start + 50));
    return { ...base, title: label(copy.list), detail: lines.join('\n') || copy.empty };
  }
  if (source.archived || date > today || (kind !== 'set_habit_step' && requested !== undefined)) return;
  if (kind === 'add_habit_step' && fields.size === 1 && stepTitle(title)) {
    return { ...base, title: label(title), detail: '', change: { kind: 'add', title, name, step: source.uuid() } };
  }
  if (!step || index < 0) return;
  const target = rows[index];
  const preview = { ...base, title: label((index + 1) + '. ' + (target.checked ? '☑ ' : '☐ ') + target.title) };
  if (kind === 'delete_habit_step' && fields.size === 1) {
    return { ...preview, detail: copy.retained, change: { kind: 'delete', step } };
  }
  if (kind === 'rename_habit_step' && fields.size === 2 && stepTitle(title)) {
    return { ...preview, detail: copy.change(target.title, title), change: { kind: 'rename', step, title } };
  }
  if (kind === 'move_habit_step' && fields.size === 2 && after && after !== step) {
    const at = after === 'first' ? 0 : rows.filter(row => row.id !== step).findIndex(row => row.id === after) + 1;
    if (!at && after !== 'first') return;
    return { ...preview, detail: copy.position(target.title, at + 1), change: { kind: 'move', step, after: at ? after : null } };
  }
  const checked = fields.get('checked');
  if (kind === 'set_habit_step' && fields.size === 2 + Number(!!requested) && (checked === 'true' || checked === 'false')) {
    return { ...preview, detail: checked === 'true' ? '' : copy.uncheck,
      change: { kind: 'set', step, checked: checked === 'true' } };
  }
}

export function stepInverse(change: StepAction, rows: Step[], op: string): StepAction {
  if (change.kind === 'add') return { kind: 'delete', step: change.step };
  if (change.kind === 'delete') return { kind: 'restore', deletion: op };
  if (change.kind === 'link' || change.kind === 'restore') throw new Error(copy.stale);
  const i = rows.findIndex(s => s.id === change.step);
  if (i < 0) throw new Error(copy.stale);
  if (change.kind === 'rename') return { ...change, title: rows[i].title };
  if (change.kind === 'move') return { ...change, after: rows[i - 1]?.id ?? null };
  return { ...change, checked: rows[i].checked };
}

type Parent = { id: string; name: string };
export function parentLabel(habit: Parent, all: readonly Parent[]) {
  return all.some(h => h.name === habit.name && h.id !== habit.id) ? habit.name + ' · ' + habit.id : habit.name;
}

export function habitDetailsForPrompt<T extends Parent & { archived_at: string | null }>(
  all: readonly T[], selected: readonly string[] = [], request = '',
) {
  const ids = new Set(selected);
  const ordered = [...all.filter(h => ids.has(h.id)), ...all.filter(h => !ids.has(h.id) && request.includes(h.name)),
    ...all.filter(h => !ids.has(h.id) && !request.includes(h.name))];
  const old = ordered.filter(h => h.archived_at);
  const inFull = new Set([...ordered.filter(h => !h.archived_at).slice(0, 80), ...old.slice(0, 15)]);
  // The rest of the archived ones go by name only: a request about all of them has to reach every one.
  const more = old.slice(15);
  return { habits: ordered.filter(h => inFull.has(h)), moreArchived: more.slice(0, 300), unlisted: Math.max(0, more.length - 300) };
}

// A stale inverse must not strand a deferred task deletion or claim a successful batch undo.
export async function undoBatch(actions: (() => unknown)[]) {
  let complete = true;
  for (const undo of actions.slice().reverse()) {
    try { if (await undo() === false) complete = false; } catch { complete = false; }
  }
  return complete;
}
