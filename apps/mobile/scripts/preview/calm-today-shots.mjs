// 할 일: every way through the screen, tapped. Counts, sizes and touch targets of the first view, and where the
// controls that left it now live. Run light and with --dark:
//   node scripts/preview/run.mjs --shots scripts/preview/calm-today-shots.mjs --out <dir> [--dark]
import assert from 'node:assert/strict';

import { todayTitle } from '../../src/features/planning/feedbackCopy.ts';
import { runCopy } from '../../src/features/taskRun/copy.ts';
import { createFixtures, MORNING, USER_ID } from './fixtures.mjs';
import { largeText, pickSlot, releases, rpc } from './record-preview.mjs';

const base = {
  path: '/', now: MORNING, initScript: rpc + releases,
  storage: { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID },
};
const FIRST = '팀 스탠드업', OTHER = '우유랑 계란 사기';
const open = createFixtures().tasks.slice(2, 7);
const FIXED = ['서랍 열기', '더 보기', '할 일 빠른 추가', '시간표 보기', runCopy.start];

const named = (page, label) => page.getByLabel(label, { exact: true }).filter({ visible: true }).last();
const press = async (page, label) => { await named(page, label).click({ timeout: 4000 }); await page.waitForTimeout(450); };
const says = (page, text) => page.getByText(text, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 4000 });
const gone = async (page, label) => assert.equal(await page.getByLabel(label, { exact: true }).filter({ visible: true }).count(), 0, label + ' is still there');
const menu = async (page, label) => {
  await press(page, '더 보기');
  // A row reads its detail and count along with its name.
  await page.getByRole('button', { name: label }).filter({ visible: true }).last().click({ timeout: 4000 });
  await page.waitForTimeout(500);
};
const at = (page, path) => page.waitForFunction(p => location.pathname === p, path, { timeout: 4000 });
const tab = async (page, name) => { await page.getByRole('tab', { name }).filter({ visible: true }).last().click({ timeout: 4000 }); await page.waitForTimeout(500); };
const run = steps => steps.map(measure => ({ measure }));

/** What can be pressed on screen (without the tab bar), the sizes of its text and whatever sticks out of the page. */
const view = page => page.evaluate(() => {
  const inside = el => {
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6 || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return false;
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity === 0) return false;
    }
    const hit = document.elementFromPoint(Math.min(Math.max(r.x + r.width / 2, 1), innerWidth - 1), Math.min(Math.max(r.y + r.height / 2, 1), innerHeight - 1));
    return !!hit && (el.contains(hit) || hit.contains(el));
  };
  const outside = el => !el.closest('[role=tablist]');
  const presses = [...document.querySelectorAll('a[href],button,[role=button],[role=checkbox],[role=tab],[role=switch],[tabindex="0"]')]
    .filter(el => !el.closest('[aria-hidden=true]') && outside(el) && inside(el)).map(el => {
      const r = el.getBoundingClientRect();
      return { name: el.getAttribute('aria-label') || el.innerText.trim(), x: r.x, y: r.y, w: r.width, h: r.height };
    });
  const sizes = {}, wide = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const el = n.parentElement;
    if (!n.nodeValue.trim() || /feather|icon/i.test(getComputedStyle(el).fontFamily) || !outside(el) || !inside(el)) continue;
    sizes[getComputedStyle(el).fontSize] = n.nodeValue.trim();
    const r = el.getBoundingClientRect();
    if (r.right > innerWidth + 1 || r.left < -1) wide.push(n.nodeValue.trim());
  }
  return { presses, sizes, wide };
});

