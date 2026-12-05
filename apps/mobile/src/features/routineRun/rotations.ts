import { uuid } from '@/lib/ids';
import { createLocalStore } from '@/lib/localStore';

import {
  deleteRotationGroup,
  normalizeRotationGroup,
  normalizeRotationGroups,
  type PomodoroRotationGroup,
  rotationCycleMinutes,
  type RotationRepeatMode,
  rotationSummaryLabel,
  upsertRotationGroup,
} from './rotationsModel';

export const POMODORO_ROTATIONS_KEY = 'dayframe-pomodoro-rotations-v1';

/** Saved interleaved Pomodoro rotation groups (2+ habits or custom subjects). Synced with the account. */
export const pomodoroRotations = createLocalStore<PomodoroRotationGroup[]>({
  key: POMODORO_ROTATIONS_KEY,
  initial: [],
  accountScoped: true,
  parse: (raw) => normalizeRotationGroups(JSON.parse(raw)),
});

/** Validates and adds a new rotation group (generating an id if omitted). Returns the saved group or null if invalid. */
export function addRotationGroup(
  input: Omit<PomodoroRotationGroup, 'id'> & { id?: string },
): PomodoroRotationGroup | null {
  const group = normalizeRotationGroup({ ...input, id: input.id ?? uuid() });
  if (!group) return null;
  pomodoroRotations.set((prev) => upsertRotationGroup(prev, group));
  return group;
}

/** Updates an existing rotation group by id. Returns the updated group or null if missing/invalid. */
export function updateRotationGroup(
  id: string,
  patch: Partial<Omit<PomodoroRotationGroup, 'id'>>,
): PomodoroRotationGroup | null {
  const existing = pomodoroRotations.get().find((group) => group.id === id);
  if (!existing) return null;
  const merged = { ...existing, ...patch, id };
  const updated = normalizeRotationGroup(merged);
  if (!updated) return null;
  pomodoroRotations.set((prev) => upsertRotationGroup(prev, updated));
  return updated;
}

/** Removes a saved rotation group by id. */
export function removeRotationGroup(id: string): void {
  pomodoroRotations.set((prev) => deleteRotationGroup(prev, id));
}

export {
  normalizeRotationGroup,
  normalizeRotationGroups,
  rotationCycleMinutes,
  rotationSummaryLabel,
};
export type { PomodoroRotationGroup, RotationRepeatMode };
