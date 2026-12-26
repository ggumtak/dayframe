import type { FocusSession } from '../../lib/shared.ts';

import { type FocusMode, type FocusPrefs, STOPWATCH_MAX_SECONDS } from './model.ts';

/** 뽀모도로 lengths and the breaks that go with each. */
export const POMO_PRESETS = [
  { focus: 15, rest: 3, longRest: 10 },
  { focus: 25, rest: 5, longRest: 15 },
  { focus: 30, rest: 5, longRest: 15 },
  { focus: 50, rest: 10, longRest: 30 },
] as const;

const USUAL = [15, 25, 50];
/** Shorter ones come from trying the timer or from a habit's own few minutes. */
const SHORTEST = 5;

type Used = Pick<FocusSession, 'id' | 'planned_seconds' | 'status'>;

/**
 * The three lengths offered under the clock: the last different ones used, filled up with 15, 25 and 50, shortest first.
 * Read from the records themselves, so nothing more is kept. `sessions` come newest first; `skip` leaves some out.
 */
export function recentLengths(sessions: readonly Used[], skip: (id: string) => boolean = () => false): number[] {
  const found = new Set<number>();
  for (const { id, planned_seconds: seconds, status } of sessions) {
    if (found.size === 3) break;
    if (status === 'cancelled' || seconds === STOPWATCH_MAX_SECONDS || seconds % 60 || seconds < SHORTEST * 60 || skip(id)) continue;
    found.add(seconds / 60);
  }
  // 25 first: with two of the three taken it is the one worth keeping.
  for (const minutes of [25, ...USUAL]) if (found.size < 3) found.add(minutes);
  return [...found].sort((a, b) => a - b);
}

/** What choosing a length changes. A 뽀모도로 length brings its breaks along; one without a preset keeps those there are. */
export function lengthPatch(mode: FocusMode, minutes: number): Partial<FocusPrefs> {
  if (mode !== 'pomodoro') return { timerMinutes: minutes };
  const preset = POMO_PRESETS.find(item => item.focus === minutes);
  return preset ? { focusMinutes: minutes, shortBreakMinutes: preset.rest, longBreakMinutes: preset.longRest } : { focusMinutes: minutes };
}

/** The grey line under the clock before a 뽀모도로 start: how long, how many sets, and the break between them. */
export function pomoSummary(minutes: number, rest: number, sets: { left: number; total: number } | null): string {
  const count = !sets ? '계속 반복' : sets.left < sets.total ? `${sets.total - sets.left}/${sets.total}세트 완료` : `${sets.total}세트`;
  return `${minutes}분 · ${count} · 휴식 ${rest}분`;
}
