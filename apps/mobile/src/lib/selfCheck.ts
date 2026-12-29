import { Platform } from 'react-native';

import ApkInstaller from '../../modules/apk-installer';
import FocusGuard from '../../modules/focus-app-guard';
import FocusDnd from '../../modules/focus-dnd';
import FocusLiveNotification from '../../modules/focus-live-notification';
import HardwareKeys from '../../modules/hardware-keys';
import { chipReportLine } from '../features/focus/chipStatus';
import { parseDone, parseRunState } from '../features/routineRun/plan';
import { defaultReminderSettings, planReminders, reminderId } from '../features/reminders/plan';
import { DEFAULT_ACCENT } from '../features/settings/palettes';
import { holdForSelfCheck } from '../features/widget/accountLeft';
import { widgetRows } from '../features/widget/items';
import { colorsFor } from '../theme/tokens';
import { deviceTimeZone, formatDue, Temporal } from './dates';
import { uuid } from './ids';
import { analyzeTask, nextOccurrence } from './shared';

/**
 * Exercises the date engine on the device's own JavaScript runtime and logs one line for CI to read.
 * Only smoke-test builds call this (EXPO_PUBLIC_SELF_CHECK=1); it is how a build is proven to parse
 * Korean dates and cross time zones on a real Android runtime before anyone installs it.
 */
export function runSelfCheck(): void {
  holdForSelfCheck();
  const checks: Record<string, () => boolean> = {
    parser: () => {
      const { task, tokens } = analyzeTask({
        text: '내일 저녁 7시 운동 매주 월수금 #건강 @외출 p2', timezone: 'Asia/Seoul', now: '2026-11-22T09:00:00Z',
      });
      return task.due_at === '2026-11-23T10:00:00Z' && task.recurrence_rule === 'FREQ=WEEKLY;BYDAY=MO,WE,FR'
        && task.title === '운동' && task.project === '건강' && task.priority === 2 && tokens.length === 6;
    },
    daylightSaving: () => nextOccurrence('FREQ=DAILY', 'America/New_York', '2026-03-07T07:30:00Z',
      Temporal.Instant.from('2026-03-08T07:30:00Z'), false) === '2026-03-09T06:30:00Z',
    formatting: () => formatDue({ due_at: '2026-11-23T10:00:00Z', timezone: 'Asia/Seoul', all_day: false })?.endsWith('오후 7:00') === true,
    deviceZone: () => Temporal.Now.plainDateISO(deviceTimeZone()).year > 2000,
    ids: () => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(uuid()),
    reminderPlan: () => planReminders([{
      id: '11111111-1111-4111-8111-111111111111', title: 'x', due_at: '2026-11-21T10:00:00Z', all_day: false, timezone: 'Asia/Seoul',
      completed_at: null, recurrence_rule: 'FREQ=DAILY',
    }], defaultReminderSettings, Date.parse('2026-11-21T09:00:00Z'), (_task, after) =>
      nextOccurrence('FREQ=DAILY', 'Asia/Seoul', '2026-11-21T10:00:00Z', Temporal.Instant.from(after), false)).length === 4,
    widgetRows: () => widgetRows([{
      id: 'a', title: '운동', due_at: '2026-11-21T10:00:00Z', all_day: false, timezone: 'Asia/Seoul', priority: 2, updated_at: '', recurrence_rule: null,
    }], Date.parse('2026-11-21T09:00:00Z'))[0]?.when === '오후 7:00',
    // The updater's native module must survive code shrinking and answer across the bridge.
    apkInstaller: () => Platform.OS !== 'android' || (!!ApkInstaller
      && typeof ApkInstaller.canInstallPackages() === 'boolean' && ApkInstaller.inspect('file:///missing.apk') === null),
    hardwareKeys: () => Platform.OS !== 'android' || (!!HardwareKeys && HardwareKeys.isAvailable() === true),
    focusLiveNotification: () => Platform.OS !== 'android' || (!!FocusLiveNotification && FocusLiveNotification.isAvailable() === true
      && typeof FocusLiveNotification.chipStatus?.().sdk === 'number' && typeof FocusLiveNotification.showWorkout === 'function'),
    // The emulator has no earphones: the chime must be scheduled and then refuse to play, never crash.
    focusChime: () => {
      if (Platform.OS !== 'android') return true;
      if (!FocusLiveNotification?.setChimes || !FocusLiveNotification.earphonesConnected || !FocusLiveNotification.previewChime) return false;
      FocusLiveNotification.setChimes(JSON.stringify([{ at: Date.now() + 2000, rising: true }]));
      FocusLiveNotification.setChimes('[]');
      return FocusLiveNotification.earphonesConnected() === false && FocusLiveNotification.previewChime(true) === false;
    },
    focusOverlay: () => Platform.OS !== 'android' || (typeof FocusLiveNotification?.overlayAllowed?.() === 'boolean'
      && (FocusLiveNotification.setOverlayEnabled?.(true), true)),
    // Without the owner's permission the call must be a harmless no-op, never a crash.
    focusDnd: () => {
      if (Platform.OS !== 'android') return true;
      if (!FocusDnd || typeof FocusDnd.hasAccess() !== 'boolean') return false;
      FocusDnd.setUntil(0);
      return true;
    },
  };
  const failed: string[] = [];
  for (const [name, check] of Object.entries(checks)) {
    try {
      if (!check()) failed.push(name);
    } catch (error) {
      failed.push(name + ' (' + (error instanceof Error ? error.message : String(error)) + ')');
    }
  }
  console.log('DAYFRAME_SELF_CHECK ' + (failed.length ? 'fail: ' + failed.join(', ') : 'ok'));
  if (Platform.OS === 'android') {
    void checkDownload();
    void checkWordDeletion();
    // One after the other: Do Not Disturb must not overlap the alert check, and the routine run and the focus
    // timer share one notification, which the timer check leaves up for the smoke test to read.
    void checkBackground().then(checkFocusSilence).then(checkRoutineRun).then(checkFocusChip);
  }
}