const calm = async page => {
  const { presses, sizes, wide } = await view(page);
  const fixed = presses.filter(p => FIXED.includes(p.name) || /^(메뉴|날짜|에일리)|쉬는 날|출근|기한 지난|서랍|고르기/.test(p.name));
  console.log('\n  pressables', presses.length, 'fixed', fixed.length, 'sizes', Object.keys(sizes).join(' '), '\n  ' + presses.map(p => p.name).join(' | '));
  assert.ok(presses.length <= 30, 'too many pressables: ' + presses.length);
  // ☰, 날짜, 하루 유형, 에일리, ⋯, 지난 일, 시간표, + and 위에서부터 시작.
  assert.ok(fixed.length <= 9, 'too many fixed controls: ' + fixed.length);
  assert.deepEqual(Object.keys(sizes).filter(size => !['20px', '16px', '13px'].includes(size)), [], JSON.stringify(sizes));
  assert.deepEqual(wide, []);
};
const starts = async page => {
  const { presses } = await view(page);
  const plays = presses.filter(p => p.name.endsWith(' 집중 시작'));
  assert.deepEqual(plays.map(p => p.name.replace(/ 집중 시작$/, '')).sort(), open.map(t => t.title).sort());
  for (const p of plays) assert.ok(p.w >= 48 && p.h >= 48, JSON.stringify(p));
  // One column: every button has its middle on the same line.
  assert.equal(new Set(plays.map(p => Math.round(p.x + p.w / 2))).size, 1, JSON.stringify(plays));
};
const savedRun = page => page.evaluate(() => JSON.parse(localStorage.getItem('dayframe-task-run-v1')));

