import { Temporal } from '@js-temporal/polyfill';

import { sameInstant } from '../../lib/dayMath.ts';
import type { FocusSession, Task } from '../../lib/shared.ts';
import { nextRoundId } from '../focus/model.ts';
import type { TaskLinks } from '../tasks/taskChain.ts';

export type Step = { id: string; due: string };
export type TaskRun = {
  owner: string; date: string; steps: Step[]; index: number;
  /** Only this session belongs to the run. Null means waiting for the owner or finished. */
  session: string | null;
  /** `session` is the next set of the current task's own 뽀모도로, kept through the break before it. */
  reserved?: true;
  /** That set, while the run waits for the owner instead: another device may still begin it. */
  parked?: string;
  pausedAlerts?: string[];
  observed?: { session: string; keys: string[] };
  appointment?: Step;
};

export const occurrence = ({ id, due }: Step) => id + '|' + Temporal.Instant.from(due).toString();

function parseKeys(raw: unknown) {
  if (!Array.isArray(raw)) return null;
  const result = new Set<string>();
  for (const key of raw) {
    if (typeof key !== 'string' || !/^[^|]+\|[^|]+$/.test(key)) return null;
    const [id, due] = key.split('|');
    try { result.add(occurrence({ id, due })); } catch { return null; }
  }
  return [...result];
}

export function parseRun(raw: string): TaskRun | null {
  const run = JSON.parse(raw);
  const text = (v: unknown) => typeof v === 'string' && !!v;
  if (!run || !text(run.owner) || !text(run.date) || !Array.isArray(run.steps) || !run.steps.length
    || !run.steps.every((s: Step) => s && text(s.id) && text(s.due))
    || new Set(run.steps.map((s: Step) => s.id)).size !== run.steps.length
    || !Number.isInteger(run.index) || run.index < 0 || run.index > run.steps.length
    || (run.session !== null && (!text(run.session) || run.index === run.steps.length))) return null;
  if (run.pausedAlerts !== undefined) {
    run.pausedAlerts = parseKeys(run.pausedAlerts);
    if (!run.pausedAlerts) return null;
  }
  if (run.observed !== undefined) {
    const keys = parseKeys(run.observed?.keys);
    if (!keys || !text(run.observed.session)) return null;
    if (run.observed.session === run.session) run.observed.keys = keys;
    else delete run.observed;
  }
  if (run.reserved !== undefined && (run.reserved !== true || !run.session)) delete run.reserved;
  if (run.parked !== undefined && (run.session || !text(run.parked))) delete run.parked;
  if (run.appointment !== undefined && (!text(run.appointment?.id) || !text(run.appointment?.due)
    || !Number.isFinite(Date.parse(run.appointment.due)))) return null;
  return run;
}

type Row = Pick<Task, 'id' | 'parent_task_id' | 'completed_at' | 'due_at'>;
const none = new Set<string>();
export function runSteps(rows: readonly Row[], checks: ReadonlySet<string> = none): Step[] {
  return rows.flatMap(t => !checks.has(t.id) && t.due_at && !t.completed_at && !t.parent_task_id ? [{ id: t.id, due: t.due_at }] : []);
}

/** A future occurrence of a repeating task shares its ID. Never pull it into this run. */
export function nextOpen(run: TaskRun, tasks: ReadonlyMap<string, Row>, checks: ReadonlySet<string> = none): TaskRun {
  let index = run.index;
  while (index < run.steps.length) {
    const step = run.steps[index];
    const task = tasks.get(step.id);
    if (task && !checks.has(task.id) && !task.completed_at && !task.parent_task_id && sameInstant(task.due_at, step.due)) break;
    index++;
  }
  return index === run.index ? run : { ...run, index };
}

export function advance(run: TaskRun, tasks: ReadonlyMap<string, Row>, checks: ReadonlySet<string> = none) {
  return nextOpen({ ...begin(run, null), index: run.index + 1 }, tasks, checks);
}

/**
 * 건너뛰기 starts the next task at once, so it passes the ones that wait for a task the run left open ("A 완료 후" with A
 * skipped). With only those left the run goes nowhere: it waits at the first one until the owner asks.
 */