/**
 * With Do Not Disturb access granted (the smoke test grants it), a focus stretch must silence the phone and the
 * alarm set by the native side must end the silence on time without JavaScript asking for it.
 */
async function checkFocusSilence(): Promise<void> {
  try {
    if (!FocusDnd) throw new Error('module missing');
    if (!FocusDnd.hasAccess()) {
      console.log('DAYFRAME_SELF_CHECK_DND skipped: no access');
      return;
    }
    const before = FocusDnd.isQuiet();
    FocusDnd.setUntil(Date.now() + 8000);
    const during = FocusDnd.isQuiet();
    let ended = false;
    for (let waited = 0; !ended && waited < 30; waited++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      ended = !FocusDnd.isQuiet();
    }
    // A second stretch ended by hand, as a pause or an early stop does.
    FocusDnd.setUntil(Date.now() + 60_000);
    const again = FocusDnd.isQuiet();
    FocusDnd.setUntil(0);
    const stopped = !FocusDnd.isQuiet();
    const ok = !before && during && ended && again && stopped;
    console.log(`DAYFRAME_SELF_CHECK_DND ${ok ? 'ok' : 'fail'} before=${before} during=${during} endedByAlarm=${ended} again=${again} stopped=${stopped}`);
  } catch (error) {
    console.log('DAYFRAME_SELF_CHECK_DND fail: ' + (error instanceof Error ? error.message : String(error)));
  }
}

/**
 * A routine run must go on without JavaScript: the engine's own alarm ends a timed routine and starts the next,
 * "완료" ends one without a timer, and what was finished is kept for the app to record. No app is opened here,
 * since that would put this check to sleep.
 */
