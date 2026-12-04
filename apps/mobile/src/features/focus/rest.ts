import AsyncStorage from '@react-native-async-storage/async-storage';

import { cancelAlert } from '@/lib/alerts';
import { createLocalStore } from '@/lib/localStore';

export interface FocusRestState {
  endsAt: number;
  nextSessionId?: string;
  seconds: number;
  long: boolean;
  /** Automatically starts the next Pomodoro focus round when this break finishes (default true). */
  autoNextFocus?: boolean;
  /** Focus duration in minutes to preserve when auto-cycling into the next Pomodoro round. */
  nextFocusMinutes?: number;
  taskId?: string;
  habitId?: string;
  sessionStartedAt?: string;
}

const REST_KEY = 'dayframe-focus-rest-v1';
/** Grace window for an expired break to still auto-start the next Pomodoro round after cold start. */
const EXPIRED_GRACE_MS = 30 * 60_000;

function parseRest(raw: string): FocusRestState | null {
  const parsed = JSON.parse(raw) as Partial<FocusRestState> | null;
  if (
    !parsed
    || typeof parsed.endsAt !== 'number'
    || !Number.isFinite(parsed.endsAt)
    || typeof parsed.seconds !== 'number'
    || !Number.isFinite(parsed.seconds)
    || typeof parsed.long !== 'boolean'
  ) {
    return null;
  }
  const autoNextFocus = parsed.autoNextFocus !== false;
  const now = Date.now();
  if (parsed.endsAt <= now && (!autoNextFocus || now - parsed.endsAt > EXPIRED_GRACE_MS)) {
    return null;
  }
  return {
    endsAt: parsed.endsAt,
    ...(typeof parsed.nextSessionId === 'string' ? { nextSessionId: parsed.nextSessionId } : {}),
    seconds: Math.max(1, parsed.seconds),
    long: parsed.long,
    autoNextFocus,
    ...(typeof parsed.nextFocusMinutes === 'number' && Number.isFinite(parsed.nextFocusMinutes) && parsed.nextFocusMinutes >= 1
      ? { nextFocusMinutes: Math.round(parsed.nextFocusMinutes) } : {}),
    ...(typeof parsed.taskId === 'string' && typeof parsed.sessionStartedAt === 'string' && Number.isFinite(Date.parse(parsed.sessionStartedAt))
      ? { taskId: parsed.taskId, sessionStartedAt: parsed.sessionStartedAt } : {}),
    ...(typeof parsed.habitId === 'string' && parsed.habitId ? { habitId: parsed.habitId } : {}),
  };
}

export const restStore = createLocalStore<FocusRestState | null>({
  key: REST_KEY, initial: null, accountScoped: true, parse: parseRest,
});

/** A widget or notification can check off the task while the app process is asleep. */
export async function endLinkedRest(taskId: string, completedAt: number): Promise<void> {
  const raw = await AsyncStorage.getItem(REST_KEY).catch(() => null);
  let rest = restStore.get();
  if (!rest && raw) {
    try { rest = parseRest(raw); } catch { return; }
  }
  if (rest?.taskId !== taskId || !rest.sessionStartedAt || completedAt < Date.parse(rest.sessionStartedAt)) return;
  await Promise.all([restStore.reset(), cancelAlert('rest')]);
}
