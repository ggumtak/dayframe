import AsyncStorage from '@react-native-async-storage/async-storage';
import { Appearance } from 'react-native';

import { guardDeadline } from '@/features/focusGuard/deadline';
import { quietDeadline } from '@/features/focusGuard/quietDeadline';
import { accentPalette, parseAccent, parseThemeMode } from '@/features/settings/palettes';
import { parsePersonalPrefs } from '@/features/settings/prefs';
import { appIsOpen } from '@/features/widget/events';
import { cancelAlert, scheduleAlert, setQuietAlerts, waitingAlerts } from '@/lib/alerts';

import guard from '../../../modules/focus-app-guard';
import live from '../../../modules/focus-live-notification';
import { breakBannerSchedule } from './breakPopupModel';
import { chimeTimes } from './chimes';
import { buildFocusLivePayload } from './liveNotificationModel';
import { type FocusTarget, metaStore } from './meta';
import type { FocusSessionMod } from './prefs';

/** Alerts are set to the millisecond the session ends; anything further off belongs to something else. */
const SAME_MS = 2_000;
const near = (a: number, b: number) => Math.abs(a - b) <= SAME_MS;

export interface ExtendedFocus {
  id: string; startedAt: string;
  /** With every +5분, this one included. */
  plannedSeconds: number;
  mod: FocusSessionMod; addedMs: number;
  /** What the session was started for; switching to something else is in the app's own notes on the session. */
  linked: FocusTarget;
  nameOf: (target: FocusTarget) => string | undefined;
  /** False once a tap or an alert is ending the session: nothing may be handed to Android after that. */
  going: () => boolean;
}

let moving: Promise<void> = Promise.resolve();

/**
 * After a widget's +5분: the alerts, and what the timer handed to Android, move with the session's end. While the app is
 * open its runtime does the second part (focus/runtime.tsx), by the same rules. Every instant is a fixed one no later
 * than the new end and its break, so nothing outlasts the session although no JavaScript runs at that time.
 */
export function moveFocusEnd(session: ExtendedFocus): Promise<void> {
  // In turn: a second quick tap starts from what the first one set.
  const run = moving.then(() => move(session));
  moving = run.catch(() => {});
  return run;
}

async function move({ id, startedAt, plannedSeconds, mod, addedMs, linked, nameOf, going }: ExtendedFocus): Promise<void> {
  const end = Date.parse(startedAt) + mod.pausedMs + plannedSeconds * 1000, oldEnd = end - addedMs;
  const [alerts, meta, stored] = await Promise.all([
    waitingAlerts().catch(() => null), metaStore.getWhenReady().catch(() => null),
    AsyncStorage.multiGet(['dayframe-personal-prefs-v1', 'dayframe-accent', 'dayframe-theme']).then(Object.fromEntries, () => null),
  ]);
  if (!going()) return;
  const personal = stored && parsePersonalPrefs(stored['dayframe-personal-prefs-v1']);
  if (personal) setQuietAlerts(personal.focusSound !== 'alert');
  // The app sets the end of the break together with the round's, knowing whether one is due. It moves along.
  const waiting = alerts?.rest;
  const rest = waiting && waiting.at - oldEnd > SAME_MS ? waiting : null;

  const active = meta?.active;
  // An alert for another moment means that the widget has not seen the session's newest length.
  const known = alerts && (!alerts.focus || near(alerts.focus.at, oldEnd));
  if (!appIsOpen() && known && personal && active?.id === id && end > Date.now()) {
    const long = !!rest?.title.startsWith('긴 ');
    const minutes = long ? active.prefs.longBreakMinutes : active.prefs.shortBreakMinutes;
    const earned = rest && near(rest.at - oldEnd, minutes * 60_000) ? { minutes, seconds: minutes * 60, long } : null;
    const running = { id, started_at: startedAt, planned_seconds: plannedSeconds - mod.extraSeconds };
    const accent = accentPalette(parseAccent(stored['dayframe-accent']));
    const mode = parseThemeMode(stored['dayframe-theme']);
    const dark = mode === 'system' ? Appearance.getColorScheme() === 'dark' : mode === 'dark';
    const payload = buildFocusLivePayload({
      running, activeMod: mod, isRunningStopwatch: false, activeMode: active.mode, rest: null, nowMs: Date.now(),
      targetName: nameOf(active.targetOverride ? active.targetOverride.target : linked), accentColor: (dark ? accent.dark : accent.light).accent,
    });
    for (const set of [
      () => guard?.setFocusUntil(guardDeadline(running, active.mode, mod, earned, null)),
      () => guard?.setFocusQuietUntil?.(quietDeadline(personal.focusQuiet !== 'off', personal.focusQuietBreaks, running, mod, false, earned, null)),
      () => live?.setChimes?.(personal.focusSound === 'earphones'
        ? JSON.stringify(chimeTimes(running, active.mode, mod, earned, null, 0)) : '[]'),
      () => live?.setBreakBanners?.(JSON.stringify(breakBannerSchedule(running, active.mode, mod, earned, null, 0,
        { autoNextFocus: active.prefs.autoNextFocus }))),
      () => { if (payload) live?.show(payload); },
    ]) {
      try { set(); } catch { /* One that fails must not keep the others. */ }
    }
  }

  const minutes = Math.round(plannedSeconds / 60);
  const set = mod.pausedAt === null && end > Date.now();
  await Promise.all([
    set ? scheduleAlert('focus', end, `집중 ${minutes}분 완료`, `${minutes >= 50 ? 10 : 5}분 쉬어 가세요.`) : undefined,
    set && rest ? scheduleAlert('rest', rest.at + addedMs, rest.title, rest.body) : cancelAlert('rest'),
  ]);
}
