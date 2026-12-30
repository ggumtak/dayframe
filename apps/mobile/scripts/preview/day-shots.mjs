// 할 일 as a per-date view: today, tomorrow (habits shown, not checked in), yesterday (checked in after the fact), the
// date picker, 360 dp, the calendar of 출근 / 쉬는 날, the 습관 tab's view filter and its settings. Light and --dark:
//   node scripts/preview/run.mjs --shots scripts/preview/day-shots.mjs --out <dir> [--dark]
import { Temporal } from '@js-temporal/polyfill';

import assert from 'node:assert/strict';

import { ids, TIME_ZONE, USER_ID } from './fixtures.mjs';
import { largeText, offline, releases } from './record-preview.mjs';

const today = Temporal.Now.plainDateISO(TIME_ZONE);
const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일'];
const spoken = (date) => `${date.month}월 ${date.day}일 ${WEEKDAYS[date.dayOfWeek - 1]}요일`;
const titleLabel = `할 일, 오늘, ${spoken(today)}`;
const storage = {
  'account-sync/mirror-owner': USER_ID,
  'dayframe-personal-prefs-v1': JSON.stringify({ todayHabitsPosition: 'list' }),
};
const swipe = (dx) => ({ drag: { label: titleLabel, dx, dy: 0, steps: 10, release: true } });
const again = '저녁 운동 30분';
const SMALL = { width: 360, height: 760 };

// 하루 유형 정리: usage, duplicates, an orphaned link, merge preview → atomic save → undo, a refused stale preview,
// zero-use deletion, offline inspection and hidden built-in restoration. Synthetic records only.
//   node scripts/preview/run.mjs --shots scripts/preview/day-shots.mjs --only day-cleanup-list,day-cleanup-merge
const kinds = {
  kinds: { [today.add({ days: 2 }).toString()]: 'c_a' }, auto: [], week: { 6: 'c_a' },
  custom: [{ id: 'c_a', label: '주말' }, { id: 'c_b', label: '주말'.normalize('NFD') }, { id: 'c_n', label: '야간' }],
};
const links = {
  [ids.detailHabit]: { days: ['c_a', 'work'] },
  [ids.weeklyHabit]: { days: 'c_b' },
  '00000000-0000-4000-8005-000000000003': { days: 'c_gone' },
};
const cleanupStorage = (calendar = kinds) => ({
  ...storage, 'dayframe-day-type-v1': JSON.stringify(calendar), 'dayframe-habit-meta-v1': JSON.stringify(links),
});
// Local fake of the record exchange and the atomic day-type RPC (compare-and-set over all three rows).
const dayRpc = `(() => {
  const fetch = window.fetch.bind(window), rows = new Map();
  window.__dayRows = rows;
  window.fetch = async (url, args) => {
    const name = String(url).split('/rpc/')[1];
    if (name === 'dayframe_exchange_records') {
      const {known, changes} = JSON.parse(args.body);
      for (const {key, revision, value} of changes) {
        if ((rows.get(key)?.revision ?? known[key] ?? 0) !== revision) continue;
        rows.set(key, {record_key:key, revision:revision+1, payload:value});
      }
      return Response.json([...rows.values()].filter(row => known[row.record_key] !== row.revision).slice(0,48));
    }
    if (name === 'dayframe_save_day_types') {
      const {updates} = JSON.parse(args.body);
      // Like production: the compare-and-set refusal raises sqlstate PT409, which PostgREST answers with HTTP 409.
      if (!updates.every(u => (rows.get(u.key)?.revision ?? 0) === u.revision)) {
        return Response.json({ code: 'PT409', message: 'Day assignments changed' }, { status: 409 });
      }
      for (const u of updates) rows.set(u.key, {record_key:u.key, revision:u.revision+1, payload:u.value});
      return Response.json(true);
    }
    return fetch(url, args);
  };
})();`;
const openManage = [{ click: { text: '하루 유형 관리' } }, { wait: 500 }];
const openRow = (pattern) => ({ measure: (page) => page.getByRole('button', { name: pattern }).last().click() });
const button = (name) => ({ measure: (page) => page.getByRole('button', { name, exact: true }).last().click() });
const cleanup = (name, steps, extra = {}) => ({
  name, path: '/settings/today', storage: cleanupStorage(), viewport: SMALL, initScript: dayRpc + releases, ...extra,
  steps: [...openManage, ...steps],
});
// The first load fails with no tasks saved here. Every layout says so once: a view that loads on its own must not
// mount and start it again. 다시 시도 then brings the tasks.
const failingTasks = `(() => {
  const fetch = window.fetch.bind(window);
  window.loads = 0;
  window.fetch = async (url, args) => {
    // The app reads the table first and asks the endpoint once that is refused.
    if (/\\/tasks_with_kind\\?.*completed_at=is\\.null/.test(String(url))) return Response.json({ message: 'x' }, { status: 400 });
    if (!/\\/tasks\\?.*state=open/.test(String(url)) || window.online) return fetch(url, args);
    window.loads++;
    return Response.json({ error: { code: 'BAD', message: 'x' } }, { status: 400 });
  };
})();`;
const failed = (name, view, viewport) => ({ name: 'day-failed-' + name, path: '/', viewport, initScript: failingTasks,
  storage: { ...storage, 'dayframe-today-view': view }, steps: [{ measure: async page => {
    await page.getByText('불러오지 못했어요.').first().waitFor({ timeout: 5000 });
    const before = await page.evaluate(() => window.loads);
    await page.waitForTimeout(1500);
    assert.equal(await page.evaluate(() => window.loads), before);
    assert.equal(await page.getByText('불러오지 못했어요.').filter({ visible: true }).count(), 1);
  }, noSettle: true }, { snap: 'error' }, { measure: async page => {
    await page.evaluate(() => { window.online = true; });
    await page.getByRole('button', { name: '다시 시도' }).first().click();
    await page.getByText('불러오지 못했어요.').first().waitFor({ state: 'detached', timeout: 5000 });
  }, noSettle: true }] });