export function skip(run: TaskRun, tasks: ReadonlyMap<string, Row>, checks: ReadonlySet<string>, links: TaskLinks) {
  const left = new Set(run.steps.slice(0, run.index + 1).filter(({ id, due }) => {
    const task = tasks.get(id);
    return task && !task.completed_at && sameInstant(task.due_at, due);
  }).map(step => step.id));
  const waits = (id: string) => {
    const seen = new Set<string>();
    for (let link = links[id]; link?.kind === 'task' && !seen.has(link.id); link = links[link.id]) {
      if (left.has(link.id)) return true;
      if (!tasks.has(link.id)) return false;
      seen.add(link.id);
    }
    return false;
  };
  let next = advance(run, tasks, checks);
  while (next.index < next.steps.length && waits(next.steps[next.index].id)) next = advance(next, tasks, checks);
  return next;
}

/** The run with a session of its own, or none, and nothing left over from the one before. */
export function begin(run: TaskRun, session: string | null): TaskRun {
  const { appointment: _appointment, observed: _observed, reserved: _reserved, parked: _parked, ...rest } = run;
  return { ...rest, session };
}

/** The run goes on with the next set of the task it is on. Its session exists once the break is over. */
export function reserve(run: TaskRun, finished: string): TaskRun {
  return { ...begin(run, nextRoundId(finished)), reserved: true };
}

/** Waits at the same task: sets are left, but nothing starts until the owner asks. */
export function park(run: TaskRun): TaskRun {
  return { ...begin(run, null), ...(run.session ? { parked: run.reserved ? run.session : nextRoundId(run.session) } : {}) };
}

/**
 * Another device went on with this task's plan: its break or its set carries an ID that can only come after ours, at
 * most the plan's `rounds` ahead. The task alone proves nothing.
 */
export function follow(run: TaskRun, running: Pick<FocusSession, 'id' | 'task_id'> | undefined,
  rest: { taskId?: string; nextSessionId?: string } | null, rounds: number): TaskRun {
  const seen = running?.id ?? rest?.nextSessionId;
  if (!seen || (running ? running.task_id : rest?.taskId) !== run.steps[run.index]?.id) return run;
  let next = run.session ? nextRoundId(run.session) : run.parked;
  for (let ahead = 1; next && ahead < rounds && next !== seen; ahead++) next = nextRoundId(next);
  return next === seen ? { ...begin(run, next), reserved: true } : run;
}

/** Never infer ownership from a task ID, or launch anything during hydration. */
export function reconcile(run: TaskRun, tasks: ReadonlyMap<string, Row>,
  sessions: readonly Pick<FocusSession, 'id' | 'status' | 'task_id'>[], linked: string | undefined, starting: boolean,
  checks: ReadonlySet<string> = none, ownedBreak = false, setsLeft = false) {
  const running = sessions.find(s => s.status === 'running');
  if (!run.session) return running ? null : nextOpen(run, tasks, checks);
  if (checks.has(run.steps[run.index].id)) return null;
  if (!running && ownedBreak) return run;
  // The set just finished still reads as running until its write reaches the cache.
  if (run.reserved && running && nextRoundId(running.id) === run.session) return run;
  if (running?.id === run.session) {
    const id = run.steps[run.index].id;
    return running.task_id === id && linked === id ? run : null;
  }
  // Offline, a start mutation can remain queued long after its local session has ended.
  const owned = sessions.find(s => s.id === run.session);
  if (!owned && starting) return run;
  // The break ended without starting the next set (skipped, 자동 시작 off, or found long after).
  if (run.reserved && !owned && !running) return nextOpen(park(run), tasks, checks);
  if (running || owned?.task_id !== run.steps[run.index].id) return null;
  // Finished here or elsewhere with sets of its plan left: the run waits at the same task.
  if (setsLeft && owned.status === 'completed') return nextOpen(park(run), tasks, checks);
  return advance(run, tasks, checks);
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
  appointment?: string; errands?: number;
  key: string; current?: string; next?: string; count: number; active: boolean; canStart: boolean;
};
