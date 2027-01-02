import { requireOptionalNativeModule } from 'expo';

export type FocusLiveAction = 'pause' | 'resume' | 'extend5' | 'stop' | 'complete' | 'cancel' | 'endRest';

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
  /** 0..1000 progress bar value. */
  progress: number;
  /** Max progress bar value (1000). */
  progressMax: number;
  /** Whether +5분 quick action should be displayed (countdown focus only). */
  canExtend: boolean;
  /** Hex accent color matching the active Dayframe theme (`colors.accent`). */
  accentColor: string;
  /** The session or break shown (`liveSession`), for a tap the app answers later. Ignored by 3.9.0 and older. */
  session?: string;
  /** What follows by itself (`nextText`), which Android shows at its time without the app. Ignored by 3.14.0 and older. */
  next?: string;
}

/** The running workout. Android draws the rest and the workout time from these moments by itself (epoch ms). */
export interface WorkoutLivePayload {
  /** The workout: once its notification is swiped away, it stays away for this one. */
  session: string;
  title: string;
  startedAt: number;
  /** 0 without a rest. */
  restStart: number;
  /** 0 without a rest that ends: one that only began counts up from `restStart`. */
  restEnd: number;
  /** The notification goes away by itself then. */
  until: number;
  /** The open sets, for the buttons (`workoutSteps`). Without them, as for 3.10.0, there are no buttons. */
  steps?: string;
  /** The alert at the end of a rest. An app that has the buttons sets it by itself. */
  alertTitle?: string;
  alertBody?: string;
}

/** A button pressed on the workout's notification. */
export interface WorkoutPress {
  /** Goes up with each press, and none has that of another. */
  n: number;
  kind: 'done' | 'skip' | 'rest';
  /** The workout it was made in, as `showWorkout` named it. */
  session: string;
  /** The set, or for `rest` the start of the rest that was ended. */
  key: string;
  /** What the button said it records (`workoutSteps`). Empty for `rest`. */
  print: string;
  at: number;
}

export interface FocusLiveSubscription {
  remove(): void;
}

/** Why the status-bar timer does or does not show on this phone. */
export interface FocusChipStatus {
  /** Android API level (36 = Android 16). */
  sdk: number;
  maker: string;
  /** "8.5" on a Galaxy, null elsewhere. */
  oneUi: string | null;
  /** Android 16 or later: earlier versions have no way to put a timer in the status bar. */
  supported: boolean;
  notificationsOn: boolean;
  channelOn: boolean;
  /** The phone's per-app "실시간 알림" switch. A Galaxy answers false even while it shows the chip. */
  liveAllowed: boolean;
  /** One UI's developer option "모든 앱의 실시간 정보 보기": 1 on, 0 off, -1 absent, -2 unreadable. */
  samsungAllApps: number;
  /** Whether the last timer notification qualified for the status bar; null before any timer ran. */
  promotable: boolean | null;
}

interface FocusLiveNotificationNativeModule {
  isAvailable(): boolean;
  show(payload: FocusLiveNotificationPayload): void;
  dismiss(): void;
  /** When this round or break, one of `next`, was shown by itself while the app slept, or 0. Missing in 3.14.0 and older. */
  followed?(session: string): number;
  /** The workout's own notification, apart from the timer's above. Missing in 3.9.2 and older. */
  /** False: the phone allows no such notification now. */
  showWorkout?(payload: WorkoutLivePayload): boolean;
  dismissWorkout?(): void;
  /**
   * The presses not yet answered with `workoutPressesDone`, in order. Throws while one is still being saved. Both missing
   * in 3.10.0 and older.
   */
  workoutPresses?(): WorkoutPress[];
  /** These are saved in the workout, or their workout is over. */
  workoutPressesDone?(ns: number[]): void;
  /** The button tapped for `session` within the last minute while no screen could answer it, once (missing in 3.9.0 and older). */
  takeAction?(session: string): { action: FocusLiveAction; at: number } | null;
  /** The app's accent now, for a routine run's notification (missing before 3.0.2). */
  setAccent?(hex: string): void;
  /** Missing on builds made before 2.1.0. */
  chipStatus?(): FocusChipStatus;
  openChipSettings?(): void;
  /** Missing on builds made before 2.2.0. `json`: `[{ at, rising }]` (epoch ms); `[]` cancels. */
  setChimes?(json: string): void;
  earphonesConnected?(): boolean;
  /** Plays the chime now if earphones are connected; returns whether it played. */
  previewChime?(rising: boolean): boolean;
  /** Missing on builds made before 3.1.1. Schedules exact Android break start/end heads-up + overlay popups. */
  setBreakBanners?(json: string): void;
  showBreakBanner?(title: string, badge: string, subtitle: string, isStart: boolean): void;
  /** The timer pill over other apps: whether 다른 앱 위에 표시 is allowed, the owner's switch, the settings page. */
  overlayAllowed?(): boolean;
  setOverlayEnabled?(enabled: boolean): void;
  openOverlaySettings?(): void;
  addListener(
    eventName: 'onFocusLiveAction',
    /** `session`: what was shown as it was tapped. Missing in 3.14.0 and older. */
    listener: (event: { action: FocusLiveAction; session?: string }) => void,
  ): FocusLiveSubscription;
  /** `workoutPresses` has a new one. Never sent where that is missing. */
  addListener(eventName: 'onWorkoutPress', listener: () => void): FocusLiveSubscription;
}

/** Android only. Null on web and on builds made before the module was added. */
export default requireOptionalNativeModule<FocusLiveNotificationNativeModule>('DayframeFocusLiveNotification');
