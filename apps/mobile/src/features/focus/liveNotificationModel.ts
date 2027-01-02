import { type FollowingStep, nextText } from './chain.ts';
import type { FocusMode } from './model.ts';

export interface FocusLivePayloadInput {
  running: {
    id: string;
    started_at: string;
    planned_seconds: number;
  } | null;
  activeMod: {
    pausedAt: number | null;
    pausedMs: number;
    extraSeconds: number;
  };
  isRunningStopwatch: boolean;
  activeMode: FocusMode;
  rest: {
    endsAt: number;
    seconds: number;
    long: boolean;
    autoNextFocus?: boolean;
  } | null;
  targetName: string | undefined;
  nowMs: number;
  accentColor: string;
  /** What goes on by itself after this. */
  following?: readonly FollowingStep[];
  /** For the breaks in it. */
  autoNextFocus?: boolean;
}

export interface FocusLiveNotificationSpec {
  phase: 'focus' | 'paused' | 'break';
  isCountdown: boolean;
  targetEpochMs: number;
  pausedText: string;
  title: string;
  badgeText: string;
  subtitle: string;
  progress: number;
  progressMax: number;
  canExtend: boolean;
  accentColor: string;
  session: string;
  /** What Android shows after this without the app (`nextText`). */
  next?: string;
}

/** What the notification shows, by name: the running session, or this break. A tap kept for later is answered by it only. */
export function liveSession(running: { id: string } | null, rest: { endsAt: number } | null): string {
  return running ? running.id : rest ? 'rest:' + rest.endsAt : '';
}

const PROGRESS_MAX = 1000;

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function formatPlannedLabel(seconds: number): string {
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins}분`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}시간 ${m}분` : `${h}시간`;
}

function modeName(mode: FocusMode): string {
  return mode === 'pomodoro' ? '뽀모도로' : mode === 'timer' ? '타이머' : '스톱워치';
}

/**
 * Pure builder turning the live focus/rest runtime state into the payload for Android's ongoing Chronometer
 * notification. Returns `null` when nothing is running.
 */
export function buildFocusLivePayload(input: FocusLivePayloadInput): FocusLiveNotificationSpec | null {
  const spec = specOf(input);
  if (!spec || spec.phase === 'paused' || !spec.isCountdown || !input.following?.length) return spec;
  // Each as it would be built at its own start.
  const specs = input.following.map(step => specOf({
    ...input, activeMod: { pausedAt: null, pausedMs: 0, extraSeconds: 0 }, isRunningStopwatch: false, activeMode: 'pomodoro', nowMs: step.from,
    running: step.kind === 'focus' ? { id: step.id, started_at: new Date(step.from).toISOString(), planned_seconds: step.seconds } : null,
    rest: step.kind === 'break' ? { ...step, autoNextFocus: input.autoNextFocus ?? input.rest?.autoNextFocus } : null,
  }));
  return { ...spec, next: nextText(specs.filter(item => item !== null)) };
}

