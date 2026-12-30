import assert from 'node:assert/strict';
import { CHECK_ONLY_TAG } from '../../../../packages/shared/taskKind.ts';
import { appLinkCopy as copy } from '../../src/features/appLink/copy.ts';
import { createFixtures, ids, MORNING, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

// Stands in for the Android modules: the installed apps, what 집중 앱 차단 was told, and which apps were opened when.
const phone = `(() => {
  const calls = window.phoneCalls = [];
  const installed = [['com.ridi.books', '리디북스'], ['com.duolingo', '듀오링고'], ['com.samsung.notes', '삼성 노트'], ['com.google.android.youtube', '유튜브']];
  const guard = { isEnabled: () => true, openSettings() {}, setRoutine() {}, listApps: () => installed.map(([p, label]) => ({ package: p, label })),
    configure: apps => { calls.push('block ' + apps.join(',')); }, setFocusUntil: at => { calls.push(at ? 'focus on' : 'focus off'); } };
  window.ExpoDomWebView = { expoModulesProxy: { DayframeFocusGuard: guard } };
  Object.defineProperty(Object.prototype, 'openApplication', { writable: true, configurable: true, value: app => {
    if (!installed.some(([p]) => p === app)) throw new Error('not installed');
    calls.push('open ' + app);
  } });
})();`;

const tasks = createFixtures().tasks.slice(2, 6);
const [check, focus, plain, gone] = tasks;
const habit = ids.detailHabit;
const tube = { app: 'com.google.android.youtube', appLabel: '유튜브' };
const ridi = { app: 'com.ridi.books', appLabel: '리디북스' };
const storage = { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID,
  // Kept under its owner (features/sync/storage.ts).
  ['account-sync/local/' + USER_ID + '/dayframe-task-apps-v1']: JSON.stringify({ [check.id]: { app: 'com.samsung.notes', appLabel: '삼성 노트' }, [focus.id]: tube,
    [gone.id]: { app: 'com.gone', appLabel: '지운 앱' } }),
  'dayframe-habit-meta-v1': JSON.stringify({ [habit]: { ...ridi, minutes: 20 } }),
  'dayframe-focus-guard-v1': JSON.stringify({ apps: ['com.instagram.android', tube.app], scopes: ['pomodoro'] }) };
const tag = '00000000-0000-4000-8006-000000000097';
const prepare = db => {
  db.focusSessions = [];
  db.tasks = db.tasks.slice(2, 6);
  db.tags.push({ ...db.tags[0], id: tag, name: CHECK_ONLY_TAG });
  db.taskTags = [{ user_id: USER_ID, tag_id: tag, task_id: check.id }];
  const soon = new Date(MORNING + 600_000).toISOString();
  const titles = ['장보기 목록 확인', '일본어 강의 한 편 보고 단어 정리하기', '발표 준비', '일본어 단어'];
  db.tasks.forEach((task, i) => Object.assign(task, { title: titles[i], parent_task_id: null, recurrence_rule: null, due_at: soon, all_day: i > 1 }));
};
const base = { now: MORNING, path: '/', storage, prepare, initScript: rpc + releases + phone, viewport: { width: 360, height: 780 } };
const tap = label => ({ click: { label } });
const calls = check => ({ measure: async page => {
  const log = await page.evaluate(() => window.phoneCalls);
  try { check(log); } catch (error) { throw new Error(log.join(' | ') + ' : ' + error.message); }
} });
const less = 'block com.instagram.android', both = less + ',' + tube.app, open = 'open ' + tube.app;

const cases = [
  { name: 'today', steps: [{ measure: async page => {
    for (const label of [copy.openLabel('유튜브'), copy.openLabel('삼성 노트')]) {
      const box = await page.getByLabel(label, { exact: true }).first().boundingBox();
      assert.ok(box.width >= 48 && box.height >= 48, label + ' ' + JSON.stringify(box));
    }
  } }] },
  // The guard is told before the app opens, and gets the whole list back on return.
  { name: 'button', steps: [tap(copy.openLabel('유튜브')), calls(log => {
    assert.equal(log.at(-1), open);
    assert.equal(log.at(-2), less);
    assert.ok(!log.includes('focus on'));
  })] },
  { name: 'start', steps: [tap('일본어 강의 한 편 보고 단어 정리하기 집중 시작'), { wait: 600 }, calls(log => {
    assert.equal(log.filter(line => line === open).length, 1);
    assert.ok(log.indexOf('focus on') >= 0 && log.indexOf('focus on') < log.indexOf(open), log.join(' | '));
    assert.equal(log.filter(line => line.startsWith('block')).at(-1), less);
  })] },
  { name: 'start-missing', steps: [tap('일본어 단어 집중 시작'), { wait: 300, noSettle: true }, { expectText: copy.missing('지운 앱') }, calls(log => {
    assert.ok(log.includes('focus on'));
    assert.equal(log.filter(line => line.startsWith('block')).at(-1), both);
    assert.ok(!log.some(line => line.startsWith('open')));
  })] },
  { name: 'start-plain', steps: [tap('발표 준비 집중 시작'), { wait: 600 }, calls(log => assert.ok(!log.some(line => line.startsWith('open'))))] },
  { name: 'detail', path: '/task/' + focus.id, steps: [{ expectText: copy.link }] },
  { name: 'detail-check', path: '/task/' + check.id, steps: [{ expectText: copy.link }, { rejectText: copy.onStart }] },
  { name: 'detail-none', path: '/task/' + plain.id, steps: [tap('추가 설정'), { wait: 300 }, tap(`${copy.link}, ${copy.none}`), { wait: 400 }, { snap: 'picker' },
    { click: { text: '듀오링고' } }, { wait: 400 }, { expectText: copy.open('듀오링고') }] },
  // A long press on Today selects the row; the task menu opens from the keyboard (m) or on screens without selection.
  { name: 'menu', steps: [{ press: 'j' }, { press: 'j' }, { press: 'm' }, { wait: 500 }, { expectText: copy.open('유튜브') }, { snap: 'menu' }] },
  // Habits mixed into Today's list: the app's button sits beside the habit's own ▶.
  { name: 'today-list', storage: { ...storage, 'dayframe-personal-prefs-v1': JSON.stringify({ todayHabitsPosition: 'list' }) },
    steps: [{ measure: page => page.getByLabel(copy.openLabel('리디북스'), { exact: true }).first().scrollIntoViewIfNeeded() }] },
  { name: 'habits', path: '/habits' },
  { name: 'habit-detail', path: '/habit/' + habit, steps: [{ measure: page => page.getByText(copy.open('리디북스'), { exact: true }).first().scrollIntoViewIfNeeded() }] },
];
export default [360, 320].flatMap(width => cases.map(shot => ({ ...base, ...shot, name: 'app-' + shot.name + '-' + width,
  viewport: { width, height: 780 }, initScript: base.initScript + (width === 320 ? largeText : '') })));
