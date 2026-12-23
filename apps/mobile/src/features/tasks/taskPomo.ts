import { useCallback, useSyncExternalStore } from 'react';

import { taskPomosKey } from '@/features/sync/records';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { deviceTimeZone, logicalDayStart, logicalToday } from '@/lib/dates';
import { createLocalStore } from '@/lib/localStore';

import { finishedRounds, parseTaskPomos, type Round, type TaskPomo, type TaskPomos } from '../../../../../packages/shared/taskPomodoro.ts';

export type { TaskPomo };

/**
 * Each task's own 뽀모도로, by task id. The server has no such field, so it travels with the account's records as the
 * apps and reminders of tasks do. A 체크만 task keeps its plan unused, so turning it back loses nothing.
 */
export const taskPomos = createLocalStore<TaskPomos>({
  key: taskPomosKey, initial: {}, accountScoped: true, parse: raw => parseTaskPomos(JSON.parse(raw)),
  mergeOnHydrate: (stored, current) => ({ ...stored, ...current }),
});

const whenRead = (edit: (plans: TaskPomos) => TaskPomos) => void taskPomos.getWhenReady().then(() => taskPomos.set(edit), () => {});
const without = (plans: TaskPomos, ids: Iterable<string>) => {
  const gone = [...ids].filter(id => plans[id]);
  return gone.length ? Object.fromEntries(Object.entries(plans).filter(([id]) => !gone.includes(id))) : plans;
};

/** Waits for the saved record, so clearing a plan right after a cold start is not undone by the stored one. */
export const setTaskPomo = (id: string, plan: TaskPomo | undefined) =>
  whenRead(plans => plan ? { ...plans, [id]: { focus: plan.focus, rest: plan.rest, rounds: plan.rounds } } : without(plans, [id]));

export const copyTaskPomos = (pairs: Iterable<readonly [from: string, to: string]>) => whenRead(plans => {
  const copies = [...pairs].flatMap(([from, to]) => plans[from] ? [[to, plans[from]] as const] : []);
  return copies.length ? { ...plans, ...Object.fromEntries(copies) } : plans;
});

/** Only after the server has deleted the tasks: a refused delete keeps the plan. */
export const forgetTaskPomos = (ids: Iterable<string>) => whenRead(plans => without(plans, ids));

/** One task's plan. A row that uses it renders again only when its own plan changes. */
export function useTaskPomo(id: string | undefined): TaskPomo | undefined {
  const read = useCallback(() => (id ? taskPomos.get()[id] : undefined), [id]);
  return useSyncExternalStore(taskPomos.subscribe, read, read);
}

/** Sets of this pass finished today (the owner's day, from `dayStartHour`). */
export function roundsToday(plan: TaskPomo, id: string, sessions: readonly Round[]): number {
  const zone = deviceTimeZone(), hour = getPersonalPrefs().dayStartHour;
  const day = logicalToday(zone, hour);
  return finishedRounds(plan, id, sessions, logicalDayStart(day, zone, hour).epochMilliseconds,
    logicalDayStart(day.add({ days: 1 }), zone, hour).epochMilliseconds);
}
