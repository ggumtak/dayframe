// One task, the bar for the chosen ones and 일정 바꾸기: how much there is to choose from at rest, whether the buttons of a
// line are equal, and that what left a menu is reached in its new place. Run light and with --dark:
//   node scripts/preview/run.mjs --shots scripts/preview/task-calm-shots.mjs --out <dir> [--dark]
import assert from 'node:assert/strict';

import { createFixtures, MORNING, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

const base = {
  now: MORNING, initScript: rpc + releases, viewport: { width: 360, height: 780 },
  storage: { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID },
};
const { tasks } = createFixtures();
const [, , , REVIEW, , RUN, , MAIL] = tasks;
const detail = task => ({ ...base, path: '/task/' + task.id });
const today = { ...base, path: '/' };

const visible = locator => locator.filter({ visible: true }).last();
const named = (page, label) => visible(page.getByLabel(label, { exact: true }));
const press = async (page, label) => { await named(page, label).click({ timeout: 4000 }); await page.waitForTimeout(450); };
/** A row or tile reads its value along with its name. */
const tap = async (page, name) => { await visible(page.getByRole('button', { name })).click({ timeout: 4000 }); await page.waitForTimeout(450); };
const says = (page, text) => visible(page.getByText(text, { exact: true })).waitFor({ timeout: 4000 });
const reached = (page, name) => visible(page.getByRole('button', { name })).waitFor({ timeout: 4000 });
const run = (...steps) => steps.map(measure => ({ measure }));
const hold = task => ({ hold: { text: task.title } });

/** What can be pressed in the sheet that is up (or on the page), with its place, and any text cut or outside the screen. */
const look = (page, sheet = true) => page.evaluate(inSheet => {
  const shown = el => {
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6 || r.bottom <= 0 || r.top >= innerHeight) return false;
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity === 0) return false;
    }
    return true;
  };
  const dialogs = [...document.querySelectorAll('[role=dialog]')].filter(shown);
  const root = inSheet ? dialogs.at(-1) : document.body;
  const presses = [...root.querySelectorAll('button,[role=button],[role=radio],[role=checkbox],[role=switch],[role=tab]')].filter(shown).map(el => {
    const r = el.getBoundingClientRect();
    return { name: el.getAttribute('aria-label') || el.innerText.trim().replace(/\s+/g, ' '), x: r.x, y: r.y, w: r.width, h: r.height };
  });
  const wide = [...root.querySelectorAll('[dir],button,[role=button]')].filter(shown).filter(el => {
    const r = el.getBoundingClientRect();
    return r.right > innerWidth + 1 || r.left < -1;
  }).map(el => el.innerText.trim());
  return { presses, wide };
}, sheet);
/** Buttons on one line have one width and one height; lines below them line up. */
const equal = (presses, names) => {
  const found = names.map(name => presses.find(p => p.name === name) ?? presses.find(p => p.name.startsWith(name)) ?? assert.fail(name + ' is not there: ' + presses.map(p => p.name).join(' | ')));
  const near = (a, b) => Math.abs(a - b) <= 1.5;
  for (const a of found) {
    assert.ok(a.h >= 44 && a.w >= 44, a.name + ' is small: ' + a.w + '×' + a.h);
    assert.ok(near(a.w, found[0].w), names + ' widths ' + found.map(f => Math.round(f.w)));
    for (const b of found) if (near(a.y, b.y)) assert.ok(near(a.h, b.h), names + ' heights ' + found.map(f => Math.round(f.h)));
  }
  const lines = Map.groupBy(found, f => Math.round(f.y));
  assert.equal(new Set([...lines.values()].map(line => line.length)).size, 1, names + ' leave a hole');
};
const menu = (most, { tiles, sheet = true } = {}) => async page => {
  await page.waitForTimeout(300);
  const { presses, wide } = await look(page, sheet);
  console.log('\n  ' + presses.length + ': ' + presses.map(p => p.name).join(' | '));
  assert.ok(presses.length <= most, presses.length + ' to choose from, more than ' + most);
  assert.deepEqual(wide, []);
  if (tiles) equal(presses, tiles);
};
const absent = (...names) => async page => {
  const { presses } = await look(page);
  for (const name of names) assert.ok(!presses.some(p => p.name.startsWith(name)), name + ' is still there');
};

const DAYS = ['오늘', '내일', '주말', '다음 주'];
const BAR = ['완료', '일정', '우선순위', '옮기기', '더 많은 기능', '삭제'];
const ONE = ['완료', '날짜·시간', ...BAR.slice(2)];
const MARKS = ['오늘의 핵심', '오늘 저녁'];
const openDate = page => tap(page, /^일정 .* 바꾸기$/);
const pick = (task = REVIEW) => page => visible(page.getByRole('checkbox', { name: task.title })).click({ timeout: 4000 });
const bar = names => async page => { equal((await look(page, false)).presses, names); };

