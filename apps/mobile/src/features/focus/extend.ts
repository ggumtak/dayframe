import AsyncStorage from '@react-native-async-storage/async-storage';
import { Appearance } from 'react-native';

import { guardDeadline } from '@/features/focusGuard/deadline';
import { quietDeadline } from '@/features/focusGuard/quietDeadline';
import { accentPalette, parseAccent, parseThemeMode } from '@/features/settings/palettes';
import { guardSettings } from '@/features/focusGuard/settings';
import { parsePersonalPrefs, type PersonalPrefs } from '@/features/settings/prefs';
import { appIsOpen } from '@/features/widget/events';
import { cancelAlert, scheduleAlert, setQuietAlerts, waitingAlerts } from '@/lib/alerts';

import guard from '../../../modules/focus-app-guard';
import live from '../../../modules/focus-live-notification';
import { breakBannerSchedule } from './breakPopupModel';
import { breakAfter, stepsAfter } from './chain';
import { chimeTimes } from './chimes';
import { buildFocusLivePayload } from './liveNotificationModel';
import { type ActiveSessionMeta, type FocusTarget, metaStore, withMode } from './meta';
import { type FocusMode, type FocusPrefs, normalizeFocusPrefs } from './model';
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

const FOCUS_PREFS = 'dayframe-focus-prefs';
const readSettings = (...more: string[]) => AsyncStorage.multiGet(['dayframe-personal-prefs-v1', 'dayframe-accent', 'dayframe-theme', ...more])
  .then((rows): Record<string, string | null> => Object.fromEntries(rows), () => null);

/** Hands Android what the timer would (focus/runtime.tsx), by the same rules, for a session no screen of the app is up for. */
function handOver({ running, mode, prefs, mod, earned, done, left, personal, stored, name }: {
  running: { id: string; started_at: string; planned_seconds: number };
  mode: FocusMode; prefs: FocusPrefs; mod: FocusSessionMod;
  earned: { minutes: number; seconds: number; long: boolean } | null;
  /** The app's own count of the rounds before this one and of those left, where the rounds after it are known. */
  done?: number; left?: number;
  personal: PersonalPrefs; stored: Record<string, string | null>; name: string | undefined;
}): void {
  const accent = accentPalette(parseAccent(stored['dayframe-accent']));
  const theme = parseThemeMode(stored['dayframe-theme']);
  const dark = theme === 'system' ? Appearance.getColorScheme() === 'dark' : theme === 'dark';
  const followingBreak = (end: number) => done === undefined ? [breakAfter(end, earned!)]
    : stepsAfter({ id: running.id, prefs, done, left, seconds: running.planned_seconds }, end);
  const payload = buildFocusLivePayload({
    running, activeMod: mod, isRunningStopwatch: false, activeMode: mode, rest: null, nowMs: Date.now(),
    targetName: name, accentColor: (dark ? accent.dark : accent.light).accent,
    following: earned && mod.pausedAt === null ? followingBreak(
      Date.parse(running.started_at) + mod.pausedMs + (running.planned_seconds + mod.extraSeconds) * 1000) : [],
    autoNextFocus: prefs.autoNextFocus,
  });
  for (const set of [
    () => guard?.setFocusUntil(guardDeadline(running, mode, mod, earned, null)),
    () => guard?.setFocusQuietUntil?.(quietDeadline(personal.focusQuiet !== 'off', personal.focusQuietBreaks, running, mod, false, earned, null)),
    () => live?.setChimes?.(personal.focusSound === 'earphones'
      ? JSON.stringify(chimeTimes(running, mode, mod, earned, null, 0)) : '[]'),
    () => live?.setBreakBanners?.(JSON.stringify(breakBannerSchedule(running, mode, mod, earned, null, 0,
      { autoNextFocus: prefs.autoNextFocus }))),
    () => { if (payload) live?.show(payload); },
  ]) {
    try { set(); } catch { /* One that fails must not keep the others. */ }
  }
}

/**
 * A session a widget started while the app is closed: its kind, as the app would take it, and app blocking and the rest
 * until it ends. How many rounds came before is not known here, so no break is counted on: the app adds it once open.
 */
export async function startClosedFocus(session: { id: string; startedAt: string; plannedSeconds: number; going: () => boolean }): Promise<void> {
  const [stored, meta, choices] = await Promise.all([
    readSettings(FOCUS_PREFS), metaStore.getWhenReady().catch(() => null), guardSettings.getWhenReady().catch(() => null),
  ]);
  if (!stored || !session.going()) return;
  const personal = parsePersonalPrefs(stored['dayframe-personal-prefs-v1']);
  setQuietAlerts(personal.focusSound !== 'alert');
  // Without the notes on sessions, a +5분 could not move the end of what is set here.
  if (!meta || appIsOpen()) return;
  let prefs: FocusPrefs;
  try { prefs = normalizeFocusPrefs(JSON.parse(stored[FOCUS_PREFS] ?? '{}') as Partial<FocusPrefs>); } catch { prefs = normalizeFocusPrefs({}); }
  // The widget starts a set length, so 스톱워치 does not apply.
  const mode = prefs.mode === 'pomodoro' ? 'pomodoro' : 'timer';
  const active: ActiveSessionMeta = { id: session.id, mode, prefs: { ...prefs, mode } };
  metaStore.set(prev => ({ ...prev, active, modes: withMode(prev.modes, session.id, mode) }));
  // The last session may have left the app of its task or habit open to use. This one belongs to neither.
  if (choices) try { guard?.configure(choices.apps, choices.scopes); } catch { /* Its list stays as it was. */ }
  handOver({
    running: { id: session.id, started_at: session.startedAt, planned_seconds: session.plannedSeconds }, mode, prefs: active.prefs,
    mod: { id: session.id, pausedAt: null, pausedMs: 0, extraSeconds: 0 }, earned: null, personal, stored, name: undefined,
  });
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
    waitingAlerts().catch(() => null), metaStore.getWhenReady().catch(() => null), readSettings(),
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
    handOver({
      running: { id, started_at: startedAt, planned_seconds: plannedSeconds - mod.extraSeconds }, mode: active.mode, prefs: active.prefs,
      mod, earned, done: active.done, left: active.remainingRounds, personal, stored, name: nameOf(active.targetOverride ? active.targetOverride.target : linked),
    });
  }

  const minutes = Math.round(plannedSeconds / 60);
  const set = mod.pausedAt === null && end > Date.now();
  await Promise.all([
    set ? scheduleAlert('focus', end, `집중 ${minutes}분 완료`, `${minutes >= 50 ? 10 : 5}분 쉬어 가세요.`) : undefined,
    set && rest ? scheduleAlert('rest', rest.at + addedMs, rest.title, rest.body) : cancelAlert('rest'),
  ]);
}
