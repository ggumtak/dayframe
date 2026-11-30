import { requireOptionalNativeModule } from 'expo';

export type FocusLiveAction = 'pause' | 'resume' | 'extend5' | 'stop' | 'endRest';

export interface FocusLiveNotificationPayload {
  /** 'focus' | 'paused' | 'break' */
  phase: 'focus' | 'paused' | 'break';
  /** True for countdown (pomodoro/timer/break), false for count-up (stopwatch). */
  isCountdown: boolean;
  /** Wall-clock epoch ms: end instant for countdown, effective start instant for stopwatch. */
  targetEpochMs: number;
  /** Formatted static clock text shown when paused (e.g. "18:42"). */
  pausedText: string;
  /** Primary display title (task name or mode name). */
  title: string;
  /** Short pill badge label (e.g. "뽀모도로", "집중 중", "휴식 중", "일시정지"). */
  badgeText: string;
  /** Secondary helper line (e.g. "목표 25분 · 집중 중"). */
  subtitle: string;
  /** Short status-bar chip text for Android 16+ promoted live notifications (<= 7 chars). */
  shortChipText: string;
  /** 0..1000 progress bar value. */
  progress: number;
  /** Max progress bar value (1000). */
  progressMax: number;
  /** Whether +5분 quick action should be displayed (countdown focus only). */
  canExtend: boolean;
  /** Hex accent color matching the active Dayframe theme (e.g. "#6133B4"). */
  accentColor: string;
}

export interface FocusLiveSubscription {
  remove(): void;
}

interface FocusLiveNotificationNativeModule {
  isAvailable(): boolean;
  show(payload: FocusLiveNotificationPayload): void;
  dismiss(): void;
  addListener(
    eventName: 'onFocusLiveAction',
    listener: (event: { action: FocusLiveAction }) => void,
  ): FocusLiveSubscription;
}

/** Android only. Null on web and on builds made before the module was added. */
export default requireOptionalNativeModule<FocusLiveNotificationNativeModule>('DayframeFocusLiveNotification');
