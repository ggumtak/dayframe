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
      subtitle: customDetail ?? (long ? '잠시 자리에서 일어나 스트레칭해 보세요' : '잠시 숨을 고르고 눈을 쉬어 가세요'),
    };
  }

  return {
    event: 'end',
    long,
    title: long ? '긴 휴식 끝' : '쉬는 시간 끝',
    badge: null,
    subtitle: customDetail ?? '다시 집중을 시작할 시간이에요',
  };
}
