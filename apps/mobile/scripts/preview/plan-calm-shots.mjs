// 예정 and 여러 날로 나누기: what stands on each at rest, and that everything that moved is still reached. Run light and dark:
//   node scripts/preview/run.mjs --shots scripts/preview/plan-calm-shots.mjs --out <dir> [--dark]
import assert from 'node:assert/strict';

import { createFixtures, MORNING, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

const base = {
  path: '/upcoming', viewport: { width: 360, height: 780 }, now: MORNING, initScript: rpc + releases,
  storage: { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID },
};
const day = 86_400_000;
const [REPORT, DENTIST] = createFixtures().tasks.map(task => task.title);
const LATE = ['회의록 정리', '화분 물 주기', '도서관 책 반납하기', '전세 보증금 관련 서류 챙겨서 은행에 문의하기', '운동화 세탁', '사진 백업', '이불 빨래', '영수증 정리'];
const late = db => LATE.forEach((title, i) => db.tasks.push({ ...db.tasks[0], id: '00000000-0000-4000-8097-' + String(i).padStart(12, '0'), title,
  notes: null, priority: 4 - (i % 3), project_id: null, section_id: null, due_at: new Date(MORNING - (1 + i % 4) * day).toISOString() }));

const seen = (page, label) => page.getByLabel(label, { exact: true }).filter({ visible: true });
const press = async (page, label) => { await seen(page, label).last().click({ timeout: 4000 }); await page.waitForTimeout(500); };
const text = (page, words) => page.getByText(words, { exact: true }).filter({ visible: true });
const says = (page, words) => text(page, words).first().waitFor({ timeout: 4000 });
const tap = async (page, words) => { await text(page, words).last().click({ timeout: 4000 }); await page.waitForTimeout(500); };
const count = async (page, label, n) => assert.equal(await seen(page, label).count(), n, String(label));
const at = (page, path) => page.waitForFunction(p => location.pathname === p, path, { timeout: 4000 });
const segment = async (page, name) => { await page.getByRole('tab', { name, exact: true }).filter({ visible: true }).click(); await page.waitForTimeout(500); };
const selected = (page, name) => page.locator('[role=tab][aria-selected=true]', { hasText: name }).first().waitFor({ timeout: 3000 });
const run = (...steps) => steps.map(measure => ({ measure }));
/** Headings of days in the list: each has its own + (or is one line that adds). */
const days = page => page.getByLabel(/에 할 일 추가$|^(?!할 일).*, 할 일 추가$/).filter({ visible: true }).count();
const heading = (page, day) => page.getByText(new RegExp(day + ' \\(.\\)$')).filter({ visible: true }).first().waitFor({ timeout: 3000 });
const sheet = page => page.getByRole('dialog').filter({ visible: true }).last();
/** The buttons of the open sheet, without the scrim, the segments and the boxes. */
const buttons = page => sheet(page).getByRole('button').evaluateAll(els => els.filter(el => el.getAttribute('aria-label') !== '닫기').map(el => {
  const r = el.getBoundingClientRect();
  return { name: el.getAttribute('aria-label') || el.innerText.trim(), x: r.x, y: r.y, r: r.right, w: Math.round(r.width), h: Math.round(r.height),
    cut: [el, ...el.querySelectorAll('*')].filter(e => getComputedStyle(e).height !== '0px').some(e => e.scrollWidth > e.clientWidth + 1) };
}));
const whole = async (page, names) => {
  const all = (await buttons(page)).filter(b => names.some(n => n === b.name || (n instanceof RegExp && n.test(b.name))));
  assert.equal(all.length, names.length, JSON.stringify(all));
  for (const b of all) assert.ok(!b.cut && b.h >= 44 && b.x >= 0 && b.r <= page.viewportSize().width, JSON.stringify(b));
  return all;
};

const NEXT = '2027-01-15';
const open = [{ click: { label: '지난 할 일 여러 날로 나누기' } }, { wait: 500 }];
const pick = title => new RegExp('^' + title + ', .* 추천, 다른 날짜 선택$');
const ACTIONS = [/나눠 옮기기$/, '모두 오늘로', '지난 할 일 골라서 삭제하기', /모두 삭제$/];
const calmSheet = async page => {
  const all = await whole(page, ACTIONS);
  assert.equal(new Set(all.map(b => b.w)).size, 1, 'the four differ in width: ' + JSON.stringify(all));
  assert.ok(all.every(b => b.h >= 52));
  await count(page, '날짜 없음', 0);
};

const list = [
  { name: 'week', steps: run(async page => {
    for (const gone of ['설정', '검색', '주간 비교']) await count(page, gone, 0);
    for (const kept of ['메뉴 열기', '할 일 빠른 추가', '더 보기', '이전 주', '다음 주']) await count(page, kept, 1);
    assert.equal(await days(page), 7);
  }) },
  { name: 'week-later', steps: run(async page => {
    const line = page.getByLabel(/^1월 \d+일 이후/).filter({ visible: true });
    await line.click();
    await page.waitForTimeout(500);
    assert.ok(await days(page) > 7);
    await line.scrollIntoViewIfNeeded();
    await line.click();
    await page.waitForTimeout(500);
    assert.equal(await days(page), 7);
  }) },
  { name: 'week-next', steps: run(async page => {
    await press(page, '다음 주');
    await press(page, '이번 주로 돌아가기');
    await count(page, '이번 주로 돌아가기', 0);
    await press(page, '다음 주');
  }) },
  { name: 'week-swipe', steps: [{ drag: { text: '31', dx: -160, release: true } }, { wait: 500 }, ...run(page => count(page, '이번 주로 돌아가기', 1))] },
  { name: 'week-day', steps: run(async page => {
    await page.getByRole('tab', { name: /^1월 1일/ }).click();
    await page.waitForTimeout(500);
    assert.equal(await days(page), 1);
    await page.getByText(/^약? ?\d+(시간|분)/).filter({ visible: true }).first().waitFor({ timeout: 3000 });
  }, page => tap(page, '주간 전체 보기'), async page => assert.equal(await days(page), 7),
  page => page.getByRole('tab', { name: /^1월 1일/ }).click()) },
  { name: 'week-select', steps: [{ hold: { text: DENTIST } }, ...run(page => says(page, '1개 선택됨'), page => page.getByText(REPORT).filter({ visible: true }).first().click(), page => says(page, '2개 선택됨'))] },
  { name: 'menu', steps: run(async page => {
    await press(page, '더 보기');
    assert.deepEqual((await buttons(page)).map(b => b.name), ['여러 개 선택', '주간 비교', '검색']);
  }) },
  { name: 'menu-compare', steps: run(page => press(page, '더 보기'), page => press(page, '주간 비교'), page => says(page, '12월 28일 ~ 2027년 1월 3일'),
    page => page.getByLabel(/^1월 2일 토요일/).filter({ visible: true }).last().click(), async page => { await page.waitForTimeout(500); assert.equal(await days(page), 1); }) },
  { name: 'menu-search', steps: run(page => press(page, '더 보기'), page => press(page, '검색'), page => at(page, '/search')) },
  { name: 'menu-select', steps: run(page => press(page, '더 보기'), page => press(page, '여러 개 선택'), page => says(page, '0개 선택됨')) },
  { name: 'drawer-settings', steps: run(page => press(page, '메뉴 열기'), page => press(page, '설정'), page => at(page, '/settings')) },
  { name: 'month', steps: run(page => segment(page, '월'), async page => {
    assert.equal(await days(page), 1);
    await says(page, '1시간 45분+');
  }) },
  { name: 'month-all', steps: run(page => segment(page, '월'), page => tap(page, '12월 전체 보기'), async page => {
    await seen(page, REPORT + ' 완료').waitFor({ timeout: 3000 });
    assert.ok(await days(page) >= 2);
    assert.equal(await text(page, '12월 전체 보기').count(), 0);
    await page.getByLabel(/^12월 31일/).filter({ visible: true }).first().click();
    await page.waitForTimeout(500);
    assert.equal(await days(page), 1);
  }, page => tap(page, '12월 전체 보기')) },
  // Another month opens on a day with something on it; 오늘 comes back to today.
  { name: 'month-next', steps: run(page => segment(page, '월'), page => press(page, '다음 달'), async page => {
    assert.equal(await days(page), 1);
    await says(page, '2027년 1월 전체 보기');
    await press(page, '오늘 선택');
    await says(page, '12월 전체 보기');
  }, page => press(page, '다음 달')) },
  { name: 'month-menu', steps: run(page => segment(page, '월'), async page => {
    await press(page, '더 보기');
    assert.deepEqual((await buttons(page)).map(b => b.name), ['여러 개 선택', '여러 날로 나누기, 지난 일 2', '검색']);
    await press(page, '여러 날로 나누기, 지난 일 2');
    await says(page, '2개 나눠 옮기기');
  }) },
  { name: 'month-keys', steps: run(page => segment(page, '월'), async page => {
    for (const [key, name] of [['ArrowRight', '12월 31일'], ['ArrowRight', '1월 1일'], ['t', '12월 30일'], ['ArrowLeft', '12월 29일']]) {
      await page.keyboard.press(key);
      await page.waitForTimeout(400);
      await heading(page, name);
    }
  }) },
  { name: 'month-link', path: '/upcoming?view=month&date=' + NEXT + '&at=1', steps: run(page => heading(page, '1월 15일')) },
  { name: 'year', steps: run(page => segment(page, '연'), page => press(page, '다음 해'), page => press(page, '올해로 이동'), page => says(page, '2026년'),
    page => page.getByLabel(/^2026년 12월/).filter({ visible: true }).first().click(), page => selected(page, '월'),
    async page => { await page.waitForTimeout(400); assert.equal(await days(page), 1); await segment(page, '연'); }) },
  { name: 'plan', prepare: late, steps: [...open, ...run(calmSheet)] },
  { name: 'plan-open', prepare: late, steps: [...open, ...run(async page => {
    await sheet(page).getByLabel(pick(DENTIST)).click();
    await page.waitForTimeout(300);
    const line = await whole(page, ['오늘', '내일', '모레']);
    assert.equal(new Set(line.map(b => b.w + ' ' + b.y)).size, 1, JSON.stringify(line));
    await whole(page, ['다음 주', '날짜 없음']);
    await whole(page, ACTIONS);
  })] },
  ...[['내일', '‘' + DENTIST + '’를 내일로 옮겼어요.'], ['다음 주', '‘' + DENTIST + '’를 다음 주로 옮겼어요.'], ['날짜 없음', null]].map(([choice, toast], i) => ({
    name: 'plan-choose-' + i, prepare: late, steps: [...open, ...run(async page => {
      await sheet(page).getByLabel(pick(DENTIST)).click();
      await page.waitForTimeout(300);
      await tap(page, choice);
      if (toast) await says(page, toast);
      assert.equal(await sheet(page).getByLabel(pick(DENTIST)).count(), 0);
      await says(page, '9개 나눠 옮기기');
      await tap(page, '실행 취소');
      await says(page, '10개 나눠 옮기기');
    })] })),
  { name: 'plan-done', prepare: late, steps: [...open, ...run(page => sheet(page).getByLabel(REPORT + ' 완료').click(), page => says(page, '9개 나눠 옮기기'),
    page => tap(page, '실행 취소'), page => says(page, '10개 나눠 옮기기'))] },
  ...[['10개 나눠 옮기기', '지난 할 일 10개를 옮겼어요.'], ['모두 오늘로', '지난 할 일 10개를 모두 오늘로 옮겼어요.']].map(([button, toast], i) => ({
    name: 'plan-move-' + i, prepare: late, steps: [...open, ...run(page => sheet(page).getByRole('button', { name: button, exact: true }).click(), page => says(page, toast), page => page.waitForTimeout(400),
      page => tap(page, '실행 취소'), page => seen(page, '지난 할 일 10개 접기').waitFor({ timeout: 4000 }))] })),
  { name: 'suggest', prepare: late, steps: [...open, ...run(page => tap(page, '추천 7'), page => says(page, '오늘 예정 1시간 45분'), page => whole(page, ['자동으로 넣기', 'AI 하루 계획']))] },
  { name: 'suggest-ai', prepare: late, steps: [...open, ...run(page => tap(page, '추천 7'), page => press(page, 'AI 하루 계획'), page => page.waitForFunction(() => !location.pathname.startsWith('/upcoming'), null, { timeout: 4000 }))] },
];
// Not `week-day`: the page has no text scale to read, so 오늘 goes under the range by width alone (`pc-week-narrow`).
const pictures = ['week', 'month', 'menu', 'plan', 'suggest'];

export default [
  ...list.map(shot => ({ ...base, ...shot, name: 'pc-' + shot.name })),
  ...list.filter(shot => pictures.includes(shot.name)).map(shot => ({
    ...base, ...shot, name: 'pc-' + shot.name + '-large', viewport: { width: 320, height: 780 }, initScript: base.initScript + largeText,
    // Under each other: the four are no longer one grid.
    steps: shot.name === 'plan' ? [...open, ...run(page => whole(page, ACTIONS))] : shot.steps,
  })),
  { ...base, name: 'pc-week-narrow', viewport: { width: 250, height: 780 }, steps: run(async page => {
    await press(page, '다음 주');
    const today = await seen(page, '이번 주로 돌아가기').boundingBox();
    const range = await text(page, '2027. 1/4 ~ 1/10').boundingBox();
    assert.ok(today.y >= range.y + range.height, JSON.stringify([today, range]));
  }) },
  { ...base, name: 'pc-plan-narrow', viewport: { width: 250, height: 780 }, prepare: late, steps: [...open, ...run(async page => {
    await sheet(page).getByLabel(pick(DENTIST)).click();
    await page.waitForTimeout(300);
    await whole(page, ['오늘', '내일', '모레', '다음 주', '날짜 없음']);
  })] },
];
