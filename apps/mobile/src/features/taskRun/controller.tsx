import { blockMeditation, useOccupied } from '@/features/meditation/transport';
import { useMinute } from '@/lib/clock';
import { liveKinds, refreshKinds, useTaskKinds } from '@/features/tasks/useTaskKinds';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { dueMinutes, formatTime, sameInstant, logicalToday, deviceTimeZone } from '@/lib/dates';
import { splitToday } from '@/features/tasks/todayList';
import { byPosition, isTaskHidden } from '@/data/tasks';
import { appointments, nextAppointment } from './appointments';
import { useIsMutating } from '@tanstack/react-query';
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react';

import { claimedAccountId, queryClient } from '@/data/client';
import { keys, writes } from '@/data/keys';
import { resolveTaskFocusLaunch } from '@/features/focus/focusLaunch';
import type { FocusStatusValue } from '@/features/focus/runtime';
import { resolveMorningSettlement } from '@/features/planning/settlement';
import { usePlanning } from '@/features/planning/usePlanning';
import { usePlanningRoles } from '@/features/planning/usePlanningRoles';
import { isRoutineRunActive, useRoutineRun } from '@/features/routineRun/run';
import { uuid } from '@/lib/ids';
import type { FocusSession, Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';

import { runCopy as copy, type runLabels } from './copy';
import { advance, planningBlock, reconcile, type RunPreview, runSteps, type TaskRun, waitingStep } from './model';
import { habitModalOpen, lendRunTap, taskRun } from './store';

type Action = keyof typeof runLabels;
type Controls = {
  setRows: (rows: readonly Task[]) => void;
  preview: RunPreview;
  execute: (action: Action, key: string) => boolean;
  run: TaskRun | null;
  pending: boolean;
  blocked?: 'loading' | 'planning' | 'routine' | 'busy';
};

const Context = createContext<Controls | null>(null);
export function useTaskRun() {
  const value = useContext(Context);
  if (!value) throw Error('TaskRunProvider missing');
  return value;
}

const empty: readonly Task[] = [];

/** Mounted alongside Focus, including when Today is offscreen. Uses the shared minute, never focus seconds. */
export function TaskRunProvider({ children, focus, sessions, tasks }: {
  children: ReactNode; focus: FocusStatusValue; sessions?: FocusSession[]; tasks?: ReadonlyMap<string, Task>;
}) {
  const [rows, setRows] = useState<readonly Task[]>(empty);
  const saved = taskRun.useValue();
  const hydrated = taskRun.useHydrated();
  const { owner, date, day, settings, error } = usePlanning();
  const { morning } = usePlanningRoles();
  const morningSettled = resolveMorningSettlement(day, morning);
  const routine = useRoutineRun();
  const starting = useIsMutating({ mutationKey: writes.startFocus, predicate: m =>
    (m.state.variables as { id: string } | undefined)?.id === saved?.session }) > 0;
  const linked = focus.activeTarget?.kind === 'task' ? focus.activeTarget.id : undefined;
  const { checks, focusable } = useTaskKinds();
  const { dayStartHour, timeFormat } = usePersonalPrefs();
  const ownedBreak = !!saved?.session && saved.session === focus.rest?.nextSessionId
    && focus.rest.taskId === saved.steps[saved.index].id;
  const ready = hydrated && !!owner && !!tasks && !!sessions;
  const stale = saved && (saved.owner !== owner || saved.date !== date || routine.active);
  const run = ready && saved ? (stale ? null : reconcile(saved, tasks, sessions, linked, starting, checks, ownedBreak)) : saved;
  useEffect(() => {
    if (ready && run !== saved && taskRun.get() === saved) taskRun.set(run);
  }, [ready, saved, run]);

  const pending = !ready || run !== saved || (!!run?.session && focus.running?.id !== run.session);
  const active = !!run && run.index < run.steps.length;
  const steps = useMemo(() => runSteps(rows.filter(t => focusable.has(t.id))), [rows, focusable]);
  const queue = useMemo(() => active ? run : { owner, date, index: 0, steps, session: null },
    [active, run, owner, date, steps]);
  const now = useMinute() * 60_000;
  const summary = useMemo(() => {
    if (!tasks || !checks.size) return;
    const { due, overdue } = splitToday([...tasks.values()].filter(t => !t.completed_at), byPosition, now, dayStartHour);
    const items = [...overdue, ...due].filter(t => checks.has(t.id));
    const next = nextAppointment(appointments(items, checks, now, Infinity), queue, now);
    const task = next && tasks.get(next.id);
    return { appointment: task && formatTime(dueMinutes(task)!, timeFormat) + ' ' + task.title,
      errands: items.filter(t => t.all_day).length, occurrences: items.map(t => [t.id, t.due_at, t.all_day]) };
  }, [tasks, checks, dayStartHour, timeFormat, queue, now]);
  const current = tasks?.get(queue.steps[queue.index]?.id);
  const following = tasks && active && run.session ? advance(run, tasks, checks) : queue;
  const next = tasks?.get(following.steps[following.index]?.id);
  const meditating = useOccupied();
  const blocked = meditating ? 'busy' : pending || (next && !focusable.has(next.id)) ? 'loading' : planningBlock(settings, morningSettled.settled, error, morningSettled.ready)
    ?? (routine.active ? 'routine' : focus.onBreak || (focus.running && !queue.session) ? 'busy' : undefined);
  // Bind AI approval to this exact list, cursor, focus session and task settings.
  const preview: RunPreview = {
    key: JSON.stringify([queue, summary, current?.updated_at, next?.updated_at, next?.duration_minutes]),
    appointment: summary?.appointment, errands: summary?.errands,
    active, canStart: !blocked && !!current, count: queue.steps.length,
    current: current?.title, next: next?.title,
  };

  function execute(action: Action, key: string) {
    if (pending) {
      showToast(copy.loading, { why: 'blocked' });
      return false;
    }
    if (claimedAccountId() !== owner || key !== preview.key || saved !== taskRun.get() || !sessions
      || queryClient.getQueryData(keys.focus) !== sessions) return false;
    const stop = action === 'stop_run_focus';
    if (action === 'start_run_focus' ? active : !active) return false;
    if (!stop && blockMeditation()) return false;
    if (!stop && (blocked || isRoutineRunActive() || habitModalOpen())) {
      if (blocked === 'loading') refreshKinds();
      else showToast(copy[blocked ?? 'routine'], { why: 'blocked' });
      return false;
    }
    if (!stop) {
      const live = liveKinds();
      const liveTasks = queryClient.getQueryData<Task[]>(keys.tasks);
      // A moved appointment or reordered step invalidates an approval before React repaints.
      const visible = liveTasks?.filter(t => !isTaskHidden(t.id));
      if (!tasks || visible?.length !== tasks.size || visible.some(t => tasks.get(t.id) !== t)) return false;
      if ((next && !live.focusable.has(next.id)) || live.checks.size !== checks.size || [...checks].some(id => !live.checks.has(id))
        || logicalToday(deviceTimeZone(), dayStartHour).toString() !== date) return false;
    }
    if (!stop && next) {
      // Approval can land between an optimistic task update and React's next commit.
      const live = queryClient.getQueryData<Task[]>(keys.tasks)?.find(t => t.id === next.id);
      if (!live || live.completed_at || live.parent_task_id || !sameInstant(live.due_at, following.steps[following.index].due)
        || live.title !== next.title || live.duration_minutes !== next.duration_minutes) return false;
    }
    if (queue.session) {
      if (focus.running?.id !== queue.session || linked !== queue.steps[queue.index].id) return false;
      focus.stop('completed', { skipRest: true });
    }
    if (stop) {
      taskRun.set(null);
      return true;
    }
    // On the last skip let the finish mutation settle before showing the summary.
    if (!next) return !!queue.session;
    const session = uuid();
    // A single finite round prevents Pomodoro auto-restart on the same task.
    const started = focus.start({
      sessionId: session, target: { kind: 'task', id: next.id }, ...resolveTaskFocusLaunch(next), targetRounds: 1,
    });
    if (!started) return false;
    taskRun.set({ ...following, appointment: undefined, session });
    return true;
  }

  // A row or suggestion would otherwise start a lone session and end the waiting run without a word.
  function claim(taskId: string, advanceRun: boolean) {
    const step = ready && !stale ? waitingStep(run) : undefined;
    if (!step || (step === taskId && !advanceRun)) return false;
    if (step === taskId) execute('advance_run_focus', preview.key);
    else showToast(copy.inRun, { why: 'blocked' });
    return true;
  }
  useEffect(() => lendRunTap(claim));

  return <Context.Provider value={{ setRows, preview, execute, run, pending, blocked }}>{children}</Context.Provider>;
}
