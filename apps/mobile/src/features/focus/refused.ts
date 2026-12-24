import { cancelAlert } from '@/lib/alerts';
import { showToast } from '@/lib/toast';

import { markCut } from './meta';
import { completedFocusEnd, MIN_RECORD_SECONDS, STOPWATCH_MAX_SECONDS } from './model';
import { EMPTY_SESSION_MOD, focusSessionModReady, setFocusSessionMod } from './prefs';

/**
 * The end of a session still running here that the server cannot take, since another device's is running. Null when it is
 * too short to keep. The other device's session is the one shown from then on, so this one ends now, with its minutes.
 */
export async function endRefused(session: { id: string; started_at: string; planned_seconds: number }): Promise<string | null> {
  const saved = await focusSessionModReady();
  const mod = saved.id === session.id ? saved : EMPTY_SESSION_MOD;
  const stopwatch = session.planned_seconds === STOPWATCH_MAX_SECONDS;
  const plannedSeconds = session.planned_seconds + (stopwatch ? 0 : mod.extraSeconds);
  const end = completedFocusEnd({ startedAt: session.started_at, plannedSeconds }, mod, Date.now(), stopwatch);
  const seconds = (end - Date.parse(session.started_at)) / 1000;
  return seconds < MIN_RECORD_SECONDS ? null : new Date(end).toISOString();
}

/** It is over here: nothing announces or counts it as if it had run to its end. `another`: the alerts are already that session's. */
export async function closeRefused(
  session: { id: string; started_at: string; planned_seconds: number }, ended_at: string, another = false,
): Promise<void> {
  const seconds = (Date.parse(ended_at) - Date.parse(session.started_at)) / 1000;
  if (seconds < session.planned_seconds && session.planned_seconds !== STOPWATCH_MAX_SECONDS) markCut(session.id);
  if (!another) {
    void cancelAlert('focus');
    void cancelAlert('rest');
  }
  if ((await focusSessionModReady()).id === session.id) setFocusSessionMod(EMPTY_SESSION_MOD);
}

/** Once it is saved. */
export function tellRefused(session: { started_at: string }, ended_at: string): void {
  const seconds = (Date.parse(ended_at) - Date.parse(session.started_at)) / 1000;
  showToast(`다른 기기에서 이미 집중 중이라 타이머를 끝냈어요. ${Math.floor(seconds / 60)}분은 저장했어요.`, { why: 'background' });
}
