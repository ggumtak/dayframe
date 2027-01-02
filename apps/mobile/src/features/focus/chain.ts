import { packed } from '../workout/model.ts';
import type { FocusLiveNotificationSpec } from './liveNotificationModel.ts';
import { type FocusPrefs, nextBreak, nextRoundId } from './model.ts';

/** A break or a round that begins by itself, at the end of the one before. */
export type FollowingStep =
  | { kind: 'break'; from: number; endsAt: number; seconds: number; long: boolean }
  | { kind: 'focus'; from: number; id: string; seconds: number };

/** So many rounds begin while nobody opens the app: with the one begun by hand, a usual round of four. */
export const MAX_ROUNDS_ALONE = 3;

interface Round {
  id: string;
  /** What the rounds after it last. */
  seconds: number;
  prefs: FocusPrefs;
  /** The rounds finished today before this one. */
  done: number;
  /** The rounds still to do, this one included; undefined for no end. */
  left?: number;
  /** The round after the break is not known here (a task run decides it, or another task's plan). */
  breakOnly?: boolean;
}

export const breakAfter = (end: number, { seconds, long }: { seconds: number; long: boolean }) =>
  ({ kind: 'break' as const, from: end, endsAt: end + seconds * 1000, seconds, long });

/**
 * What follows `round`, which ends at `end`, as the runtime would go on by itself. Android shows it while the app sleeps,
 * and the app, once awake, records the rounds Android has shown (`followed`).
 */
export function stepsAfter(round: Round, end: number, alone = 0): FollowingStep[] {
  const earned = nextBreak(round.prefs, round.done, round.left === 1);
  if (!earned) return [];
  const rest = breakAfter(end, earned);
  return [rest,
    ...roundAfterBreak(
      { ...round, id: nextRoundId(round.id), done: round.done + 1, left: round.left === undefined ? undefined : round.left - 1 }, rest.endsAt, alone)];
}

/** `round`, which begins at `from` as a break ends, and what follows it. */
export function roundAfterBreak(round: Round, from: number, alone = 0): FollowingStep[] {
  if (!round.prefs.autoNextFocus || round.breakOnly || alone >= MAX_ROUNDS_ALONE) return [];
  return [{ kind: 'focus', from, id: round.id, seconds: round.seconds }, ...stepsAfter(round, from + round.seconds * 1000, alone + 1)];
}

/** As Android reads it (`parseNext` in FocusSteps.kt): a line for each. */
export const nextText = (specs: readonly FocusLiveNotificationSpec[]) => specs.map(spec => [
  spec.phase, String(Math.round(spec.targetEpochMs)), spec.title, spec.badgeText, spec.subtitle, spec.canExtend ? '1' : '0', spec.accentColor, spec.session,
].map(packed).join(',')).join('\n');