function specOf(input: FocusLivePayloadInput): FocusLiveNotificationSpec | null {
  const { running, activeMod, isRunningStopwatch, activeMode, rest, targetName, nowMs, accentColor } = input;
  const session = liveSession(running, rest);

  if (running) {
    const startedMs = Date.parse(running.started_at);
    const isPaused = activeMod.pausedAt !== null;
    const effectiveNow = activeMod.pausedAt ?? nowMs;
    const plannedSec = running.planned_seconds + (isRunningStopwatch ? 0 : activeMod.extraSeconds);
    const elapsedSec = Math.max(0, (effectiveNow - startedMs - activeMod.pausedMs) / 1000);
    const remainingSec = Math.max(0, plannedSec - elapsedSec);
    const title = targetName?.trim() ? targetName.trim() : modeName(activeMode);

    if (isPaused) {
      const frozenSec = isRunningStopwatch ? elapsedSec : remainingSec;
      const ratio = isRunningStopwatch ? (elapsedSec % 60) / 60 : Math.min(1, Math.max(0, 1 - remainingSec / Math.max(1, plannedSec)));
      return {
        phase: 'paused',
        isCountdown: !isRunningStopwatch,
        targetEpochMs: nowMs,
        pausedText: formatClock(frozenSec),
        title,
        badgeText: '일시정지',
        subtitle: isRunningStopwatch ? `${modeName(activeMode)} 일시정지` : `목표 ${formatPlannedLabel(plannedSec)} · 일시정지`,
        progress: Math.round(ratio * PROGRESS_MAX),
        progressMax: PROGRESS_MAX,
        canExtend: false,
        accentColor,
        session,
      };
    }

    if (isRunningStopwatch) {
      const effectiveStartMs = startedMs + activeMod.pausedMs;
      const ratio = (elapsedSec % 60) / 60;
      return {
        phase: 'focus',
        isCountdown: false,
        targetEpochMs: effectiveStartMs,
        pausedText: formatClock(elapsedSec),
        title,
        badgeText: '스톱워치',
        subtitle: '실시간 측정 중',
        progress: Math.round(ratio * PROGRESS_MAX),
        progressMax: PROGRESS_MAX,
        canExtend: false,
        accentColor,
        session,
      };
    }

    const endsAtMs = startedMs + activeMod.pausedMs + plannedSec * 1000;
    const ratio = Math.min(1, Math.max(0, 1 - remainingSec / Math.max(1, plannedSec)));
    return {
      phase: 'focus',
      isCountdown: true,
      targetEpochMs: endsAtMs,
      pausedText: formatClock(remainingSec),
      title,
      badgeText: modeName(activeMode),
      subtitle: `목표 ${formatPlannedLabel(plannedSec)} · 집중 중`,
      progress: Math.round(ratio * PROGRESS_MAX),
      progressMax: PROGRESS_MAX,
      canExtend: true,
      accentColor,
      session,
    };
  }

  // One that is over goes along with what follows it: Android has gone on by itself, and would lose its place.
  if (rest && (rest.endsAt > nowMs || input.following?.length)) {
    const remainingSec = Math.max(0, (rest.endsAt - nowMs) / 1000);
    const ratio = Math.min(1, Math.max(0, 1 - remainingSec / Math.max(1, rest.seconds)));
    const breakLabel = rest.long ? '긴 휴식' : '휴식 중';
    const nextLabel = targetName?.trim();
    const autoText = rest.autoNextFocus === false ? '' : ' · 끝나면 자동 집중';
    return {
      phase: 'break',
      isCountdown: true,
      targetEpochMs: rest.endsAt,
      pausedText: formatClock(remainingSec),
      title: nextLabel ? `${breakLabel} · ${nextLabel}` : (rest.long ? '긴 휴식 시간' : '잠시 쉬어 가세요'),
      badgeText: breakLabel,
      subtitle: `${formatPlannedLabel(rest.seconds)} 휴식${autoText}`,
      progress: Math.round(ratio * PROGRESS_MAX),
      progressMax: PROGRESS_MAX,
      canExtend: false,
      accentColor,
      session,
    };
  }

  return null;
}

/**
 * Coarse key so the native Chronometer notification refreshes immediately on state/pause/extend/title/theme changes,
 * and otherwise only about once every ~5% of countdown progress (and never every 3s during stopwatch mode, where the
 * native Chronometer already counts up autonomously from `targetEpochMs`).
 */
export function liveNotificationSyncKey(spec: FocusLiveNotificationSpec | null): string {
  if (!spec) return 'none';
  const progressBucket = spec.phase === 'focus' && !spec.isCountdown ? 'sw' : String(Math.floor(spec.progress / 50));
  const roundedTarget = Math.round(spec.targetEpochMs / 1000);
  return [
    spec.session,
    spec.phase,
    spec.isCountdown ? '1' : '0',
    spec.phase === 'paused' ? spec.pausedText : String(roundedTarget),
    spec.title,
    spec.badgeText,
    spec.subtitle,
    spec.canExtend ? '1' : '0',
    spec.accentColor,
    progressBucket,
    spec.next ?? '',
  ].join('|');
}
