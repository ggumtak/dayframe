import assert from 'node:assert/strict';
import { Temporal } from '@js-temporal/polyfill';

import { appendStep, catalogKey, checksKey, emptySteps } from '../../../../packages/shared/habitSteps.ts';
import { ids, TIME_ZONE, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

// 습관: one ring per habit, a week line, yesterday's missed habits, and everything that moved off the rows.
const today = Temporal.Now.plainDateISO(TIME_ZONE);
const day = today.toString(), yesterday = today.subtract({ days: 1 }).toString();
const id = (i) => '00000000-0000-4000-8005-00000000000' + i;
const stepId = (i) => '00000000-0000-4000-8030-' + String(i).padStart(12, '0');
const steps = ['물병 씻기', '자리 펴기', '숨 고르기'];
let catalog = emptySteps, checks = emptySteps;
steps.forEach((title, i) => {
  catalog = appendStep(catalog, checks, id(4), day, { kind: 'add', name: '명상 10분', title, step: stepId(i) }, stepId(i + 20)).page;
});
checks = appendStep(catalog, checks, id(4), day, { kind: 'set', step: stepId(0), checked: true }, stepId(40)).page;
const page1 = (base) => JSON.stringify({ version: 1, revision: 1, base });
const meta = {
  [id(1)]: { timeOfDay: 'afternoon' }, [id(2)]: { timeOfDay: 'morning' }, [id(3)]: { timeOfDay: 'evening' },
  [id(4)]: { timeOfDay: 'morning', emoji: '🧘' }, [id(5)]: { timeOfDay: 'evening' }, [id(6)]: { timeOfDay: 'afternoon' },
  [id(7)]: { days: 'work' },
};
const storage = {
  'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID,
  'dayframe-day-type-v1': JSON.stringify({ kinds: { [day]: 'rest', [yesterday]: 'work' }, auto: [] }),
  'dayframe-habit-meta-v1': JSON.stringify(meta),
  ['local/habit-steps-v1/' + USER_ID + '/' + catalogKey]: page1(catalog),
  ['local/habit-steps-v1/' + USER_ID + '/' + checksKey(day)]: page1(checks),
};
// 아침 스트레칭 with a step of its own, for the two drafts.
const twoCatalog = appendStep(catalog, checks, id(2), day, { kind: 'add', name: '아침 스트레칭', title: '목 돌리기', step: stepId(5) }, stepId(25)).page;
const twoSteps = { ...storage, ['local/habit-steps-v1/' + USER_ID + '/' + catalogKey]: page1(twoCatalog) };
// Every request that writes a habit's day, in order, and today's records as the server holds them.
let db;
const prepare = (next) => {
  db = next;
  // Yesterday: 아침 스트레칭 and 독서 20분 were missed, 명상 was done, 물 partly.
  db.habitLogs = db.habitLogs.filter((log) => !(log.log_date === yesterday && [id(2), id(3)].includes(log.habit_id)));
};
const row = (habit, date = day) => db.habitLogs.find((log) => log.habit_id === habit && log.log_date === date);
const count = (habit, date) => row(habit, date)?.count ?? 0;
const settle = (ms = 500) => new Promise((resolve) => setTimeout(resolve, ms));
const check = (run) => ({ measure: run });
const label = (page, text) => page.getByLabel(text, { exact: true }).filter({ visible: true }).first();
const click = (text) => check(async (page) => { await label(page, text).click({ timeout: 5000 }); });
const text = (value) => check(async (page) => {
  await page.getByText(value, { exact: true }).filter({ visible: true }).first().click({ timeout: 5000 });
});
const saved = (habit, expected, date = day) => check(async () => {
  for (let i = 0; i < 20 && count(habit, date) !== expected; i++) await settle(150);
  assert.equal(count(habit, date), expected, habit + ' ' + date);
});
const copyOf = () => JSON.stringify(db.habitLogs.map((log) => [log.habit_id, log.log_date, log.status, log.count]).sort());

/** What is in the first view: pressables without the tab bar, those that are not a habit's, and the text sizes. */
const measure = (limit = 24, fixedLimit = 8) => check(async (page) => {
  const seen = await page.evaluate(() => {
    const PRESS = 'a[href],button,[role=button],[role=link],[role=checkbox],[role=switch],[role=tab],[role=menuitem],[role=radio],[tabindex="0"]';
    const inView = (el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 6 || r.height < 6 || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) return false;
      const hit = document.elementFromPoint(Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 1), Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1));
      return !!hit && (el === hit || el.contains(hit) || hit.contains(el));
    };
    const bar = (el) => {
      const list = el.closest('[role=tablist]');
      return !!list && list.querySelectorAll('[role=tab]').length >= 5 && list.getBoundingClientRect().top > innerHeight * 0.8;
    };
    const names = [...document.querySelectorAll(PRESS)].filter((el) => !el.closest('[aria-hidden=true]') && !bar(el) && inView(el))
      .map((el) => (el.getAttribute('aria-label') || el.innerText).trim());
    const sizes = new Set(), walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!n.nodeValue.trim() || !el || /feather|icon/i.test(getComputedStyle(el).fontFamily) || bar(el) || !inView(el)) continue;
      sizes.add(getComputedStyle(el).fontSize);
    }
    return { names, sizes: [...sizes].sort() };
  });
  const names = ['물 8잔', '아침 스트레칭', '독서 20분', '명상 10분', '헬스장', '영어 단어', '이불 빨래'];
  const fixed = seen.names.filter((name) => !names.some((habit) => name.includes(habit)) && !/^(어제 빠진|오늘 쉬는) 습관/.test(name));
  console.log('  habits first view: ' + seen.names.length + ' pressables, ' + fixed.length + ' fixed, sizes ' + seen.sizes.join(' '));
  assert.ok(seen.names.length <= limit, seen.names.length + ': ' + seen.names.join(' | '));
  assert.ok(fixed.length <= fixedLimit, fixed.join(' | '));
  assert.deepEqual(seen.sizes.filter((size) => !['13px', '16px', '20px'].includes(size)), []);
});
/** Nothing is cut off at the sides, and rings and buttons are big enough to hit. */
const fits = check(async (page) => {
  const bad = await page.evaluate(() => [...document.querySelectorAll('[role=checkbox],[role=button]')].filter((el) => !el.closest('[aria-hidden=true]')).flatMap((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 5 && (r.left < -1 || r.right > innerWidth + 1) ? [el.getAttribute('aria-label') + ' ' + r.left + '..' + r.right] : [];
  }));
  assert.deepEqual(bad, []);
});