async function checkRoutineRun(): Promise<void> {
  try {
    if (!FocusGuard?.routineStart || !FocusGuard.routineState || !FocusGuard.routineDrain || !FocusGuard.listApps) throw new Error('module missing');
    const apps = FocusGuard.listApps().length;
    const state = () => parseRunState(FocusGuard?.routineState?.());
    FocusGuard.routineDrain();
    FocusGuard.routineStart(JSON.stringify([
      { id: 'self-check-a', name: '점검 루틴 1', app: '', seconds: 4 }, { id: 'self-check-b', name: '점검 루틴 2', app: '', seconds: 0 },
    ]), []);
    const first = state();
    // A paused routine stands still past its alarm, and carries on with the time it had left once resumed.
    let pauseOk = true;
    if (FocusGuard.routinePause && FocusGuard.routineResume) {
      FocusGuard.routinePause();
      await new Promise((resolve) => setTimeout(resolve, 6000));
      const held = state();
      pauseOk = held.active && held.index === 0 && held.pausedAt > 0 && held.remaining > 0;
      FocusGuard.routineResume();
      pauseOk = pauseOk && state().pausedAt === 0;
    }
    let second = state();
    for (let waited = 0; second.index !== 1 && waited < 30; waited++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      second = state();
    }
    FocusGuard.routineDone?.();
    const after = state();
    // What was finished stays with the engine until the app says it has kept it, oldest first.
    const pending = FocusGuard.routinePending ? parseDone(FocusGuard.routinePending()) : null;
    let keptOk = true;
    if (pending && FocusGuard.routineAck) {
      FocusGuard.routineAck(1);
      const rest = parseDone(FocusGuard.routinePending?.());
      keptOk = pending.length === 2 && rest.length === 1 && rest[0].id === 'self-check-b';
    }
    const drained = parseDone(FocusGuard.routineDrain());
    keptOk = keptOk && drained.length === (pending ? 1 : 2);
    const done = pending ?? drained;

    // A 뽀모도로 routine of two focus rounds with a break between goes focus → break → focus by its own alarms, then
    // completes: two focus rounds kept as rounds, and one entry that checks the habit in. Android fires an app's
    // alarm no sooner than 5 seconds after it is set (AlarmManagerService MIN_FUTURITY), so each phase is 5 seconds
    // and the three take about 15; the wait allows twice that.
    FocusGuard.routineStart(JSON.stringify([
      { id: 'self-check-p', name: '점검 뽀모도로', app: '', seconds: 0, focus: 5, rest: 5, rounds: 2 },
    ]), []);
    const phases = new Set<string>();
    let pomodoro = state();
    for (let waited = 0; pomodoro.active && waited < 60; waited++) {
      if (pomodoro.phase) phases.add(pomodoro.phase + pomodoro.round);
      await new Promise((resolve) => setTimeout(resolve, 500));
      pomodoro = state();
    }
    const pomodoroDone = parseDone(FocusGuard.routineDrain());
    const pomodoroOk = !pomodoro.active && phases.has('focus1') && phases.has('rest1') && phases.has('focus2')
      && pomodoroDone.length === 3 && pomodoroDone.filter((entry) => entry.round).length === 2;
    if (!pomodoroOk) FocusGuard.routineStop?.();

    const ok = apps > 0 && first.active && first.index === 0 && first.endsAt > 0 && second.active && second.index === 1
      && second.endsAt === 0 && !after.active && done.length === 2 && done[0].id === 'self-check-a' && pauseOk && pomodoroOk
      && keptOk;
    console.log(`DAYFRAME_SELF_CHECK_ROUTINE ${ok ? 'ok' : 'fail'} apps=${apps} first=${first.index}/${first.total} `
      + `pausedAndResumed=${pauseOk} movedOnByAlarm=${second.index === 1} ended=${!after.active} recorded=${done.length} `
      + `keptUntilAck=${keptOk} `
      + `pomodoro=${pomodoroOk} phases=${[...phases].join(',')} pomodoroRecorded=${pomodoroDone.length}`);
  } catch (error) {
    console.log('DAYFRAME_SELF_CHECK_ROUTINE fail: ' + (error instanceof Error ? error.message : String(error)));
  }
}

/**
 * Posts the focus timer the way a running pomodoro does and reports whether Android accepts it for the status
 * bar. The notification stays up so the smoke test can read it from the system and screenshot the bar.
 */
function checkFocusChip(): void {
  try {
    if (!FocusLiveNotification?.chipStatus) throw new Error('module missing');
    FocusLiveNotification.show({
      phase: 'focus', isCountdown: true, targetEpochMs: Date.now() + 25 * 60_000, pausedText: '25:00', title: '뽀모도로',
      badgeText: '뽀모도로', subtitle: '목표 25분 · 집중 중', progress: 0, progressMax: 1000, canExtend: true, accentColor: colorsFor(false, DEFAULT_ACCENT).accent,
    });
    const status = FocusLiveNotification.chipStatus();
    const verdict = !status.supported ? 'skipped' : status.liveAllowed && status.promotable === true ? 'ok' : 'fail';
    console.log(`DAYFRAME_SELF_CHECK_CHIP ${verdict} ${chipReportLine(status)}`);
  } catch (error) {
    console.log('DAYFRAME_SELF_CHECK_CHIP fail: ' + (error instanceof Error ? error.message : String(error)));
  }
}

/**
 * Ctrl+Backspace on a Bluetooth keyboard: real key events are injected into a field inside the app's own key scope,
 * through Android's whole input pipeline, and the field is read back (modules/hardware-keys, WordDeletionSelfCheck).
 */
async function checkWordDeletion(): Promise<void> {
  try {
    if (!HardwareKeys?.checkWordDeletion) throw new Error('module missing');
    console.log('DAYFRAME_SELF_CHECK_KEYS ' + await HardwareKeys.checkWordDeletion());
  } catch (error) {
    console.log('DAYFRAME_SELF_CHECK_KEYS fail: ' + (error instanceof Error ? error.message : String(error)));
  }
}