export default [
  { name: 'day-today', path: '/', storage },
  // A repeat checked off, undone and checked off again leaves two records on the server: it was done once.
  { name: 'day-done-again', path: '/', storage: { 'account-sync/mirror-owner': USER_ID },
    prepare: (db) => {
      db.tasks = db.tasks.filter((task) => task.title === again);
      db.completions = [];
      db.habits = [];
    },
    steps: [{ measure: async (page) => {
      const press = (label) => page.getByLabel(label, { exact: true }).filter({ visible: true }).first().click({ timeout: 4000 });
      await press(again + ' 완료');
      await page.getByText('실행 취소').click({ timeout: 4000 });
      await page.waitForTimeout(1500);
      await press(again + ' 완료');
      await page.waitForTimeout(1500);
      await page.getByText('완료한 일 1개', { exact: true }).waitFor({ timeout: 4000 });
      await page.goto(new URL('/completed', page.url()).href);
      await page.getByText(again).first().waitFor({ timeout: 8000 });
      assert.equal(await page.getByText(again, { exact: true }).filter({ visible: true }).count(), 1);
    } }] },
  { name: 'day-tomorrow', path: '/', storage, steps: [swipe(-170), { wait: 600 }] },
  { name: 'day-yesterday', path: '/', storage, steps: [swipe(170), { wait: 600 }] },
  { name: 'day-picker', path: '/', storage, steps: [{ click: { label: `${spoken(today)}, 날짜 고르기` } }, { wait: 500 }] },
  { name: 'day-360', path: '/', storage, viewport: SMALL },
  failed('list', 'list', SMALL), failed('timeline', 'timeline', SMALL), failed('matrix', 'matrix', SMALL),
  failed('wide', 'list', { width: 1280, height: 800 }),
  { name: 'day-360-tomorrow', path: '/', storage, viewport: SMALL, steps: [swipe(-150), { wait: 600 }] },
  { name: 'day-kinds', path: '/', storage, steps: [{ hold: { label: '오늘은 출근하는 날' } }, { wait: 600 }] },
  { name: 'habits-filter-rest', path: '/habits', storage, steps: [{ click: { label: '습관 메뉴' } }, { wait: 450 }, { click: { label: '할 날 보기, 전체' } }, { click: { label: '쉬는 날 습관 보기' } }, { wait: 300 }, { expectText: "'쉬는 날' 습관을 보고 있어요." }] },
  { name: 'settings-today', path: '/settings/today', storage },
  cleanup('day-cleanup-list', [{ expectText: '이름이 같은 유형이 있어요. 하나로 합칠 수 있어요.' }, { expectText: '없는 유형에 연결된 습관' }]),
  cleanup('day-cleanup-panel', [openRow(/^주말, 습관 1개/), { wait: 300 }, { expectText: '연결된 습관' }]),
  cleanup('day-type-edit', [
    openRow(/^야간, 연결된 항목 없음/), { wait: 300 }, { snap: 'panel' },
    { fill: { label: '하루 유형 이름', value: '주말' } }, button('저장'), { wait: 200 },
    { expectText: '이미 있는 이름이에요. 다른 이름을 써 주세요.' }, { snap: 'taken' },
    { fill: { label: '하루 유형 이름', value: '야간 근무' } }, button('아이콘 moon'), button('저장'), { wait: 300 },
    button('위로 한 칸 옮기기'), { wait: 700 },
    { measure: async (page) => {
      const calendar = await page.evaluate(() => JSON.parse(localStorage.getItem('dayframe-day-type-v1')));
      assert.deepEqual(calendar.custom.map((c) => [c.id, c.label, c.icon]),
        [['c_a', '주말', undefined], ['c_n', '야간 근무', 'moon'], ['c_b', '주말'.normalize('NFD'), undefined]]);
      assert.deepEqual(calendar.week, { 6: 'c_a' });
    }, noSettle: true },
  ]),
  cleanup('day-cleanup-merge', [
    openRow(/^주말, 습관 1개/), { wait: 300 }, button('합치기 미리보기'), { wait: 800 },
    { expectText: '아래 내용대로 반영돼요. 습관 기록은 그대로 남고, 나중에 되돌릴 수 있어요.' }, { snap: 'preview' },
    button('합치기'), { wait: 900 }, { expectText: '마지막 정리 되돌리기' },
    { measure: async (page) => {
      const meta = await page.evaluate(() => window.__dayRows.get('dayframe-habit-meta-v1')?.payload);
      assert.deepEqual(meta[ids.detailHabit].days, ['c_b', 'work']);
      const calendar = await page.evaluate(() => window.__dayRows.get('dayframe-day-type-v1')?.payload);
      assert.deepEqual(calendar.custom.map((c) => c.id), ['c_b', 'c_n']);
      assert.equal(calendar.week[6], 'c_b');
    }, noSettle: true },
    { snap: 'merged' },
    button('마지막 정리 되돌리기'), { wait: 800 }, { expectText: '마지막 정리를 되돌릴까요?' }, { snap: 'undo-preview' },
    button('되돌리기'), { wait: 900 },
    { measure: async (page) => {
      const calendar = await page.evaluate(() => window.__dayRows.get('dayframe-day-type-v1')?.payload);
      assert.deepEqual(calendar.custom.map((c) => c.id), ['c_a', 'c_b', 'c_n']);
    }, noSettle: true },
  ]),
  cleanup('day-cleanup-stale', [
    openRow(/^주말, 습관 1개/), { wait: 300 }, button('합치기 미리보기'), { wait: 800 },
    // Another device commits first: the previewed revision is gone.
    { measure: (page) => page.evaluate(() => {
      const row = window.__dayRows.get('dayframe-day-type-v1');
      window.__dayRows.set(row.record_key, { ...row, revision: row.revision + 1 });
    }), noSettle: true },
    button('합치기'), { wait: 900 }, { expectText: '그사이 내용이 바뀌었어요. 다시 확인해 주세요.' },
  ]),
  cleanup('day-cleanup-delete', [
    openRow(/^야간, 연결된 항목 없음/), { wait: 300 }, button('삭제 미리보기'), { wait: 800 },
    { expectText: '‘야간’ 유형을 삭제할까요?' }, { snap: 'preview' }, button('삭제'), { wait: 900 },
    { measure: async (page) => assert.equal(await page.getByRole('button', { name: /^야간, / }).count(), 0), noSettle: true },
  ]),
  cleanup('day-cleanup-offline', [openRow(/^주말, /), { wait: 300 },
    { expectText: '오프라인이에요. 연결되면 합치거나 삭제할 수 있어요.' }], { initScript: offline + releases }),
  cleanup('day-cleanup-restore', [{ click: { label: '쉬는 날 다시 추가' } }, { wait: 400 }, { rejectText: '쉬는 날 다시 추가' }],
    { storage: cleanupStorage({ ...kinds, hiddenBuiltins: ['rest'] }) }),
  cleanup('day-type-edit-320-large', [openRow(/^야간, 연결된 항목 없음/), { wait: 300 }],
    { viewport: { width: 320, height: 680 }, initScript: dayRpc + releases + largeText }),
  cleanup('day-cleanup-320-large', [openRow(/^주말, 습관 1개/), { wait: 300 }],
    { viewport: { width: 320, height: 680 }, initScript: dayRpc + releases + largeText }),
];