const shot = (name, steps, extra = {}) => ({
  name: 'calm-habits-' + name, path: '/habits', viewport: { width: 412, height: 915 }, storage, prepare,
  initScript: rpc + releases, steps, ...extra,
});
const water = id(1), stretch = id(2), reading = id(3);

export default [
  shot('first', [{ expectText: '어제 빠진 습관 2개' }, { expectText: '오늘 쉬는 습관 1개' }, { rejectText: '비어 있음' }, measure(), fits]),
  shot('water', [saved(water, 5), click('물 8잔 마시기 기록'), { snap: 'one' }, saved(water, 6),
    text('실행 취소'), saved(water, 5),
    // Two quick taps are two units.
    check(async (page) => { const ring = label(page, '물 8잔 마시기 기록'); await ring.click(); await ring.click(); }), saved(water, 7),
    text('직접 입력'), { fill: { label: '직접 입력', value: '3' } }, { snap: 'typing' }, text('저장'), saved(water, 3),
    text('실행 취소'), saved(water, 7),
    click('물 8잔 마시기 기록'), saved(water, 8),
    // A finished count is not wiped by one more tap: its amount opens.
    click('물 8잔 마시기 기록 조절'), { expectText: '목표 채우기' }, saved(water, 8)]),
  shot('yesno', [click('아침 스트레칭 기록'), saved(stretch, 1), { snap: 'done' }, { rejectText: '직접 입력' },
    click('아침 스트레칭 기록 취소'), saved(stretch, 0), text('실행 취소'), saved(stretch, 1)]),
  shot('late', [check(async () => { db.before = copyOf(); }), text('어제 빠진 습관 2개'), { snap: 'sheet' },
    click('어제 아침 스트레칭 기록'), saved(stretch, 1, yesterday), saved(stretch, 0), { snap: 'one' },
    text('실행 취소'), saved(stretch, 0, yesterday), check(async () => assert.equal(copyOf(), db.before)),
    click('어제 아침 스트레칭 기록'), click('어제 독서 20분 기록'), saved(stretch, 1, yesterday), saved(reading, 1, yesterday), saved(reading, 1),
    { press: 'Escape' }, { wait: 500 }, { rejectText: '어제 빠진 습관 2개' }, { rejectText: '어제 빠진 습관 1개' }]),
  shot('steps', [click('명상 10분 하위 목록 펼치기'), { snap: 'open' }, click('자리 펴기 · 명상 10분 (' + day + ')'), { expectText: '하위 목록 2/3' }, saved(id(4), 0),
    click('숨 고르기 · 명상 10분 (' + day + ')'), saved(id(4), 1), check(async (page) => assert.equal(await label(page, '명상 10분 하위 목록 펼치기').count(), 0))]),
  shot('resting', [text('오늘 쉬는 습관 1개'), { expectText: '이불 빨래' }, { scroll: 600 }, { snap: 'open' }, text('이불 빨래'),
    check((page) => page.waitForURL(/\/habit\//, { timeout: 5000 }))]),
  shot('view', [click('습관 메뉴'), { snap: 'menu' }, click('할 날 보기, 전체'), click('출근하는 날 습관 보기'), { wait: 500 }, { snap: 'work' },
    check((page) => label(page, '이불 빨래 기록').waitFor({ timeout: 3000 })),
    text('전체 보기'), { expectText: '오늘 쉬는 습관 1개' }]),
  shot('remaining', [click('습관 메뉴'), check(async (page) => { await page.getByLabel(/^오늘 남은 습관, \d+개$/).first().click(); }),
    { expectText: '차례로 시작' }, { rejectText: '독서 20분' }, { snap: 'list' }, text('전체 보기'), { expectText: '독서 20분' }]),
  // Held by its name, a row moves; the two morning habits trade places and no record changes.
  shot('reorder', [check(async (page) => {
    db.before = copyOf();
    const top = (name) => label(page, name).evaluate((el) => el.getBoundingClientRect().top);
    assert.ok(await top('아침 스트레칭 기록') < await top('명상 10분 기록'));
  }), { drag: { text: '아침 스트레칭', dy: 90, hold: 600, release: true } }, { wait: 700 }, check(async (page) => {
    const top = (name) => label(page, name).evaluate((el) => el.getBoundingClientRect().top);
    assert.ok(await top('아침 스트레칭 기록') > await top('명상 10분 기록'), 'The row did not move');
    assert.equal(copyOf(), db.before);
  })]),
  shot('detail', [text('독서 20분'), check((page) => page.waitForURL(/\/habit\//, { timeout: 5000 })), { snap: 'top' },
    { expectText: '집중 시작' }, { expectText: '오늘 기록 바꾸기' }, { expectText: '+ 항목 추가' },
    click('독서 20분 ' + today.subtract({ days: 1 }).month + '월 ' + today.subtract({ days: 1 }).day + '일 기록 없음'),
    saved(reading, 1, yesterday), saved(reading, 1), text('실행 취소'), saved(reading, 0, yesterday),
    check(async (page) => { await page.getByLabel(/^지난 기록 바꾸기, /).click(); }), { snap: 'records' }]),
  shot('detail-count', [check((page) => page.waitForTimeout(100)), click('물 8잔 마시기 ' + today.month + '월 ' + today.day + '일 일부 달성'),
    { expectText: '목표 채우기' }], { path: '/habit/' + ids.detailHabit }),
  shot('overview', [check(async (page) => { await page.getByLabel(/^한눈에 보기, 이번 주 달성률 \d+%$/).first().click(); }),
    check((page) => page.waitForURL(/\/habit\/overview/, { timeout: 5000 })), { expectText: '이번 주 달성률' }, { snap: 'week' },
    check(async (page) => {
      const d = today.subtract({ days: 1 });
      // The week may have begun today; then the table still holds the day itself.
      const bar = page.getByLabel(new RegExp('^' + d.month + '월 ' + d.day + '일 \\(')).first();
      if (await bar.count()) await bar.click();
    }), { snap: 'day' }]),
  // Offline: nothing is sent, the taps survive the page being torn down, and each reaches the server once.
  shot('offline', [check(async (page) => {
    await page.context().setOffline(true);
    await settle(300);
    await label(page, '물 8잔 마시기 기록').click();
    await label(page, '아침 스트레칭 기록').click();
    await settle(1200);
    assert.equal(count(water), 5);
    await page.context().setOffline(false);
    await page.reload();
    await label(page, '아침 스트레칭 기록 취소').waitFor({ timeout: 15000 });
    await page.getByText('6/8', { exact: true }).first().waitFor({ timeout: 5000 });
  }), saved(water, 6), saved(stretch, 1), { wait: 1500 }, saved(water, 6)]),
  // A half-typed step stays while another habit's steps are opened and closed, and through Ctrl+N.
  shot('drafts', [click('명상 10분 하위 목록 펼치기'), text('+ 항목 추가'), { fill: { label: '항목 이름', value: '컵 씻기' } },
    { press: 'Control+n' }, { wait: 300 }, check(async (page) => {
      assert.equal(new URL(page.url()).pathname, '/habits');
      assert.equal(await label(page, '항목 이름').inputValue(), '컵 씻기');
      await label(page, '아침 스트레칭 하위 목록 펼치기').click();
      await label(page, '아침 스트레칭 하위 목록 접기').click();
      assert.equal(await label(page, '항목 이름').inputValue(), '컵 씻기');
    })], { storage: twoSteps }),
  // 오늘 남은 습관 lets a finished habit go, but not while its steps are open with something typed.
  shot('drafts-remaining', [click('습관 메뉴'), { wait: 400 }, check(async (page) => {
    await page.getByLabel(/^오늘 남은 습관, \d+개$/).click();
    await label(page, '아침 스트레칭 하위 목록 펼치기').click();
    await page.getByText('+ 항목 추가', { exact: true }).first().click();
    await label(page, '항목 이름').fill('컵 씻기');
    await label(page, '아침 스트레칭 기록').click();
    await label(page, '아침 스트레칭 기록 취소').waitFor({ timeout: 4000 });
    await settle(600);
    assert.equal(await label(page, '항목 이름').inputValue(), '컵 씻기');
    await label(page, '아침 스트레칭 하위 목록 접기').click();
    await label(page, '아침 스트레칭 기록 취소').waitFor({ state: 'hidden', timeout: 4000 });
  })], { storage: twoSteps }),
  // On a low screen the menu scrolls to its last row.
  shot('menu-low', [click('습관 메뉴'), { wait: 400 }, check(async (page) => {
    const last = page.getByRole('dialog').getByText('설정', { exact: true }).last();
    await last.scrollIntoViewIfNeeded();
    const box = await last.boundingBox();
    assert.ok(box && box.y > 0 && box.y + box.height <= 560, 'The last row is out of reach');
  }), { snap: 'end' }], { viewport: { width: 320, height: 560 } }),
  shot('detail-320', [fits, check(async (page) => {
    const boxes = await page.getByLabel(/^물 8잔 마시기 \d+월 \d+일 /).evaluateAll((all) => all.map((el) => el.getBoundingClientRect()).map((r) => [r.width, r.height]));
    console.log('  week squares at 320: ' + JSON.stringify(boxes.slice(0, 7)));
    assert.ok(boxes.length >= 7 && boxes.slice(0, 7).every(([w, h]) => h >= 48 && w >= 36));
  })], { viewport: { width: 320, height: 700 }, path: '/habit/' + ids.detailHabit }),
  shot('320-large', [fits, { scroll: 300 }, { snap: 'lower' }], { viewport: { width: 320, height: 700 }, initScript: rpc + releases + largeText }),
  shot('320', [fits, click('물 8잔 마시기 기록'), { snap: 'toast' }], { viewport: { width: 320, height: 700 } }),
  shot('360', [measure(), fits], { viewport: { width: 360, height: 780 } }),
  shot('tablet', [fits], { viewport: { width: 1280, height: 800 } }),
];
