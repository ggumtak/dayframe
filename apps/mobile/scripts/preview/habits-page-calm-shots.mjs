import assert from 'node:assert/strict';

import { ids, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

// The calm habit pages: 습관 상세 is the record with 습관 설정 behind one line, 새 습관 asks for a name and a goal, and the
// ⋯ of 습관 is short. Every function that moved is opened here from its new place.
const id = (i) => '00000000-0000-4000-8005-00000000000' + i;
const water = ids.detailHabit;
const meta = {
  [water]: { timeOfDay: 'morning', quote: '한 잔씩 천천히' }, [id(2)]: { timeOfDay: 'morning' }, [id(3)]: { timeOfDay: 'evening' }, [id(4)]: { timeOfDay: 'evening' },
};
const storage = {
  'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID, 'dayframe-habit-meta-v1': JSON.stringify(meta),
};
let db;
const prepare = (next) => { db = next; };
const check = (measure) => ({ measure });
const label = (page, text) => page.getByLabel(text, { exact: true }).filter({ visible: true }).first();
const start = (page, text) => page.locator(`[aria-label^="${text}"]`).filter({ visible: true }).first();
const click = (text) => check((page) => label(page, text).click({ timeout: 5000 }));
const open = (text) => check(async (page) => {
  await start(page, text + ', ').click({ timeout: 5000 });
  await page.waitForTimeout(300);
});
const gone = (value) => check(async (page) => assert.equal(await page.getByText(value, { exact: true }).filter({ visible: true }).count(), 0, value));
const text = (value) => check((page) => page.getByText(value, { exact: true }).filter({ visible: true }).first().click({ timeout: 5000 }));
const at = (pattern) => check((page) => page.waitForURL(pattern, { timeout: 5000 }));
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('dayframe-habit-meta-v1') ?? '{}'));

const PRESS = '[role=button],[role=link],[role=checkbox],[role=tab],[role=radio],button,a[href]';
/** Pressables that are not covered, in the whole page (they may lie below the fold) or in the open sheet. */
const choices = (limit, within = 'body') => check(async (page) => {
  const names = await page.evaluate(([press, box]) => {
    const scope = [...document.querySelectorAll(box)].filter((el) => el.getBoundingClientRect().height).at(-1);
    return [...scope.querySelectorAll(press)].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 5 && r.height > 5 && !el.closest('[aria-hidden=true]') && el.getAttribute('aria-disabled') !== 'true';
    }).map((el) => (el.getAttribute('aria-label') || el.innerText).trim());
  }, [PRESS, within]);
  console.log('  ' + names.length + ' choices: ' + names.join(' | '));
  assert.ok(names.length <= limit, names.length + ' > ' + limit);
});
/** Nothing runs out of the screen, and no word of a line is cut in two dots. */
const fits = check(async (page) => {
  const bad = await page.evaluate((press) => [...document.querySelectorAll(press)].filter((el) => !el.closest('[aria-hidden=true]')).flatMap((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 5 && r.height > 5 && (r.left < -1 || r.right > innerWidth + 1) ? [el.getAttribute('aria-label') + ' ' + r.left + '..' + r.right] : [];
  }), PRESS);
  assert.deepEqual(bad, []);
});
const pair = check(async (page) => {
  const [a, b] = await Promise.all(['집중 시작', '오늘 기록 바꾸기'].map((name) => label(page, name).boundingBox()));
  assert.ok(Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1, JSON.stringify([a, b]));
  assert.ok(a.height >= 52);
});

/** The browser's app always hears a text size of 1; this tells it 2, as a phone at 200% does. */
const doubled = check(async (page) => {
  await page.route('**/*.js', async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, body: (await answer.text()).replaceAll('fontScale:1', 'fontScale:2') });
  });
  await page.reload();
  await page.waitForTimeout(1500);
});

const all = [];
for (const [suffix, viewport, extra] of [['', { width: 360, height: 780 }, ''], ['-320', { width: 320, height: 700 }, largeText]]) {
  const big = !!suffix;
  const shot = (name, path, steps) => all.push({
    name: 'habits-page-' + name + suffix, path, viewport, storage, prepare, initScript: rpc + releases + extra, steps: big ? [doubled, ...steps] : steps,
  });
  const page = '/habit/' + water;
  shot('record', page, [
    { expectText: '오늘 5/8회' }, { expectText: '“한 잔씩 천천히”' }, pair, fits, { rejectText: '우선순위' }, { rejectText: '삭제' }, choices(17), { snap: 'top' },
    open('지난 기록 바꾸기'), check((p) => label(p, '이전 달').scrollIntoViewIfNeeded()), { wait: 200 }, { snap: 'past' }]);
  shot('settings', page, [
    open('습관 설정'), gone('집중 시작'), choices(12), fits, { snap: 'folded' },
    open('할 날과 요일'), open('시간대, 이어서 시작'), open('루틴 실행'), open('우선순위'), fits, { snap: 'open' },
    check((p) => label(p, '우선순위 없음').scrollIntoViewIfNeeded()), { wait: 200 }, { snap: 'priority' },
    { press: 'Escape' }, { wait: 300 }, { expectText: '집중 시작' }]);
  shot('new', '/habit/new', [choices(9), fits, { snap: 'top' }, open('추가 설정'), fits, { snap: 'open' }]);
  shot('tab', '/habits', [fits, { snap: 'list' }, click('습관 메뉴'), { wait: 500 }, choices(big ? 7 : 6, '[role=dialog]'), { snap: 'menu' },
    open('할 날 보기'), fits, { snap: 'kinds' }]);
}

