// 할 일: every way through the screen, tapped. Counts, sizes and touch targets of the first view, and where the
// controls that left it now live. Run light and with --dark:
//   node scripts/preview/run.mjs --shots scripts/preview/calm-today-shots.mjs --out <dir> [--dark]
import assert from 'node:assert/strict';

import { todayTitle } from '../../src/features/planning/feedbackCopy.ts';
import { runCopy } from '../../src/features/taskRun/copy.ts';
import { priorityMark, taskA11yLabel } from '../../src/features/tasks/priority.ts';
import { colorsFor, priorityTone } from '../../src/theme/tokens.ts';
import { createFixtures, MORNING, USER_ID } from './fixtures.mjs';
import { largeText, phoneSizes, pickSlot, releases, rpc } from './record-preview.mjs';

const base = {
  path: '/', now: MORNING, initScript: rpc + releases,
  storage: { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID },
};
const FIRST = '팀 스탠드업', OTHER = '우유랑 계란 사기';
const open = createFixtures().tasks.filter((_, i) => [2, 3, 4, 5, 7].includes(i));
const { habits, habitLogs } = createFixtures();
const TODAY = new Date(MORNING + 9 * 3600e3).toISOString().slice(0, 10);
const doneHabits = habits.filter(habit => habitLogs.some(log => log.habit_id === habit.id && log.log_date === TODAY && log.status === 'completed'));
const FIXED = ['서랍 열기', '더 보기', '할 일 빠른 추가', '시간표 보기', runCopy.start, runCopy.startRoutine];

