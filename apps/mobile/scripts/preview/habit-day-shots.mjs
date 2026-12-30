// Shots for today's habits: a habit skipped for today (list rows and circles), the routine bar mid-run, and habits that
// belong to some weekdays only. Run light and with --dark:
//   node scripts/preview/run.mjs --shots scripts/preview/habit-day-shots.mjs --out <dir> [--dark]
import { Temporal } from '@js-temporal/polyfill';

import { ids, TIME_ZONE, USER_ID } from './fixtures.mjs';

const today = Temporal.Now.plainDateISO(TIME_ZONE);
// Today is a day off (쉬는 날), as in the owner's report, whatever weekday the harness runs on.
const restToday = JSON.stringify({ kinds: { [today.toString()]: 'rest' }, auto: [] });
const listMode = JSON.stringify({ todayHabitsPosition: 'list' });
const look = {
  [ids.detailHabit]: { emoji: '💧' },
  [ids.weeklyHabit]: { emoji: '🛏️' },
};
// Synced records (habit meta, day types) are read only when the device says they belong to this account.
const storage = (extra = {}, prefs = listMode) => ({
  'account-sync/mirror-owner': USER_ID,
  'dayframe-personal-prefs-v1': prefs,
  'dayframe-day-type-v1': restToday,
  'dayframe-habit-meta-v1': JSON.stringify({ ...look, ...extra }),
});

// The routine engine only exists in the APK; this stands in for it so the bar shows a run (paused or running).
const routine = (paused, active = true) => `(() => {
  const now = Date.now();
  const state = {
    active: ${active}, index: 0, total: 3, id: 'preview-run', name: '애니 5편 이상 보기', app: 'com.example.anime',
    startedAt: now - 300000, endsAt: now + 621000, next: '개호흡 10분', pausedAt: ${paused ? 'now - 60000' : 0}, remaining: 621000,
  };
  const noop = () => {};
  const guard = {
    isEnabled: () => true, openSettings: noop, configure: noop, setFocusUntil: noop, setRoutine: noop,
    routineStart: noop, routineAllow: noop, routineDone: noop, routineStop: noop, routinePause: noop, routineResume: noop,
    routineState: () => JSON.stringify(state), routineDrain: () => '[]', listenerEnabled: () => true,
    addListener: () => ({ remove: noop }),
  };
  window.ExpoDomWebView = { expoModulesProxy: { DayframeFocusGuard: guard } };
})();`;

const SMALL = { width: 360, height: 760 };
const skip = (label) => [{ hold: { label } }, { wait: 700 }, { click: { text: '건너뛰기' } }, { wait: 700 }];
// A held list row is picked up to be moved; skipping it is a swipe action.
const swipeSkip = (label) => [{ drag: { label: label + ' 자세히 보기', dx: -200, release: true } }, { wait: 500 },
  // Every row keeps its own hidden action; the habit is the last one.
  { measure: page => page.getByLabel('건너뛰기', { exact: true }).last().click(), noSettle: true }, { wait: 700 }];
const weekday = today.dayOfWeek; // 1 = 월 … 7 = 일
const otherDays = [1, 2, 3, 4, 5, 6, 7].filter((day) => day !== weekday).slice(0, 2);
const stretching = '00000000-0000-4000-8005-000000000002';
const onToday = {
  [ids.weeklyHabit]: { emoji: '🛏️', weekdays: [weekday] },
  [stretching]: { weekdays: [otherDays[0], weekday] },
};
const launcherStorage = storage({ [ids.weeklyHabit]: { emoji: '🛏️', after: 'wake', minutes: 10 } });
const offToday = { [ids.weeklyHabit]: { emoji: '🛏️', weekdays: otherDays } };

export default [
  { name: 'today-list', path: '/', storage: storage() },
  { name: 'today-list-skipped', path: '/', storage: storage(), steps: swipeSkip('이불 빨래') },
  { name: 'today-list-skip-undone', path: '/', storage: storage(), steps: [...swipeSkip('이불 빨래'), { click: { text: '실행 취소' } }, { wait: 700 }] },
  { name: 'today-list-360', path: '/', storage: storage(), viewport: SMALL, initScript: routine(true) },
  { name: 'today-list-360-skipped', path: '/', storage: storage(), viewport: SMALL, steps: [{ scroll: 600 }, { wait: 300 }, ...swipeSkip('이불 빨래')] },
  { name: 'today-circles', path: '/', storage: storage({}, JSON.stringify({ todayHabitsPosition: 'top' })) },
  { name: 'today-circles-skipped', path: '/', storage: storage({}, JSON.stringify({ todayHabitsPosition: 'top' })), steps: skip('명상 10분 기록') },
  { name: 'habits-skipped', path: '/habits', storage: storage(), steps: [{ scroll: 900 }, { wait: 300 }],
    prepare: db => { db.habitLogs.push({ user_id: USER_ID, habit_id: ids.weeklyHabit, log_date: today.toString(), status: 'skipped', count: 0, created_at: new Date().toISOString() }); } },
  // Holding the check button opens its menu; the row is picked up from anywhere else on it.
  { name: 'habits-hold-check', path: '/habits', storage: storage(),
    steps: [{ drag: { label: '명상 10분 기록', steps: 0, hold: 900 } }, { expectText: '건너뛰기' }] },
  { name: 'routine-launcher-320', path: '/', storage: launcherStorage, viewport: { width: 320, height: 680 },
    initScript: routine(false, false) },
  { name: 'routine-chooser-360', path: '/', storage: launcherStorage, viewport: SMALL,
    initScript: routine(false, false), steps: [{ click: { label: '루틴 시작' } }] },
  { name: 'routine-paused-360', path: '/', storage: storage(), viewport: SMALL, initScript: routine(true) },
  { name: 'routine-running-360', path: '/', storage: storage(), viewport: SMALL, initScript: routine(false) },
  { name: 'routine-paused-412', path: '/', storage: storage(), initScript: routine(true) },
  // 요일 지정: the weekly habit set to today's weekday shows (with its days in the meta), and a daily one set to today and
  // another day; set to two other days, the weekly one is off today and listed apart on 습관.
  { name: 'today-weekday-on', path: '/', storage: storage(onToday), viewport: SMALL, steps: [{ scroll: 600 }, { wait: 300 }] },
  { name: 'today-weekday-off', path: '/', storage: storage(offToday), viewport: SMALL, steps: [{ scroll: 600 }, { wait: 300 }] },
  { name: 'habits-weekday-on', path: '/habits', storage: storage(onToday), viewport: SMALL },
  { name: 'habits-weekday-off', path: '/habits', storage: storage(offToday),
    steps: [{ click: { text: '오늘 쉬는 습관 1개' } }, { wait: 300 }, { expectText: '이불 빨래' }, { scroll: 1400 }, { wait: 300 }] },
  { name: 'habit-new-weekdays', path: '/habit/new', viewport: SMALL, steps: [{ click: { label: '추가 설정, 모든 날 · 언제든' } }, { click: { label: '할 날과 요일, 모든 날' } }, { scroll: 500 }, { wait: 300 }] },
  { name: 'habit-edit-weekdays', path: '/habit/' + ids.weeklyHabit + '?part=days', storage: storage({ [ids.weeklyHabit]: { emoji: '🛏️', weekdays: otherDays } }), viewport: SMALL, steps: [{ scroll: 700 }, { wait: 300 }] },
];