const shot = (name, path, steps) => all.push({
  name: 'habits-page-' + name, path, viewport: { width: 360, height: 780 }, storage, prepare, initScript: rpc + releases, steps,
});
// A goal still waiting for 적용 is neither folded away nor saved, also after a look at the record.
shot('goal', '/habit/' + water, [
  open('습관 설정'), open('목표'), click('목표 늘리기'), { expectText: '적용' }, open('목표'), { expectText: '적용' }, { snap: 'draft' },
  click('뒤로'), { wait: 300 }, { expectText: '오늘 5/8회' }, open('습관 설정'), { expectText: '9회' },
  check(() => assert.equal(db.habits.find((habit) => habit.id === water).target_count, 8)),
  text('취소'), { rejectText: '적용' }]);
// What is chosen in a fold is saved at once and shown in its line.
shot('saves', '/habit/' + water, [
  open('습관 설정'), open('시간대, 이어서 시작'), click('저녁'), open('우선순위'), click('우선순위 높음'), { wait: 300 },
  check(async (page) => {
    const now = (await stored(page))[water];
    assert.equal(now.timeOfDay, 'evening');
    assert.equal(now.priority, 1);
  }),
  click('뒤로'), { wait: 300 }, check((page) => page.getByLabel('습관 설정, 매일 8회 · 저녁', { exact: true }).waitFor({ timeout: 3000 }))]);
// A link to a part opens that part, and goes back to where it came from.
shot('link-days', '/habit/' + water + '?part=days', [{ expectText: '출근하는 날' }, { expectText: '평일' }, { snap: 'days' }]);
shot('link-run', '/habit/' + water + '?part=run', [{ expectText: '뽀모도로' }]);
shot('manage', '/habit/' + water, [
  open('습관 설정'), text('삭제'), { expectText: '습관을 삭제할까요?' }, text('취소'), { wait: 300 },
  text('아이콘과 응원 문구'), { wait: 300 }, { expectText: '저장' }, text('취소'), { wait: 400 }, text('보관'), at(/\/$|\/habits/)]);
// A step being written stays while the settings are looked at.
shot('step-draft', '/habit/' + water, [
  text('+ 항목 추가'), { fill: { label: '항목 이름', value: '컵 씻기' } }, open('습관 설정'), click('뒤로'), { wait: 300 },
  check(async (page) => assert.equal(await label(page, '항목 이름').inputValue(), '컵 씻기'))]);
shot('make', '/habit/new', [
  { fill: { label: '습관 이름', value: '창문 열기' } }, open('추가 설정'), open('시간대, 이어서 시작'), click('아침'), open('응원 문구'),
  { snap: 'filled' }, open('추가 설정'), text('습관 만들기'), { wait: 900 },
  check(async (page) => {
    const made = db.habits.find((habit) => habit.name === '창문 열기');
    assert.ok(made, 'The habit was not made');
    assert.deepEqual((await stored(page))[made.id], { timeOfDay: 'morning' });
  })]);
// 추천 습관 lies over a page with something typed, which is still there on the way back.
shot('gallery', '/habit/new', [
  { fill: { label: '습관 이름', value: '창문' } }, open('추천 습관'), at(/\/routines/), check((page) => page.goBack()), { wait: 500 },
  check(async (page) => assert.equal(await label(page, '습관 이름').inputValue(), '창문'))]);
shot('filter', '/habits', [
  click('습관 메뉴'), { wait: 400 }, open('할 날 보기'), click('쉬는 날 습관 보기'), { wait: 500 }, { expectText: "'쉬는 날' 습관을 보고 있어요." }, { snap: 'on' },
  click('습관 메뉴'), { wait: 400 }, check((page) => label(page, '할 날 보기, 쉬는 날').waitFor({ timeout: 3000 })), open('할 날 보기'),
  check((page) => page.getByRole('radio', { name: '모든 습관 보기' }).click({ timeout: 5000 })),
  { wait: 400 }, { rejectText: '전체 보기' }]);
