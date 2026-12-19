import {
  changePlanning, planningDay, planningSettings, type PlanningBook, type PlanningDay,
} from './state.ts';

export const planningKeys = [
  'planning_enabled', 'planning_open_on_boot', 'planning_quiet_until_done', 'planning_cutoff_minutes',
] as const;
export type PlanningKey = typeof planningKeys[number];
export type PlanningContext = { date: string; enabled: boolean; status: 'pending' | PlanningDay['status']; hour: number };

export function describePlanning(book: PlanningBook, date: string, hour: number) {
  const { enabled, openOnBoot, quietUntilDone, cutoffMinutes } = planningSettings(book);
  const planning: PlanningContext = { date, enabled, status: planningDay(book, date)?.status ?? 'pending', hour };
  return { planning, settings: {
    planning_enabled: enabled, planning_open_on_boot: openOnBoot,
    planning_quiet_until_done: quietUntilDone, planning_cutoff_minutes: cutoffMinutes,
  } };
}

export function validCutoff(minutes: number | null, hour: number): minutes is number {
  return minutes !== null && Number.isInteger(minutes) && minutes > hour * 60 && minutes <= hour * 60 + 720;
}

export function canFinishPlanning(context: PlanningContext | undefined, date: string) {
  return context?.enabled && context.date === date && context.status === 'pending';
}

/** Previewed changes update the account only. Device enrollment always requires an on-phone action. */
export function applyPlanningSetting(book: PlanningBook, key: PlanningKey, value: string, hour: number): PlanningBook {
  if (key === 'planning_cutoff_minutes') {
    const minutes = Number(value);
    if (!validCutoff(minutes, hour)) throw new Error('Invalid planning time');
    return changePlanning(book, { cutoffMinutes: minutes });
  }
  if (value !== 'true' && value !== 'false') throw new Error('Invalid planning toggle');
  const names = { planning_enabled: 'enabled', planning_open_on_boot: 'openOnBoot', planning_quiet_until_done: 'quietUntilDone' };
  return changePlanning(book, { [names[key]]: value === 'true' });
}
