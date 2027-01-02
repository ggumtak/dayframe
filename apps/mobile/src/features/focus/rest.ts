import AsyncStorage from '@react-native-async-storage/async-storage';

import { cancelAlert } from '@/lib/alerts';
import { createLocalStore } from '@/lib/localStore';

import live from '../../../modules/focus-live-notification';
import { type FocusRestState, parseFocusRestState } from './model';
import { releaseFocus } from './release';

export type { FocusRestState };

/** When Android went on to this round or break by itself, while the app slept, or 0. */
export function followed(session: string | undefined): number {
  try { return session ? live?.followed?.(session) || 0 : 0; } catch { return 0; }
}

const REST_KEY = 'dayframe-focus-rest-v1';

export const restStore = createLocalStore<FocusRestState | null>({
  key: REST_KEY, initial: null, accountScoped: true, parse: (raw) => parseFocusRestState(raw, Date.now(), followed),
});

/** A widget or notification can check off the task while the app process is asleep. */
export async function endLinkedRest(taskId: string, completedAt: number): Promise<void> {
  const raw = await AsyncStorage.getItem(REST_KEY).catch(() => null);
  let rest = restStore.get();
  if (!rest && raw) {
    try { rest = parseFocusRestState(raw, Date.now(), followed); } catch { return; }
  }
  if (rest?.taskId !== taskId) return;
  if (rest.sessionStartedAt && completedAt < Date.parse(rest.sessionStartedAt)) return;
  await Promise.all([restStore.reset(), cancelAlert('rest')]);
  releaseFocus();
}
