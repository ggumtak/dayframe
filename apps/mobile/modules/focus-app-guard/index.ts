import { requireOptionalNativeModule } from 'expo';

export interface InstalledApp { package: string; label: string }

interface FocusGuard {
  isEnabled(): boolean;
  openSettings(): void;
  configure(apps: string[], scopes: string[]): void;
  setFocusUntil(epochMs: number): void;
  setRoutine(group: string): void;

  // Routine runs (missing on builds made before 2.2.0).
  /** Every app with a launcher icon, by name. */
  listApps?(): InstalledApp[];
  /** `stepsJson`: `[{ id, name, app, seconds }]`; `allowed`: packages that may be opened during the run. */
  routineStart?(stepsJson: string, allowed: string[]): void;
  /** Appends routines to the run in progress without interrupting the current step or quiet mode (missing before this build). */
  routineAppend?(stepsJson: string): void;
  /** The 허용 앱 list changed or finished loading: the run in progress follows it (missing before this build). */
  routineAllow?(allowed: string[]): void;
  /** Finishes the routine in progress and moves on to the next one. */
  routineDone?(): void;
  routineStop?(): void;
  /** Pauses the routine in progress: its time stands still and apps open freely; an hour later the run ends. */
  routinePause?(): void;
  routineResume?(): void;
  /** 휴식 · 일시정지 중에도 숨기기, for a paused routine run. */
  setQuietBreaks?(span: boolean): void;
  /** JSON: `{ active, index, total, id, name, app, startedAt, endsAt, next, pausedAt, remaining }`. */
  routineState?(): string;
  /** JSON list of routines finished since the last call: `[{ id, startedAt, endedAt, seconds }]`. */
  routineDrain?(): string;
  /** The same list, left in place until `routineAck` (missing before this build). */
  routinePending?(): string;
  /** The app has stored the first `count` entries of `routinePending`; they are removed. */
  routineAck?(count: number): void;
  /** JSON: the guard's view of the run and its last decisions, for the copied error report (missing before this build). */
  guardLog?(): string;
  /** 집중 · 루틴 중 알림: `hide`, `dnd` or `off` (missing before this build). */
  setQuietMode?(mode: string): void;
  /** The focus stretch in progress ends at this instant; 0: none, paused or on a break (missing before this build). */
  setFocusQuietUntil?(epochMs: number): void;
  /** Keeps notifications quiet until today's remaining routines are done; 0 releases (missing before this build). */
  setDayQuietUntil?(epochMs: number): void;
  /** Keeps chosen apps blocked until today's remaining routines are done; 0 releases (missing before this build). */
  setDayBlockUntil?(epochMs: number): void;
  /**
   * How 집중 · 루틴 중 알림 works on this phone now: `mirror` (Do Not Disturb, with Dayframe alerting for allowed apps),
   * `hide` (no Do Not Disturb access: other apps' notifications are put away as they arrive), `dnd` or `off`.
   */
  quietStatus?(): 'mirror' | 'hide' | 'dnd' | 'off';
  /** Dayframe turned Do Not Disturb on and lost 방해 금지 접근 before it could turn it off (missing before this build). */
  quietStuck?(): boolean;
  /** Whether Dayframe's alerts for allowed apps may pass Do Not Disturb (needs 방해 금지 접근, Android 9+). */
  mirrorReady?(): boolean;
  /** Opens the phone's own Do Not Disturb settings (its per-app exceptions). */
  openZenSettings?(): boolean;
  /** Whether Android has the notification listener connected now; asks it to reconnect when allowed but not (missing before 3.0.1). */
  listenerConnected?(): boolean;
  /** Whether the owner let Dayframe put notifications away (설정 > 알림 접근). */
  listenerEnabled?(): boolean;
  openListenerSettings?(): void;
  addListener?(eventName: 'onRoutineChange', listener: () => void): { remove(): void };
}

export default requireOptionalNativeModule<FocusGuard>('DayframeFocusGuard');
