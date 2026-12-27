/**
 * Pure formatting and state helpers for the brief Pomodoro break start/end popup.
 * Kept free of React Native so `node --test` verifies every copy variant directly.
 */

export const BREAK_POPUP_DURATION_MS = 2600;

export type BreakPopupEvent = 'start' | 'end';

export interface BreakPopupPayload {
  event: BreakPopupEvent;
  long?: boolean;
  /** Break duration in minutes when `event === 'start'`. */
  minutes?: number;
  /** Optional custom subtitle (e.g. next subject/habit name or auto-next status). */
  detail?: string;
}

export interface BreakPopupContent {
  event: BreakPopupEvent;
  long: boolean;
  title: string;
  badge: string | null;
  subtitle: string;
}

export function buildBreakPopupContent(payload: BreakPopupPayload): BreakPopupContent {
  const long = Boolean(payload.long);
  const minutes = typeof payload.minutes === 'number' && Number.isFinite(payload.minutes) && payload.minutes > 0
    ? Math.round(payload.minutes)
    : null;
  const customDetail = payload.detail?.trim() || null;

  if (payload.event === 'start') {
    return {
      event: 'start',
      long,
      title: long ? '긴 휴식 시작' : '쉬는 시간 시작',
      badge: minutes !== null ? `${minutes}분` : null,
      subtitle: customDetail ?? (long ? '잠시 자리에서 일어나 스트레칭해 보세요.' : '잠시 숨을 고르고 눈을 쉬게 해 주세요.'),
    };
  }

  return {
    event: 'end',
    long,
    title: long ? '긴 휴식 끝' : '쉬는 시간 끝',
    badge: null,
    subtitle: customDetail ?? '다시 집중을 시작할 시간이에요.',
  };
}

export interface ScheduledBreakBanner {
  at: number;
  title: string;
  badge: string;
  subtitle: string;
  isStart: boolean;
}

/**
 * Computes exact upcoming native break start/end banners for Android's `FocusBreakBanner` alarm scheduler
 * while a Focus tab Pomodoro round or break is running (returns `[]` for timer/stopwatch/paused/final finite round).
 */
export function breakBannerSchedule(
  session: { started_at: string; planned_seconds: number } | null,
  mode: string,
  mod: { pausedAt: number | null; pausedMs: number; extraSeconds: number },
  earned: { minutes: number; seconds: number; long: boolean } | null,
  rest: { endsAt: number; long: boolean; autoNextFocus?: boolean } | null,
  nowMs: number,
  options?: { autoNextFocus?: boolean; isFinalFiniteRound?: boolean },
): ScheduledBreakBanner[] {
  const banners: ScheduledBreakBanner[] = [];
  if (session) {
    if (mode !== 'pomodoro' || mod.pausedAt !== null || !earned || options?.isFinalFiniteRound) return [];
    const breakStartsAt = Date.parse(session.started_at) + mod.pausedMs + (session.planned_seconds + mod.extraSeconds) * 1000;
    const startContent = buildBreakPopupContent({ event: 'start', long: earned.long, minutes: earned.minutes });
    banners.push({
      at: breakStartsAt,
      title: startContent.title,
      badge: startContent.badge ?? '',
      subtitle: startContent.subtitle,
      isStart: true,
    });
    const endDetail = options?.autoNextFocus !== false
      ? '다음 집중을 자동으로 시작해요.'
      : '준비되면 다음 집중을 시작해 보세요.';
    const endContent = buildBreakPopupContent({ event: 'end', long: earned.long, detail: endDetail });
    banners.push({
      at: breakStartsAt + earned.seconds * 1000,
      title: endContent.title,
      badge: '',
      subtitle: endContent.subtitle,
      isStart: false,
    });
  } else if (rest) {
    const endDetail = rest.autoNextFocus !== false
      ? '다음 집중을 자동으로 시작해요.'
      : '준비되면 다음 집중을 시작해 보세요.';
    const endContent = buildBreakPopupContent({ event: 'end', long: rest.long, detail: endDetail });
    banners.push({
      at: rest.endsAt,
      title: endContent.title,
      badge: '',
      subtitle: endContent.subtitle,
      isStart: false,
    });
  }
  return banners.filter((item) => item.at > nowMs);
}