const TIME_FIELD = '시간 입력 (예: 17:30, 오후 5시 반, 정오)';
const fields = async page => { await press(page, '더 많은 기능'); await tap(page, /^할 일 수정/); };
const undo = page => page.getByText('실행 취소', { exact: true }).filter({ visible: true }).last().click({ timeout: 4000 });
/** What the server holds after the taps. */
let db;
const keep = next => { db = next; };
const until = async (page, check, what, ms = 5000) => {
  for (const end = Date.now() + ms; !check(); await page.waitForTimeout(100)) if (Date.now() > end) assert.fail(what());
};
const same = (a, b) => a === b || (typeof a === 'string' && typeof b === 'string' && a.includes('T') && Date.parse(a) === Date.parse(b));
const is = (task, field, value) => page => {
  const now = () => db.tasks.find(t => t.id === task.id)[field] ?? null;
  return until(page, () => same(now(), value), () => `${field} is ${now()}, not ${value}`);
};
const tagged = (page, task, name, there, ms) => until(page, () => {
  const tag = db.tags.find(t => t.name === name);
  return !!tag && db.taskTags.some(link => link.task_id === task.id && link.tag_id === tag.id) === there;
}, () => `${name} ${there ? 'is not on' : 'is still on'} the task`, ms);

const flows = [
  // One task.
  { ...detail(REVIEW), name: 'detail', steps: run(menu(19, { sheet: false }), page => reached(page, '집중 시작')) },
  { ...detail(REVIEW), name: 'detail-open', steps: run(page => press(page, '추가 설정'),
    page => reached(page, /^태그/), page => reached(page, /^소요 시간/), page => reached(page, /^먼저 끝낼 일/), page => reached(page, /^뽀모도로 계획/),
    page => says(page, '간단 체크')) },
  { ...detail(REVIEW), name: 'detail-open-reach', steps: run(page => press(page, '추가 설정'),
    async page => { await tap(page, /^태그/); await named(page, '새 태그 이름').waitFor(); await page.keyboard.press('Escape'); await page.waitForTimeout(450); },
    async page => { await tap(page, /^소요 시간, |^소요 시간 /); await named(page, '5분 줄이기').waitFor(); await page.keyboard.press('Escape'); await page.waitForTimeout(450); },
    page => tap(page, /^먼저 끝낼 일/)) },
  { ...detail(RUN), name: 'detail-repeat', steps: run(page => reached(page, '이번만 건너뛰기')) },
  { ...detail(RUN), prepare: keep, name: 'detail-skip-twice', steps: run(
    async page => {
      const skip = visible(page.getByRole('button', { name: '이번만 건너뛰기' }));
      await skip.click({ timeout: 4000 });
      await page.waitForTimeout(250);
      await skip.click({ timeout: 4000 });
      await page.waitForTimeout(800);
    },
    is(RUN, 'due_at', new Date(Date.parse(RUN.due_at) + 864e5).toISOString()), undo, is(RUN, 'due_at', RUN.due_at)) },
  { ...detail(REVIEW), name: 'detail-menu', steps: run(page => press(page, '더 보기'), menu(6, { tiles: MARKS }), page => reached(page, '할 일 삭제')) },
  { ...detail(REVIEW), name: 'detail-menu-copy', steps: run(page => press(page, '더 보기'), page => tap(page, '복사 · 복제'),
    async page => { for (const name of [/^할 일 복사/, '할 일 복제', '제목 복사', '체크리스트 복사', '체크리스트 템플릿으로 저장']) await reached(page, name); }) },
  { ...detail(REVIEW), name: 'detail-menu-back', steps: run(page => press(page, '더 보기'), page => tap(page, '복사 · 복제'),
    page => page.keyboard.press('Escape'), page => reached(page, '할 일 삭제')) },

  // The bar.
  { ...today, name: 'bar-one', steps: [hold(MAIL), ...run(bar(ONE))] },
  { ...today, name: 'bar-many', steps: [hold(MAIL), ...run(pick(), bar(BAR))] },
  { ...today, name: 'more-one', steps: [hold(MAIL), ...run(page => press(page, '더 많은 기능'), menu(7, { tiles: MARKS }),
    absent('태그', '반복', '소요 시간', 'AI로 쪼개기'))] },
  { ...today, name: 'more-one-fields', steps: [hold(MAIL), ...run(fields, ...['태그 수정, 없음', '소요 시간, 없음', '반복 설정, 없음', '하위 작업 추가']
    .map(name => page => reached(page, name)))] },
  // One selected task keeps what it had: an undo for each field, a tag made offline, and the whole quick add for a subtask.
  { ...today, prepare: keep, name: 'one-length', steps: [hold(MAIL), ...run(fields, page => tap(page, /^소요 시간/), page => tap(page, /^30분/),
    is(MAIL, 'duration_minutes', 30), undo, is(MAIL, 'duration_minutes', null))] },
  { ...today, prepare: keep, name: 'one-repeat', steps: [hold(RUN), ...run(fields, page => tap(page, /^반복 설정/), page => tap(page, '반복 없음'),
    is(RUN, 'recurrence_rule', null), undo, is(RUN, 'recurrence_rule', RUN.recurrence_rule))] },
  { ...today, prepare: keep, name: 'one-tag', steps: [hold(REVIEW), ...run(fields, page => tap(page, /^태그 수정/), page => tap(page, '집중'),
    page => tagged(page, REVIEW, '집중', false), undo, page => tagged(page, REVIEW, '집중', true))] },
  { ...today, prepare: keep, name: 'one-tag-offline', steps: [hold(MAIL), ...run(fields, page => tap(page, /^태그 수정/),
    async page => {
      await page.context().setOffline(true);
      await named(page, '새 태그 이름').fill('새벽');
      await tap(page, '추가');
      await page.waitForTimeout(800);
      assert.ok(!db.tags.some(tag => tag.name === '새벽'));
      await page.context().setOffline(false);
    }, page => tagged(page, MAIL, '새벽', true, 20000))] },
  { ...today, prepare: keep, name: 'one-subtask', steps: [hold(MAIL), ...run(fields, page => tap(page, '하위 작업 추가'), async page => {
    await named(page, '할 일 입력').fill('영수증 첨부하기');
    await page.waitForTimeout(400);
  })] },
  { ...today, name: 'more-repeat', steps: [hold(RUN), ...run(page => press(page, '더 많은 기능'), menu(8), page => reached(page, '이번만 건너뛰기'))] },
  { ...today, name: 'more-copy', steps: [hold(MAIL), ...run(page => press(page, '더 많은 기능'), page => tap(page, '복사 · 복제'),
    page => reached(page, /^할 일 복사/), page => reached(page, '할 일 복제'))] },
  { ...today, name: 'more-many', steps: [hold(MAIL), ...run(pick(), page => press(page, '더 많은 기능'), menu(7, { tiles: MARKS }))] },
  { ...today, name: 'more-many-fields', steps: [hold(MAIL), ...run(pick(), page => press(page, '더 많은 기능'), page => tap(page, /^할 일 2개 수정/),
    page => reached(page, '태그 수정'), page => reached(page, /^소요 시간/), page => reached(page, /^반복 설정/))] },
  { ...today, name: 'days-many', steps: [hold(MAIL), ...run(pick(), page => press(page, '일정'),
    async page => equal((await look(page)).presses, [...DAYS, '+1일 미루기', '날짜 없음']))] },
  { ...today, name: 'days-many-time', steps: [hold(MAIL), ...run(pick(), page => press(page, '일정'), page => tap(page, /^시간/), page => says(page, '종일'))] },

  // 일정 바꾸기.
  { ...detail(REVIEW), name: 'days', steps: run(openDate, async page => {
    equal((await look(page)).presses, DAYS);
    await visible(page.getByRole('button', { name: /^반복/ })).scrollIntoViewIfNeeded();
    equal((await look(page)).presses, ['시간', '반복']);
  }) },
  { ...detail(RUN), name: 'days-repeat', steps: run(openDate, page => says(page, '이번만')) },
  { ...detail(REVIEW), name: 'days-typed', steps: run(openDate, page => press(page, '직접 입력'),
    page => named(page, '일정 직접 입력').fill('내일 오후 4시'), page => page.waitForTimeout(300)) },
  { ...detail(REVIEW), name: 'days-typed-kept', steps: run(openDate, page => press(page, '직접 입력'),
    page => named(page, '일정 직접 입력').fill('내일 오후 4시'), page => press(page, '일정으로 돌아가기'), page => press(page, '직접 입력'),
    async page => assert.equal(await named(page, '일정 직접 입력').inputValue(), '내일 오후 4시')) },
  { ...detail(REVIEW), name: 'days-time', steps: run(openDate, page => tap(page, /^시간/), menu(20), page => reached(page, /^소요 시간/)) },
  { ...detail(REVIEW), name: 'days-time-length', steps: run(openDate, page => tap(page, /^시간/), page => tap(page, /^소요 시간/), page => press(page, '시간으로 돌아가기'),
    page => reached(page, '적용')) },
  // A time still being typed goes with the length; one that can't be read holds the pane.
  { ...detail(REVIEW), prepare: keep, name: 'days-typed-length', steps: run(openDate, page => tap(page, /^시간/), page => tap(page, /눌러서 시간 직접 입력$/),
    page => named(page, TIME_FIELD).fill('17:3x'), page => tap(page, /^소요 시간/), page => named(page, TIME_FIELD).waitFor(),
    page => named(page, TIME_FIELD).fill('17:30'), page => tap(page, /^소요 시간/), page => tap(page, /^30분/), page => tap(page, '적용'),
    is(REVIEW, 'duration_minutes', 30), is(REVIEW, 'due_at', new Date(Date.parse(REVIEW.due_at) + 3.5 * 3600e3).toISOString())) },
  { ...detail(REVIEW), prepare: keep, name: 'days-clear', steps: run(openDate, page => tap(page, /^시간/), page => tap(page, '시간 지우기'),
    is(REVIEW, 'all_day', true), undo, is(REVIEW, 'all_day', false), page => tap(page, /^시간/), page => tap(page, /^소요 시간/), page => tap(page, '소요 시간 지우기'),
    is(REVIEW, 'duration_minutes', null), undo, is(REVIEW, 'duration_minutes', REVIEW.duration_minutes)) },
  // Dragging the handle down closes the sheet from any pane.
  { ...detail(REVIEW), name: 'days-drag', steps: run(openDate, page => press(page, '직접 입력'), async page => {
    const box = await page.getByRole('dialog').last().getByText('직접 입력', { exact: true }).last().boundingBox();
    const x = 180, y = box.y - 34;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 10; i += 1) await page.mouse.move(x, y + 12 * i);
    await page.mouse.up();
    await page.waitForTimeout(700);
    assert.equal(await page.getByRole('dialog').count(), 0);
  }, openDate, page => reached(page, '직접 입력')) },
  // The ✕ marks left the rows: a time goes with 종일, a repeat with 반복 없음, a date with 날짜 없음.
  { ...detail(REVIEW), name: 'days-time-off', steps: run(openDate, page => tap(page, /^시간/), page => tap(page, '종일'), page => tap(page, '적용'),
    async page => { await page.waitForTimeout(500); assert.equal(await page.getByRole('button', { name: /^일정 .*오[전후].*바꾸기$/ }).filter({ visible: true }).count(), 0); }) },
  { ...detail(RUN), name: 'days-repeat-off', steps: run(openDate, page => tap(page, /^반복/), page => tap(page, '반복 없음'),
    page => visible(page.getByText('반복을 해제했어요.')).waitFor({ timeout: 4000 })) },
  { ...detail(REVIEW), name: 'days-none', steps: run(openDate, page => tap(page, '날짜 없음'), async page => {
    await page.waitForTimeout(500);
    await named(page, '날짜 · 시간 · 반복 정하기').waitFor({ timeout: 4000 });
  }) },
];