const named = (page, label) => page.getByLabel(label, { exact: true }).filter({ visible: true }).last();
const press = async (page, label) => { await named(page, label).click({ timeout: 4000 }); await page.waitForTimeout(450); };
const says = (page, text) => page.getByText(text, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 4000 });
/** An open task in the list. Its checkbox names it whatever priority mark stands before the title. */
const row = (page, title) => named(page, title + ' 완료').waitFor({ timeout: 4000 });
const gone = async (page, label) => assert.equal(await page.getByLabel(label, { exact: true }).filter({ visible: true }).count(), 0, label + ' is still there');
const menu = async (page, label) => {
  await press(page, '더 보기');
  // A row reads its detail and count along with its name.
  await page.getByLabel(label).filter({ visible: true }).last().click({ timeout: 4000 });
  await page.waitForTimeout(500);
};
/** 하루 한눈에, from the day's count, and one of the things in it. */
const dayPanel = async (page, label) => {
  await page.getByLabel(/^하루 한눈에/).filter({ visible: true }).last().click({ timeout: 4000 });
  await page.waitForTimeout(500);
  if (label) await press(page, label);
};
const at = (page, path) => page.waitForFunction(p => location.pathname === p, path, { timeout: 4000 });
const allHabits = async page => {
  for (const habit of doneHabits) await page.getByText(habit.name, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 4000 });
};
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
  const fixed = presses.filter(p => FIXED.includes(p.name) || /^(메뉴|날짜|AI 비서 에일리)|쉬는 날|출근|지난 할 일|서랍|고르기|^하루 한눈에/.test(p.name));
  console.log('\n  pressables', presses.length, 'fixed', fixed.length, 'sizes', Object.keys(sizes).join(' '), '\n  ' + presses.map(p => p.name).join(' | '));
  assert.ok(presses.length <= 30, 'too many pressables: ' + presses.length);
  // ☰, 날짜, 하루 유형, 에일리, ⋯, 하루 한눈에, 지난 일, 시간표, + and 차례로 시작 with 루틴 시작 at its end.
  assert.ok(fixed.length <= 11, 'too many fixed controls: ' + fixed.length);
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
    async page => {
      const [post] = await Promise.all([
        page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/focus-sessions'), { timeout: 5000 }),
        press(page, title + ' 집중 시작'),
      ]);
      assert.equal(post.postDataJSON().task_id, open.find(task => task.title === title).id);
      await page.waitForTimeout(500);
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
    { click: { label: '지난 할 일 2개 펼치기' } }, { wait: 500 }, { snap: 'open' },
    { click: { label: '2개 모두 오늘로 옮기기' } }, { wait: 900 },
    ...run([page => gone(page, '지난 할 일 2개 접기'), page => gone(page, '지난 할 일 2개 펼치기'),
      page => row(page, '분기 보고서 초안 제출'), page => row(page, '치과 예약 전화하기')]),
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
  // The whole 습관 tab, finished habits too.
  { name: 'calm-habits', steps: run([page => press(page, '습관 5개 남음'), page => at(page, '/habits'),
    allHabits,
  ]) },
  // Asked for once, focused once: coming back from the timetable leaves the keyboard alone.
  { name: 'calm-feedback-focus', steps: run([
    page => dayPanel(page, todayTitle),
    page => page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA', undefined, { timeout: 4000 }),
    page => page.evaluate(() => document.activeElement.blur()),
    page => press(page, '시간표 보기'), page => press(page, '목록 보기'), page => page.waitForTimeout(700),
    async page => assert.notEqual(await page.evaluate(() => document.activeElement?.tagName), 'TEXTAREA'),
  ]) },
  { name: 'calm-feedback', steps: run([
    page => gone(page, todayTitle),
    page => dayPanel(page, todayTitle),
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
    page => menu(page, /^우선순위표/), page => says(page, '나중에'), page => press(page, '목록 보기'),
    page => dayPanel(page), page => says(page, '7개 남음'), page => page.keyboard.press('Escape'), page => page.waitForTimeout(400),
    page => pickSlot('저녁')(page), page => row(page, '저녁 운동 30분'),
    page => gone(page, FIRST + ' 완료'),
  ]), { snap: 'evening' }, ...run([
    page => page.getByText('전체 보기', { exact: true }).filter({ visible: true }).first().click(), page => row(page, FIRST),
  ])] },
  // The connection goes, a task is checked, the app is closed and opened: still checked, and sent once it is back.
  { name: 'calm-offline', steps: run([
    async page => {
      const cut = route => route.abort('internetdisconnected');
      await page.addInitScript(() => {
        if (localStorage.getItem('preview-offline')) Object.defineProperty(navigator, 'onLine', { get: () => false });
      });
      await page.route('**/preview-backend.invalid/**', cut);
      await page.evaluate(() => {
        localStorage.setItem('preview-offline', '1');
        Object.defineProperty(navigator, 'onLine', { get: () => false });
        window.dispatchEvent(new Event('offline'));
      });
      await press(page, OTHER + ' 완료');
      await says(page, '4/10 완료');
      await page.waitForTimeout(1200);
      await page.reload();
      // Finished tasks are not kept on the device, so without a connection only the queue tells of the check.
      await page.getByText('대기 1개').filter({ visible: true }).first().waitFor({ timeout: 6000 });
      await row(page, FIRST);
      await gone(page, OTHER + ' 완료');
      await page.unroute('**/preview-backend.invalid/**', cut);
      await page.evaluate(() => localStorage.removeItem('preview-offline'));
      const sent = page.waitForRequest(request => request.method() !== 'GET' && request.url().includes(open.find(task => task.title === OTHER).id), { timeout: 15_000 });
      await page.reload();
      await sent;
      await page.waitForTimeout(1500);
      await says(page, '4/10 완료');
      await gone(page, OTHER + ' 완료');
    },
  ]) },
];