const day = [
  { name: 'calm-day', steps: run([calm, starts]) },
  { name: 'calm-check', steps: run([
    page => press(page, FIRST + ' 완료'),
    page => says(page, '4/10 완료'),
    page => press(page, '실행 취소'),
    page => says(page, '3/10 완료'),
    page => named(page, FIRST + ' 완료').waitFor({ timeout: 3000 }),
  ]) },
  { name: 'calm-add', steps: [
    { click: { label: '할 일 빠른 추가' } }, { fill: { label: '할 일 입력', value: '화분에 물 주기' } }, { click: { label: '할 일 추가' } }, { wait: 700 },
    ...run([page => says(page, '화분에 물 주기'), page => says(page, '3/11 완료')]),
  ] },
  // Each row starts itself and nothing after it.
  ...[FIRST, OTHER].map((title, i) => ({ name: 'calm-start-' + i, steps: run([
    page => press(page, title + ' 집중 시작'),
    async page => {
      await page.getByText(title, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 4000 });
      await page.getByText('일시정지', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 4000 });
      assert.equal(await savedRun(page), null);
    },
  ]) })),
  { name: 'calm-start-all', steps: run([
    page => press(page, runCopy.start),
    async page => assert.deepEqual((await savedRun(page)).steps.map(step => step.id).sort(), open.map(task => task.id).sort()),
    page => gone(page, runCopy.start),
  ]) },
  { name: 'calm-start-detail', steps: run([
    page => page.getByText(OTHER, { exact: true }).first().click(),
    page => press(page, '집중 시작'),
    page => page.getByText('일시정지', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 4000 }),
  ]) },
  { name: 'calm-overdue', steps: [
    { click: { label: '기한 지난 할 일 2개 펼치기' } }, { wait: 500 }, { snap: 'open' },
    { click: { label: '2개 모두 오늘로 옮기기' } }, { wait: 900 },
    ...run([page => gone(page, '기한 지난 할 일 2개 접기'), page => gone(page, '기한 지난 할 일 2개 펼치기'),
      page => page.getByText('분기 보고서 초안 제출', { exact: true }).first().waitFor({ timeout: 3000 })]),
  ] },
  { name: 'calm-timetable', steps: [
    { click: { label: '시간표 보기' } }, { wait: 600 }, { snap: 'open' },
    ...run([page => gone(page, runCopy.start), page => press(page, '목록 보기'), page => named(page, runCopy.start).waitFor({ timeout: 3000 })]),
  ] },
  { name: 'calm-other-day', steps: run([
    page => page.getByLabel(/날짜/).filter({ visible: true }).first().click({ timeout: 4000 }),
    page => page.getByText('날짜 고르기', { exact: true }).first().waitFor({ timeout: 4000 }),
    page => page.keyboard.press('Escape'),
    page => page.keyboard.press('ArrowRight'),
    page => named(page, '오늘로 돌아가기').waitFor({ timeout: 4000 }),
  ]).concat({ snap: 'tomorrow' }, run([
    page => press(page, '오늘로 돌아가기'),
    page => named(page, runCopy.start).waitFor({ timeout: 4000 }),
  ])) },
  { name: 'calm-habits', steps: run([page => press(page, '습관 5개 남음'), page => at(page, '/habits')]) },
  { name: 'calm-feedback', steps: run([
    page => gone(page, todayTitle),
    page => menu(page, todayTitle),
    async page => {
      const field = page.locator('textarea').filter({ visible: true }).last();
      await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA', undefined, { timeout: 4000 });
      await field.fill('회의가 길어져서 오후 일이 밀렸다');
      await field.blur();
    },
    page => tab(page, '목록'), page => tab(page, '할 일'),
    async page => {
      await page.reload();
      await named(page, todayTitle).waitFor({ timeout: 10_000 });
      await says(page, '회의가 길어져서 오후 일이 밀렸다');
    },
  ]).concat({ snap: 'folded' }, run([
    page => press(page, todayTitle),
    async page => assert.equal(await page.locator('textarea').filter({ visible: true }).last().inputValue(), '회의가 길어져서 오후 일이 밀렸다'),
  ])) },
  { name: 'calm-menu', steps: [{ click: { label: '더 보기' } }, { wait: 500 }, { snap: 'open' }, { press: 'Escape' }, { wait: 400 }, ...run([
    page => menu(page, /^매트릭스/), page => says(page, '나중에'), page => press(page, '목록 보기'),
    page => menu(page, /^하루 한눈에/), page => says(page, '하루 한눈에'), page => page.keyboard.press('Escape'), page => page.waitForTimeout(400),
    page => pickSlot('저녁')(page), page => says(page, '저녁 운동 30분'),
    async page => assert.equal(await page.getByText(FIRST, { exact: true }).filter({ visible: true }).count(), 0),
  ]), { snap: 'evening' }, ...run([
    page => page.getByText('전체 보기', { exact: true }).filter({ visible: true }).first().click(), page => says(page, FIRST),
    page => menu(page, /^검색/), page => at(page, '/search'),
    page => page.goBack(), page => at(page, '/'), page => page.waitForTimeout(500),
    page => menu(page, /^설정/), page => at(page, '/settings'),
  ])] },
  // The connection goes, a task is checked, the app is closed and opened: still checked, and sent once it is back.
  { name: 'calm-offline', steps: run([
    async page => {
      const cut = route => route.abort('internetdisconnected');
      await page.route('**/preview-backend.invalid/**', cut);
      await press(page, OTHER + ' 완료');
      await says(page, '4/10 완료');
      await page.waitForTimeout(800);
      await page.reload();
      await says(page, '4/10 완료');
      await gone(page, OTHER + ' 완료');
      const sent = page.waitForRequest(request => request.method() !== 'GET' && request.method() !== 'OPTIONS' && request.url().includes('/tasks'), { timeout: 15_000 });
      await page.unroute('**/preview-backend.invalid/**', cut);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.reload();
      await sent;
      await says(page, '4/10 완료');
    },
  ]) },
];

const dayOnly = db => { db.tasks = db.tasks.slice(7); db.completions = []; db.habits = []; };
export default [
  ...day.map(shot => ({ ...base, ...shot })),
  { ...base, name: 'calm-empty', prepare: dayOnly, steps: run([page => says(page, '오늘 할 일 없음'), page => gone(page, runCopy.start), calm]) },
  ...[[320, true], [320, false], [360, false]].map(([width, large]) => ({
    ...base, name: 'calm-' + width + (large ? '-large' : ''), viewport: { width, height: 800 },
    initScript: base.initScript + (large ? largeText : ''), steps: run([
      async page => assert.deepEqual((await view(page)).wide, []),
      page => press(page, FIRST + ' 완료'), page => press(page, '실행 취소'),
    ]),
  })),
];
