import type { FocusSession, Task } from '../../lib/shared.ts';

export type Step = { id: string; due: string };
export type TaskRun = {
  owner: string; date: string; steps: Step[]; index: number;
  /** Only this session belongs to the run. Null means waiting for the owner or finished. */
  session: string | null;
};

export function parseRun(raw: string): TaskRun | null {
  const run = JSON.parse(raw);
  const text = (v: unknown) => typeof v === 'string' && !!v;
  if (!run || !text(run.owner) || !text(run.date) || !Array.isArray(run.steps) || !run.steps.length
    || !run.steps.every((s: Step) => s && text(s.id) && text(s.due))
    || new Set(run.steps.map((s: Step) => s.id)).size !== run.steps.length
    || !Number.isInteger(run.index) || run.index < 0 || run.index > run.steps.length
    || (run.session !== null && (!text(run.session) || run.index === run.steps.length))) return null;
  return run;
}

type Row = Pick<Task, 'id' | 'parent_task_id' | 'completed_at' | 'due_at'>;
export function runSteps(rows: readonly Row[]): Step[] {
  return rows.flatMap(t => t.due_at && !t.completed_at && !t.parent_task_id ? [{ id: t.id, due: t.due_at }] : []);
}

/** By moment: a task added on this phone keeps its own `…Z` text until the server's `…+00:00` row replaces it. */
export const sameDue = (due: string | null, step: string) => !!due && (due === step || Date.parse(due) === Date.parse(step));

/** A future occurrence of a repeating task shares its ID. Never pull it into this run. */
export function nextOpen(run: TaskRun, tasks: ReadonlyMap<string, Row>): TaskRun {
  let index = run.index;
  while (index < run.steps.length) {
    const step = run.steps[index];
    const task = tasks.get(step.id);
    if (task && !task.completed_at && !task.parent_task_id && sameDue(task.due_at, step.due)) break;
    index++;
  }
  return index === run.index ? run : { ...run, index };
}

export function advance(run: TaskRun, tasks: ReadonlyMap<string, Row>) {
  return nextOpen({ ...run, session: null, index: run.index + 1 }, tasks);
}

/** Never infer ownership from a task ID, or launch anything during hydration. */
export function reconcile(run: TaskRun, tasks: ReadonlyMap<string, Row>,
  sessions: readonly Pick<FocusSession, 'id' | 'status' | 'task_id'>[], linked: string | undefined, starting: boolean) {
  const running = sessions.find(s => s.status === 'running');
  if (!run.session) return running ? null : nextOpen(run, tasks);
  if (running?.id === run.session) {
    const id = run.steps[run.index].id;
    return running.task_id === id && linked === id ? run : null;
  }
  // Offline, a start mutation can remain queued long after its local session has ended.
  const owned = sessions.find(s => s.id === run.session);
  if (!owned && starting) return run;
  if (running || owned?.task_id !== run.steps[run.index].id) return null;
  return advance(run, tasks);
}

/** Between steps only the run's own next step may start, and only through the run. */
export function waitingStep(run: TaskRun | null) {
  return run && !run.session && run.index < run.steps.length ? run.steps[run.index].id : undefined;
}

/**
 * Only a planning book that is still loading holds the run. A failed or quarantined one is not pending.
 * `settled` is the morning settlement (a planning day or a terminal morning habit log); `ready` is false
 * while a bound morning habit's history is still unknown.
 */
export function planningBlock(settings: { enabled: boolean } | undefined, settled: unknown, error: boolean, ready = true) {
  if (!settings) return error ? undefined : 'loading';
  if (settings.enabled && !ready) return 'loading';
  return settings.enabled && !settled ? 'planning' : undefined;
}

export type RunPreview = {
  key: string; current?: string; next?: string; count: number; active: boolean; canStart: boolean;
};