// Every routine is behind one line; with a single one left the line starts it.
shot('routines', '/habits', [
  click('습관 메뉴'), { wait: 400 }, open('루틴 시작'), { wait: 300 }, { expectText: '아침 루틴' }, { expectText: '저녁 루틴' }, { snap: 'sheet' },
  text('저녁 루틴'), { wait: 900 }, { snap: 'run' }, { rejectText: '어느 루틴부터 시작할까요?' }]);
shot('routine', '/habits', [
  click('습관 메뉴'), { wait: 400 }, click('루틴 시작, 저녁'), { wait: 900 }, { expectText: '저녁 루틴' }, { rejectText: '어느 루틴부터 시작할까요?' }, { snap: 'run' }]);
all.at(-1).prepare = (next) => { prepare(next); next.habits = next.habits.filter((habit) => habit.id === id(4)); };

// While selecting, the copied habit is pasted from the menu, and the selection stays.
shot('paste', '/habit/' + water, [
  open('습관 설정'), text('습관 복사'), { wait: 400 }, click('뒤로'), { wait: 300 }, click('뒤로'), { wait: 700 }, click('습관'), at(/\/habits/), { wait: 500 },
  click('습관 메뉴'), { wait: 400 }, check(async (page) => assert.equal(await page.locator('[role=dialog]').getByText('붙여넣기').filter({ visible: true }).count(), 0)),
  text('여러 개 선택'), { wait: 400 }, check((page) => page.getByRole('checkbox', { name: '아침 스트레칭', exact: true }).click({ timeout: 5000 })), { wait: 300 },
  click('습관 메뉴'), { wait: 400 }, { snap: 'menu' }, check(async (page) => {
    const before = db.habits.length;
    await page.locator('[role=dialog]').getByText('붙여넣기').filter({ visible: true }).first().click({ timeout: 5000 });
    await page.waitForTimeout(900);
    assert.equal(db.habits.length, before + 1);
  }), click('습관 메뉴'), { wait: 400 }, { expectText: '선택 취소' }]);
// A name idea fills in the name and touches nothing else that was chosen.
shot('names', '/habit/new', [
  click('매주'), click('목표 늘리기'), open('추가 설정'), open('우선순위'), click('우선순위 높음'), click('이름 예시'), { wait: 300 }, { snap: 'ideas' },
  check(async (page) => {
    for (const idea of ['물 2L 마시기', '30분 걷기', '독서 20쪽', '스트레칭', '일기 쓰기']) {
      await label(page, idea).click({ timeout: 5000 });
      assert.equal(await label(page, '습관 이름').inputValue(), idea);
    }
  }), text('습관 만들기'), { wait: 900 }, check(async (page) => {
    const made = db.habits.find((habit) => habit.name === '일기 쓰기');
    assert.ok(made, 'The habit was not made');
    assert.deepEqual([made.cadence, made.target_count, (await stored(page))[made.id]], ['weekly', 2, { priority: 1 }]);
  })]);
// Something half typed may be in 추가 설정, so once opened the page stays under the gallery.
shot('gallery-extras', '/habit/new', [
  open('추가 설정'), open('추천 습관'), at(/\/routines/), check((page) => page.goBack()), at(/\/habit\/new/), { expectText: '할 날과 요일' }]);
// Two presses before the next render are two steps, and at the lowest goal 줄이기 says that it is off.
shot('steps', '/habit/new', [check(async (page) => {
  assert.equal(await label(page, '목표 줄이기').getAttribute('aria-disabled'), 'true');
  await label(page, '목표 늘리기').evaluate((el) => { el.click(); el.click(); });
  await page.getByText('3회', { exact: true }).waitFor({ timeout: 3000 });
})]);
// Space records today from the record only.
shot('space', '/habit/' + water, [
  open('습관 설정'), { press: 'Space' }, { wait: 500 }, click('뒤로'), { wait: 300 }, { expectText: '오늘 5/8회' },
  { press: 'x' }, { wait: 500 }, { expectText: '오늘 완료' }]);
// A link to a part an archived habit does not have shows its record, with 보관 해제.
shot('archived', '/habit/' + water + '?part=days', [check((page) => label(page, '보관 해제').waitFor({ timeout: 5000 })), { snap: 'record' },
  open('습관 설정'), gone('할 날과 요일'), click('뒤로'), { wait: 300 }, check((page) => label(page, '보관 해제').waitFor({ timeout: 3000 }))]);
all.at(-1).prepare = (next) => { prepare(next); next.habits.find((habit) => habit.id === water).archived_at = new Date().toISOString(); };

export default all;
