export const meditationKey = 'dayframe-meditation-v1';
export const sounds = ['amb_rain', 'amb_waves', 'amb_drone', 'bgm_dawn'] as const;
export type Sound = typeof sounds[number];
/** How long the background takes to reach silence. The player has the same number in Timeline.kt (Tuning). */
export const fadeMinutes = 2;
export type Binding = { kind: 'none' } | { kind: 'habit' | 'task'; id: string };
export type Meditation = {
  version: 1; durationMinutes: number; intervalBellMinutes: number; endBell: boolean;
  /** The background fades into silence after this many minutes. 0 plays it to the end. */
  fadeAfterMinutes: number;
  soundId: Sound; soundVolume: number; bellVolume: number; completionTarget: Binding; bindingConflict: boolean;
};
export const defaults: Meditation = {
  version: 1, durationMinutes: 10, intervalBellMinutes: 5, endBell: true, fadeAfterMinutes: 4,
  soundId: 'amb_rain', soundVolume: 0.8, bellVolume: 0.9, completionTarget: { kind: 'none' }, bindingConflict: false,
};
const uuid = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const level = (n: number) => Number.isFinite(n) && n >= 0 && n <= 1;
function valid(t: Binding) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) return false;
  return t.kind === 'none' ? Object.keys(t).length === 1 :
    (t.kind === 'habit' || t.kind === 'task') && Object.keys(t).length === 2 && typeof t.id === 'string' && uuid.test(t.id);
}

export function readMeditation(key: string, raw: unknown): Meditation {
  // Settings from before the fade existed get the default, as a new session does.
  const s = (raw && typeof raw === 'object' && !Object.hasOwn(raw, 'fadeAfterMinutes')
    ? { ...raw, fadeAfterMinutes: defaults.fadeAfterMinutes } : raw) as Meditation;
  if (key !== meditationKey || !s || s.version !== 1 || Object.keys(s).some(k => !Object.hasOwn(defaults, k))
    || !Number.isInteger(s.durationMinutes) || s.durationMinutes < 1 || s.durationMinutes > 180
    || !Number.isInteger(s.intervalBellMinutes) || s.intervalBellMinutes < 0 || s.intervalBellMinutes > 60
    || !Number.isInteger(s.fadeAfterMinutes) || s.fadeAfterMinutes < 0 || s.fadeAfterMinutes > 180
    || !sounds.includes(s.soundId) || !level(s.soundVolume) || !level(s.bellVolume) || typeof s.endBell !== 'boolean'
    || !valid(s.completionTarget) || typeof s.bindingConflict !== 'boolean'
    || (s.bindingConflict && s.completionTarget.kind !== 'none')) throw new Error('Invalid meditation settings');
  const t = s.completionTarget;
  return t.kind === 'none' || t.id === t.id.toLowerCase() ? s :
    { ...s, completionTarget: { ...t, id: t.id.toLowerCase() } };
}

// Application UUIDv8 tag "MED". Presentation hint only. Keep the random RFC variant bits.
export function meditationId(randomUuid: string) {
  if (!uuid.test(randomUuid)) throw new Error('Invalid random UUID');
  return '4d4544' + randomUuid.slice(6, 14) + '8' + randomUuid.slice(15);
}
export const isMeditation = (id: string) => /^4d4544[\da-f]{2}-[\da-f]{4}-8[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(id);

export type Evidence =
  | { kind: 'task'; id: string; due_at: string | null; occurrence_at: string | null; updated_at: string;
      recurrence_rule: string | null; recurrence_mode: 'schedule' | 'completion'; recurrence_anchor_at: string | null;
      timezone: string; includeOverdue: boolean }
  | { kind: 'habit'; id: string; observed: { count: number; created_at: string } | null; desired: number };
export type Settlement = { session: string; finished: string; elapsed?: number; zone: string; hour: number; date: string; target: Evidence };
export type Resolution = 'applied' | 'skipped' | 'review';