// Keys, and room at the end of a list for a bar that large text makes taller.
flows.push(
  { ...base, path: '/search', prepare: keep, name: 'search-delete-key', steps: run(async page => {
    await page.getByRole('textbox').first().fill('메일함');
    await page.waitForTimeout(900);
    await page.getByText(MAIL.title).last().click({ button: 'left', delay: 900 });
    await reached(page, '모두 해제');
    await tap(page, /필터/);
    await page.getByRole('dialog').last().waitFor();
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Delete');
    await page.waitForTimeout(600);
    assert.equal(await page.getByText('실행 취소', { exact: true }).count(), 0);
  }) },
  { ...base, path: '/inbox?scope=all', name: 'bar-clear-320', viewport: { width: 320, height: 720 }, initScript: base.initScript + largeText,
    steps: [hold(MAIL), ...run(async page => {
      await page.waitForTimeout(500);
      const bar = await named(page, '닫기').boundingBox();
      const gap = await page.evaluate(top => {
        const list = [...document.querySelectorAll('div')].filter(el => el.scrollHeight > el.clientHeight + 40 && el.clientHeight > 300 && /auto|scroll/.test(getComputedStyle(el).overflowY)).at(-1);
        list.scrollTop = list.scrollHeight;
        const rows = [...list.querySelectorAll('[role=checkbox]')];
        return top - Math.max(...rows.map(el => el.getBoundingClientRect().bottom));
      }, bar.y);
      assert.ok(gap >= 0, 'the last row is ' + -gap + ' under the bar');
    })] },
);

const wanted = ['detail', 'detail-open', 'detail-menu', 'bar-one', 'more-one', 'more-one-fields', 'more-many', 'days', 'days-many', 'days-time'];
export default [
  ...flows,
  ...flows.filter(shot => wanted.includes(shot.name)).map(shot => ({ ...shot, name: shot.name + '-320', viewport: { width: 320, height: 720 },
    initScript: base.initScript + largeText })),
].map(shot => ({ ...shot, name: 'task-calm-' + shot.name }));