const dayOnly = db => { db.tasks = db.tasks.slice(8); db.completions = []; db.habits = []; };
// Give four existing sample titles the same date and no repeat, so both screens show the same rows.
const priorities = [open[0], open[1], open[4], open[2]].map(({ title, id }, i) => ({ title, id, priority: i + 1 }));
const priorityDay = db => {
  db.tasks = priorities.map(task => ({ ...db.tasks[7], ...task, position: task.priority }));
  db.taskTags = []; db.completions = []; db.habits = []; db.habitLogs = [];
};
const rgb = hex => 'rgb(' + hex.slice(1).match(/../g).map(pair => parseInt(pair, 16)).join(', ') + ')';
const palette = async page => colorsFor(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches), 'blue');
const priorityRows = async (page, scale) => {
  const colors = await palette(page);
  const rows = [];
  for (const { title, priority } of priorities) {
    await row(page, title);
    const info = await named(page, title + ' 완료').evaluate((box, title) => {
      const body = box.closest('[role=button]');
      const name = [...body.querySelectorAll('[dir]')].find(el => el.textContent.endsWith(title));
      const mark = name.querySelector('span'), style = getComputedStyle(name);
      return {
        label: body.getAttribute('aria-label'), size: parseFloat(style.fontSize),
        wrapped: name.clientHeight > parseFloat(style.lineHeight) + 1,
        fits: name.scrollWidth <= name.clientWidth + 1 && name.scrollHeight <= name.clientHeight + 1,
        ink: [mark?.textContent.trim() ?? '', mark && getComputedStyle(mark).color, getComputedStyle(box.firstElementChild).borderTopColor, style.color],
      };
    }, title);
    const tone = priorityTone(colors, priority);
    assert.ok(info.label.startsWith(taskA11yLabel(title, priority)) && info.fits && Math.abs(info.size - 16 * scale) < 0.1, JSON.stringify(info));
    if (priority === 2 && scale === 2) assert.ok(info.wrapped, title);
    assert.deepEqual(info.ink, [priorityMark(priority), priority === 4 ? null : rgb(tone.text), rgb(tone.mark), rgb(colors.text)], title);
    rows.push(info.ink);
  }
  return rows;
};
const completedPriority = async page => {
  const before = await priorityRows(page, 1);
  await press(page, FIRST + ' 완료');
  await page.getByLabel(/완료한 일 1개 펼치기$/).click({ timeout: 5000 });
  const faint = rgb((await palette(page)).textFaint);
  const box = named(page, FIRST + ' 완료 취소');
  assert.equal(await box.getAttribute('aria-checked'), 'true');
  assert.equal(await box.evaluate(el => getComputedStyle(el.firstElementChild).backgroundColor), faint);
  const title = named(page, FIRST + ' 완료 상세 보기').getByText(FIRST, { exact: true });
  assert.deepEqual(await title.evaluate(el => [getComputedStyle(el).color, getComputedStyle(el).textDecorationLine]), [faint, 'line-through']);
  await press(page, FIRST + ' 완료 취소');
  assert.deepEqual(await priorityRows(page, 1), before);
};
export default [
  ...day.map(shot => ({ ...base, ...shot })),
  { ...base, name: 'calm-priority-done', prepare: priorityDay, steps: run([completedPriority]) },
  ...phoneSizes.map(({ suffix, viewport, scale, text, steps }) => {
    let today;
    return { ...base, name: 'calm-priority-' + suffix, viewport, prepare: priorityDay, initScript: base.initScript + text,
      steps: [...steps, { measure: async page => { today = await priorityRows(page, scale); } }, { snap: 'today' },
        { measure: page => page.goto(new URL('/upcoming', page.url()).href) },
        { measure: async page => assert.deepEqual(await priorityRows(page, scale), today) }] };
  }),
  { ...base, name: 'calm-empty', prepare: dayOnly, steps: run([page => says(page, '오늘 할 일이 없어요.'), page => gone(page, runCopy.start), calm]) },
  ...[[320, true], [320, false], [360, false]].map(([width, large]) => ({
    ...base, name: 'calm-' + width + (large ? '-large' : ''), viewport: { width, height: 800 },
    initScript: base.initScript + (large ? largeText : ''), steps: run([
      async page => assert.deepEqual((await view(page)).wide, []),
      page => press(page, FIRST + ' 완료'), page => press(page, '실행 취소'),
    ]),
  })),
];
