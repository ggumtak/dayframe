// 할 일's ⋯ and 하루 한눈에: how much each asks at once, and where every row that left ⋯ now lives. Light, and with --dark:
//   node scripts/preview/run.mjs --shots scripts/preview/today-menu-shots.mjs --out <dir> [--dark]
import assert from 'node:assert/strict';

import { title as feedbackTitle, todayTitle } from '../../src/features/planning/feedbackCopy.ts';
import { runCopy } from '../../src/features/taskRun/copy.ts';
import { ids, MORNING, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

const HOUR = 3600e3;
// The phone's routine runner, at rest, and one habit that runs as a routine: 루틴 시작 has something to start.
const guard = `(() => {
  const noop = () => {};
  const guard = {
    isEnabled: () => true, openSettings: noop, configure: noop, setFocusUntil: noop, setRoutine: noop,
    routineStart: noop, routineAllow: noop, routineDone: noop, routineStop: noop, routinePause: noop, routineResume: noop,
    routineState: () => JSON.stringify({ active: false }), routineDrain: () => '[]', listenerEnabled: () => true,
    addListener: () => ({ remove: noop }),
  };
  window.ExpoDomWebView = { expoModulesProxy: { DayframeFocusGuard: guard } };
})();`;
const base = {
  path: '/', now: MORNING, initScript: rpc + releases + guard,
  storage: {
    'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID,
    'dayframe-habit-meta-v1': JSON.stringify({ [ids.weeklyHabit]: { after: 'wake', minutes: 10, priority: 1 } }),
  },
};
const PICK = '하루의 다짐 정하기', FIRST = '팀 스탠드업';
const visible = (page, label) => page.getByLabel(label, { exact: typeof label === 'string' }).filter({ visible: true });
const named = (page, label) => visible(page, label).last();
const press = async (page, label) => { await named(page, label).click({ timeout: 4000 }); await page.waitForTimeout(450); };
const there = (page, label) => named(page, label).waitFor({ timeout: 4000 });
const gone = async (page, label) => assert.equal(await visible(page, label).count(), 0, label + ' is there');
const says = (page, text) => page.getByText(text, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 4000 });
const at = (page, path) => page.waitForFunction(p => location.pathname === p, path, { timeout: 4000 });
const home = async page => { await page.getByRole('tab', { name: '할 일' }).filter({ visible: true }).last().click({ timeout: 4000 }); await at(page, '/'); await page.waitForTimeout(500); };
const escape = async page => { await page.keyboard.press('Escape'); await page.waitForTimeout(450); };
const more = page => press(page, '더 보기');
const day = page => press(page, /^하루 한눈에, /);
const run = (...steps) => steps.map(measure => ({ measure }));

/** The open sheet: what can be pressed in it, whether each is large enough, and any word cut off or out of the screen. */
const sheet = async (page, most, large) => {
  const seen = await page.evaluate(() => {
    const root = [...document.querySelectorAll('[role=dialog],[aria-modal=true]')].at(-1) ?? document.body;
    const box = el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
    const shown = el => { const r = box(el); return r.w > 6 && r.h > 6 && !el.closest('[aria-hidden=true]'); };
    const items = [...root.querySelectorAll('button,[role=button],[role=radio],[role=tab]')].filter(shown)
      .map(el => ({ name: el.getAttribute('aria-label') || el.innerText.trim(), ...box(el) })).filter(item => item.name !== '닫기');
    const cut = [...root.querySelectorAll('*')].filter(el => !el.children.length && el.textContent.trim() && shown(el)
      && (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible'
        || box(el).x < -1 || box(el).x + box(el).w > innerWidth + 1)).map(el => el.textContent.trim());
    return { items, cut };
  });
  console.log('\n  in the sheet', seen.items.length, seen.items.map(item => item.name).join(' | '));
  assert.ok(seen.items.length >= 2 && seen.items.length <= most, 'asks too much: ' + seen.items.length);
  assert.deepEqual(seen.cut, []);
  for (const item of seen.items) assert.ok(item.h >= 43.5 && item.w >= 44, JSON.stringify(item));
  for (const name of ['검색', '설정']) assert.ok(!seen.items.some(item => item.name === name), name + ' has a door of its own');
  if (!large) for (const row of [/^(목록|시간표|우선순위표)$/, /^(시간대|정렬|그룹),/]) {
    const tiles = seen.items.filter(item => row.test(item.name));
    assert.ok(new Set(tiles.map(item => Math.round(item.w))).size <= 1, 'unequal ' + JSON.stringify(tiles));
  }
  return seen.items.map(item => item.name);
};
/** 200% text as the phone tells it: the browser's app always hears 1, and draws the narrow layout only when told. */
const doubled = async page => {
  await page.route('**/*.js', async route => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, body: (await answer.text()).replaceAll('fontScale:1,', 'fontScale:2,') });
  });
  await page.reload();
  await page.waitForTimeout(1500);
};
const empty = db => { db.tasks = db.tasks.slice(8); db.completions = []; };
const evening = { now: MORNING + 9 * HOUR };

