import { onlineManager } from '@tanstack/react-query';
import { AppState } from 'react-native';
import { claimedAccountId, queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { habitHistory, loadHabitHistory, retryHabitHistory } from '@/data/habits';
import { hasUnpublishedStart } from '@/data/focus';
import { dayTypes, getDayKind } from '@/features/dayType/store';
import { allDayKinds } from '@/features/dayType/model';
import { getHabitMetaMap } from '@/features/habits/habitMeta';
import { habitDayStatus } from '@/features/habits/schedule';
import { restStore } from '@/features/focus/rest';
import { startableSessions } from '@/features/focus/model';
import { isRoutineRunActive, refreshRun } from '@/features/routineRun/run';
import { habitModalOpen, taskRun } from '@/features/taskRun/store';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { accessMeditation, meditationSnapshot } from '@/features/sync/storage';
import type { Habit, Task, FocusSession } from '@/lib/shared';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import { dueDate, logicalDateForInstant } from '@/lib/dayMath';
import { uuid } from '@/lib/ids';
import FocusLive from '../../../modules/focus-live-notification';
import { copy } from './copy';
import type { Frozen } from './settlement';
import { isMeditation, meditationId, meditationKey, settings, type Meditation, type Evidence } from './state';
import { invoke, reserve, snapshot } from './transport';

let hydrated = false;
export function ready(value: boolean) { hydrated = value; }
type Target = { name?: string; detail?: string; proof?: Evidence; overdue?: boolean; repeat?: boolean };
function boundHabit(id: string) {
  const canonical = id.toLowerCase();
  return queryClient.getQueryData<Habit[]>(keys.habits)?.find(h => h.id === canonical && !h.archived_at);
}
export function resolveTarget(s: Meditation, taskDate?: string) {
  const t = s.completionTarget;
  const habit = t.kind === 'habit' ? boundHabit(t.id) : undefined;
  const zone = habit?.timezone ?? deviceTimeZone();
  const hour = getPersonalPrefs().dayStartHour;
  const date = !habit && taskDate ? taskDate : logicalToday(zone, hour).toString();
  return { zone, hour, date, target: evidence(s, date, habit) };
}
function evidence(s: Meditation, date: string, habit?: Habit): Target {
  const t = s.completionTarget;
  const unavailable = { detail: copy.again };
  if (t.kind === 'none') return s.bindingConflict ? unavailable : {};
  if (t.kind === 'task') {
    const canonical = t.id.toLowerCase();
    const task = queryClient.getQueryData<Task[]>(keys.tasks)?.find(x => x.id === canonical);
    if (!task) return unavailable;
    const due = dueDate(task)?.toString();
    const name = task.title;
    const { id, due_at, occurrence_at, updated_at, recurrence_rule, recurrence_mode, recurrence_anchor_at, timezone } = task;
    if (task.completed_at) return { name, detail: copy.done };
    if (due ? due > date : recurrence_rule || due_at) return { name, detail: copy.later };
    const repeat = !!recurrence_rule && !!queryClient.getQueryData<FocusSession[]>(keys.focus)?.some(row =>
      row.task_id === id && row.status === 'completed' && isMeditation(row.id) &&
      logicalDateForInstant(row.started_at, deviceTimeZone(), getPersonalPrefs().dayStartHour)?.toString() === date);
    return { name, detail: due, repeat, overdue: !!due && due < date, proof: { kind: 'task', id, due_at, occurrence_at, updated_at,
      recurrence_rule, recurrence_mode, recurrence_anchor_at, timezone, includeOverdue: !!due && due < date } };
  }
  if (!habit) return unavailable;
  const name = habit.name;
  const history = habitHistory(habit.id, date, true);
  if (!history) return { name, detail: onlineManager.isOnline() ? copy.hold : copy.habitOffline };
  const log = history.find(l => l.log_date === date);
  const calendar = dayTypes.get();
  const status = habitDayStatus(habit, getHabitMetaMap()[habit.id], log, date, getDayKind(date),
    allDayKinds(calendar.custom, calendar.hiddenBuiltins).map(k => k.id));
  if (status !== 'open') return { name, detail: status === 'done' ? copy.done : copy.later };
  return { name, detail: date, proof: { kind: 'habit', id: habit.id, desired: (log?.count ?? 0) + 1,
    observed: log ? { created_at: log.created_at, count: log.count } : null } };
}

export function context(owner: string, minutes?: number) {
  const book = meditationSnapshot(owner);
  if (!book || owner !== claimedAccountId()) throw Error('No account');
  const s = { ...settings(book), ...(minutes && { durationMinutes: minutes }) };
  const { zone, hour, date, target } = resolveTarget(s);
  const spec: Frozen = { settings: s, zone, hour, date, target: target.proof ?? null, name: target.name,
    revision: book.get(meditationKey)?.revision ?? 0 };
  return { spec, target, fingerprint: JSON.stringify([owner, spec, settings(book), snapshot()?.local, target.repeat]) };
}

function assertIdle(owner: string) {
  refreshRun();
  const run = taskRun.get();
  const sessions = startableSessions(queryClient.getQueryState<FocusSession[]>(keys.focus), !hydrated);
  if (!hydrated || claimedAccountId() !== owner || AppState.currentState !== 'active' || !sessions
    || sessions.some(s => s.status === 'running') || hasUnpublishedStart(sessions) || restStore.get()
    || habitModalOpen() || isRoutineRunActive() || (run && run.index < run.steps.length)) throw Error('Busy');
}

export async function prepare(owner: string, minutes?: number) {
  await accessMeditation(owner);
  const { spec } = context(owner, minutes);
  const t = spec.settings.completionTarget;
  if (t.kind === 'habit') {
    await loadHabitHistory(t.id, spec.date);
    if (owner !== claimedAccountId()) throw Error('Owner changed');
    if (onlineManager.isOnline() && !habitHistory(t.id, spec.date, true)) await retryHabitHistory(t.id);
  }
  return context(owner, minutes);
}
export function startMeditation(owner: string, expected: string, include: boolean, minutes?: number) {
  return reserve(owner, async token => {
    assertIdle(owner);
    const { spec, fingerprint } = context(owner, minutes);
    if (expected !== fingerprint || !spec.settings.soundVolume || (include && !spec.target)) throw Error('Stale');
    if (!include) { spec.target = null; delete spec.name; }
    FocusLive?.dismiss();
    const source = snapshot()?.local || spec.settings.soundId;
    return invoke(owner, 'start', { token, id: meditationId(uuid()), command: uuid(), spec, source });
  });
}