/** Runs the updater's download path (redirect, progress events, shareable content URI) against a small public file. */
async function checkDownload(): Promise<void> {
  try {
    const { File, Paths } = await import('expo-file-system');
    const target = new File(Paths.cache, 'dayframe-self-check.bin');
    if (target.exists) target.delete();
    let events = 0;
    const file = await File.downloadFileAsync('https://github.com/expo/expo/raw/main/LICENSE', target, {
      idempotent: true, onProgress: () => { events += 1; },
    });
    const ok = file.exists && file.size > 0 && file.contentUri.startsWith('content://');
    console.log(`DAYFRAME_SELF_CHECK_DOWNLOAD ${ok ? 'ok' : 'fail'} bytes=${file.size} progressEvents=${events}`);
    file.delete();
  } catch (error) {
    console.log('DAYFRAME_SELF_CHECK_DOWNLOAD fail: ' + (error instanceof Error ? error.message : String(error)));
  }
}

/**
 * Proves on a real Android runtime what the phone needs from this build outside the app: a task alert is
 * scheduled through the same code the app uses and appears, and the widget draws for each theme.
 */
async function checkBackground(): Promise<void> {
  const failed: string[] = [];
  try {
    const { buildWidgetTree } = await import('react-native-android-widget/src/api/build-widget-tree');
    const { drawWidget } = await import('../features/widget/render');
    const { WIDGETS } = await import('../features/widget/names');
    const now = Date.parse('2026-11-21T09:00:00Z');
    const task = { id: 'a', title: '운동', all_day: false, timezone: 'Asia/Seoul', priority: 2 as const, updated_at: '', recurrence_rule: null };
    const full = {
      signedIn: true, notice: null,
      tasks: [{ ...task, due_at: '2026-11-21T10:00:00Z' }, { ...task, id: 'b', due_at: '2026-11-23T10:00:00Z' }],
      habits: [{ id: 'h', name: '물', cadence: 'daily' as const, target_count: 8, timezone: 'Asia/Seoul', date: '2026-11-21', todayCount: 5, progress: 5 }],
      focus: { running: { id: 'f', startedAt: '2026-11-21T08:50:00Z', plannedSeconds: 1500 }, date: '2026-11-21', count: 1, seconds: 1500 },
      calendar: { '2026-11-21': 2, '2026-11-30': 1 },
      resolution: { text: '천천히, 끝까지.', yesterday: { '2026-11-21': '서두르다 멈췄어요.' }, done: [] },
    };
    for (const snapshot of [full, { ...full, tasks: [], habits: [], focus: null }, { signedIn: false, tasks: [] }]) {
      for (const name of Object.values(WIDGETS)) {
        const widget = drawWidget(name, snapshot, now) as { light: React.JSX.Element; dark: React.JSX.Element };
        buildWidgetTree(widget.light);
        buildWidgetTree(widget.dark);
      }
    }
  } catch (error) {
    failed.push('widget (' + (error instanceof Error ? error.message : String(error)) + ')');
  }
  try {
    const Notifications = await import('expo-notifications');
    const { prepareReminders, reminderContent } = await import('../features/reminders/notify');
    await prepareReminders();
    const due = new Date(Date.now() + 4000).toISOString();
    const task = {
      id: '22222222-2222-4222-8222-222222222222', title: 'Dayframe 알림 점검', due_at: due, all_day: false, timezone: deviceTimeZone(),
      notes: '자세한 알림 확인', recurrence_rule: 'FREQ=DAILY',
    } as Parameters<typeof reminderContent>[0];
    const id = reminderId(task.id, due);
    await Notifications.scheduleNotificationAsync({
      identifier: id,
      content: reminderContent(task, due, defaultReminderSettings, { projectName: () => '점검', openSubtasks: () => 2 }),
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: Date.parse(due), channelId: 'task-reminders' },
    });
    const scheduled = (await Notifications.getAllScheduledNotificationsAsync()).some((item) => item.identifier === id);
    // A busy emulator can deliver the alarm seconds late, so look until it shows rather than once at a fixed moment.
    let shown = false;
    for (let waited = 0; !shown && waited < 20; waited++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      shown = (await Notifications.getPresentedNotificationsAsync()).some((item) => item.request.identifier === id);
    }
    if (!scheduled || !shown) failed.push(`notification (scheduled=${scheduled} shown=${shown})`);
  } catch (error) {
    failed.push('notification (' + (error instanceof Error ? error.message : String(error)) + ')');
  }
  console.log('DAYFRAME_SELF_CHECK_BACKGROUND ' + (failed.length ? 'fail: ' + failed.join(', ') : 'ok'));
}