const shots = [
  { name: 'tm-menu', steps: [...run(more, page => sheet(page, 8)), { snap: 'rest' }, ...run(
    page => press(page, /^정렬, /), page => sheet(page, 12)), { snap: 'sort' }, ...run(
    page => press(page, '우선순위순'), page => there(page, '정렬, 우선순위순'),
    page => press(page, /^그룹, /), page => sheet(page, 12), page => gone(page, '추천순'),
    page => press(page, '목록별'), page => there(page, '그룹, 목록별')), { snap: 'group' }, ...run(
    page => press(page, /^정렬, /), page => press(page, '직접 정렬'), page => there(page, '그룹, 그룹 없음'),
    page => press(page, '기본 순서로 되돌리기'), page => says(page, '기본 순서로 되돌렸어요.'),
    more, page => there(page, '정렬, 일정순'),
    page => press(page, /^시간대, /), page => sheet(page, 12)), { snap: 'slot' }, ...run(
    page => press(page, /^저녁( \d+)?$/), page => says(page, '전체 보기'), page => gone(page, FIRST + ' 완료'),
    // 시간대 on: that part of the day alone, or the whole day.
    day, page => press(page, '남은 일 내일로'), page => there(page, /^저녁 \d+개만 내일로$/), page => there(page, /^하루 전체 \d+개 내일로$/)), { snap: 'slot-day' }] },
  { name: 'tm-views', steps: run(
    more, page => press(page, '우선순위표'), page => says(page, '나중에'),
    more, page => sheet(page, 6), page => gone(page, /^시간대, /), page => press(page, '시간표'), page => there(page, '목록 보기'),
    more, page => sheet(page, 6), page => there(page, runCopy.startRoutine), page => press(page, '목록'), page => there(page, runCopy.start)) },
  { name: 'tm-select', steps: run(
    more, page => press(page, '여러 개 선택'), more, page => there(page, '선택 취소'), escape,
    day, page => press(page, todayTitle), page => page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA', undefined, { timeout: 4000 })) },
  { name: 'tm-day', steps: [...run(day, page => sheet(page, 10), page => gone(page, '우선순위표')), { snap: 'open' }, ...run(
    page => press(page, '오늘 정리'), page => says(page, '여러 날로 나누기'), escape,
    // Its line stands on the tab until noon, so it is not here as well.
    day, async page => assert.equal(await visible(page, PICK).count(), 1), escape,
    day, page => press(page, '완료한 일 3개'), page => says(page, '완료한 일 3개'),
    day, page => press(page, /^남은 습관 5개 보기, .*이불/), page => at(page, '/habits'), home,
    day, page => press(page, /예정에서 보기$/), page => at(page, '/upcoming'), home,
    day, page => press(page, '일기에 남기기'), page => at(page, '/diary'))] },
  // Five for today and two overdue. Every one goes, and one press brings every one back.
  { name: 'tm-defer', steps: run(
    page => gone(page, /내일로$/), day, page => press(page, '남은 일 7개 내일로'), page => says(page, '할 일 7개를 내일로 옮겼어요.'),
    page => gone(page, FIRST + ' 완료'), page => press(page, '실행 취소'), page => there(page, FIRST + ' 완료')) },
  { name: 'tm-evening', ...evening, steps: [...run(async page => {
    await there(page, '남은 일 7개 내일로');
    await there(page, todayTitle);
    await gone(page, PICK);
    await named(page, todayTitle).scrollIntoViewIfNeeded();
  }), { snap: 'lines' }, ...run(page => press(page, '남은 일 7개 내일로'), page => says(page, '할 일 7개를 내일로 옮겼어요.'),
    page => press(page, '실행 취소'), page => there(page, '남은 일 7개 내일로'))] },
  // What was copied can be pasted while more rows are being picked, and the pick stays.
  { name: 'tm-paste-selecting', steps: [...run(
    more, page => press(page, '여러 개 선택'), page => page.getByText('우유랑 계란 사기', { exact: true }).last().click(), page => page.waitForTimeout(400),
    page => press(page, '더 많은 기능'), page => press(page, /^복사 · 복제/), page => press(page, /^할 일 복사/), page => page.waitForTimeout(600)), { snap: 'copied' }, ...run(
    async page => { if (!await visible(page, '더 많은 기능').count()) { await more(page); await press(page, '여러 개 선택'); await page.getByText('우유랑 계란 사기', { exact: true }).last().click(); await page.waitForTimeout(400); } },
    page => press(page, /붙여넣기/),
    page => page.waitForFunction(() => [...document.querySelectorAll('*')].filter(el => !el.children.length && el.textContent === '우유랑 계란 사기').length >= 2, undefined, { timeout: 4000 }),
    page => there(page, '더 많은 기능'))] },
  // A second tap finds the subtask in its parent's place. It must stay.
  { name: 'tm-evening-twice', ...evening, prepare: db => {
    const parent = db.tasks.find(task => task.title === '우유랑 계란 사기');
    db.tasks = [parent, { ...parent, id: '00000000-0000-4000-8000-00000000c41d', title: '계란만', parent_task_id: parent.id }];
    db.completions = [];
  }, steps: run(async page => {
    const line = named(page, '남은 일 1개 내일로');
    await line.click({ timeout: 4000 });
    await page.waitForTimeout(120);
    if (await visible(page, '남은 일 1개 내일로').count()) await named(page, '남은 일 1개 내일로').click({ timeout: 2000 });
    await page.waitForTimeout(600);
    await there(page, '계란만 완료');
    await gone(page, '우유랑 계란 사기 완료');
  }) },
  { name: 'tm-resolution', steps: run(page => press(page, PICK), page => there(page, '다짐 입력')) },
  { name: 'tm-resolution-later', now: MORNING + 3 * HOUR, steps: run(page => gone(page, PICK), day, page => press(page, PICK), page => there(page, '다짐 입력')) },
  { name: 'tm-routine', steps: run(page => press(page, runCopy.startRoutine), page => page.getByText(/루틴/).filter({ visible: true }).last().waitFor({ timeout: 4000 })).concat({ snap: 'open' }) },
  { name: 'tm-empty', prepare: empty, steps: [...run(
    page => says(page, '오늘 할 일이 없어요.'), page => there(page, runCopy.startRoutine), page => gone(page, runCopy.start)), { snap: 'tab' }, ...run(
    page => press(page, '오늘 정리'), page => says(page, '오늘 정리'), escape, day, page => sheet(page, 9))] },
  { name: 'tm-yesterday', steps: run(
    page => page.keyboard.press('ArrowLeft'), page => there(page, '오늘로 돌아가기'), day, page => there(page, '오늘 정리'),
    page => gone(page, /내일로$/), page => gone(page, PICK), page => gone(page, /^남은 습관/), page => press(page, feedbackTitle),
    page => page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA', undefined, { timeout: 4000 })) },
  { name: 'tm-tomorrow', steps: run(
    page => page.keyboard.press('ArrowRight'), page => there(page, '오늘로 돌아가기'), page => gone(page, runCopy.startRoutine),
    day, page => there(page, '오늘 정리'), page => gone(page, feedbackTitle), page => gone(page, '일기에 남기기')) },
];
const sizes = [[320, false], [320, true], [360, false], [412, true]].map(([width, large]) => ({
  name: 'tm-' + width + (large ? '-large' : ''), viewport: { width, height: 800 }, initScript: base.initScript + (large ? largeText : ''),
  steps: [...run(...(large ? [doubled] : []), async page => {
    await there(page, runCopy.startRoutine);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }), { snap: 'tab' }, ...run(more, page => press(page, /^정렬, /), page => sheet(page, 12, large)), { snap: 'menu' }, ...run(escape, day, page => sheet(page, 12, large)), { snap: 'day' }],
}));
export default [...shots, ...sizes,
  { name: 'tm-tablet', viewport: { width: 1280, height: 800 }, steps: [...run(more, page => sheet(page, 8), page => gone(page, '시간표')), { snap: 'menu' }, ...run(escape, day), { snap: 'day' }] },
].map(shot => ({ ...base, ...shot }));
