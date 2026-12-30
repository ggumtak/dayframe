// 관찰일기 and 우정잉 일기 as calm pages: what can be pressed at rest, the writing keys that come with the cursor, the days
// without writing on one line, and where everything that left the page now is. Invented sample text only.
//   node scripts/preview/run.mjs --shots scripts/preview/diary-calm-shots.mjs --out <dir> [--dark]
import assert from 'node:assert/strict';

import { Temporal } from '@js-temporal/polyfill';

import { MORNING, TIME_ZONE, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

const today = Temporal.Now.plainDateISO(TIME_ZONE);
const back = days => today.subtract({ days }).toString();
const short = days => { const d = today.subtract({ days }); return `${d.month}월 ${d.day}일`; };
const span = (from, to) => {
  const a = today.subtract({ days: from }), b = today.subtract({ days: to });
  return `${short(from)}~${a.month === b.month ? b.day + '일' : short(to)}`;
};
const at = '2026-01-01T00:00:00.000Z';
const diary = days => JSON.stringify(Object.fromEntries(days.map(([ago, content]) => [back(ago), { date: back(ago), content, createdAt: at, updatedAt: at }])));
const WRITTEN = '아침에 창문을 열었다. 기분이 편했다.', YESTERDAY = '산책을 하니 마음이 가벼워졌다.', OLD = '새 노트를 샀다.';
const sample = [[45, OLD], [6, '비가 와서 천천히 걸었다.'], [1, YESTERDAY], [0, WRITTEN]];
const entries = 'dayframe-diary-entries-v1';
const storage = (days = sample) => ({
  'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID, 'dayframe-diary-section': 'thought', [entries]: diary(days),
});
const size = (width, height = 780) => ({ viewport: { width, height } });
const base = { path: '/diary?section=thought', now: MORNING, storage: storage(), initScript: rpc + releases, ...size(360) };
const past = [[1, '비를 맞고 집에 왔다.', '따뜻한 물로 씻으니 금세 몸이 풀렸다.'], [2, '아무것도 하기 싫었다.', '오늘은 산책 한 번이면 충분하다.'], [4, '일이 밀렸다.', '늦은 점심에도 따뜻한 밥을 먹었다.']];
const rewrite = { ...base, path: '/diary?section=rewrite', storage: { ...storage(), 'dayframe-diary-section': 'rewrite', 'dayframe-diary-rewrites-v1': JSON.stringify(
  Object.fromEntries(past.map(([ago, original, text]) => [back(ago), { date: back(ago), original, rewrite: text, createdAt: at, updatedAt: at }]))) } };
const check = measure => ({ measure });
const snap = name => ({ snap: name });
const rest = ms => new Promise(done => setTimeout(done, ms));
const visible = (page, label) => page.getByLabel(label, { exact: true }).filter({ visible: true });
const press = async (page, label) => { await visible(page, label).last().click({ timeout: 5000 }); await rest(500); };
const tap = label => check(page => press(page, label));
const see = text => ({ expectText: text });
const gone = async (page, label) => assert.equal(await visible(page, label).count(), 0, label + ' is still there');
const body = page => visible(page, '관찰일기 본문').last();
/** One line each, since the run prints only the first one. */
const same = (is, should) => assert.equal(is, should, JSON.stringify(is) + ' instead of ' + JSON.stringify(should));
const matches = (is, should) => assert.match(is, should, JSON.stringify(is) + ' is not ' + should);
const START = '현재 시간 10:00 넣기';
const KEYS = [START, '화살표 넣기', '다음 줄 화살표 넣기', '목록 기호 넣기'];
const start = page => page.locator('[aria-label^="현재 시간 "]').filter({ visible: true });

/** What can be pressed on the page (without the tab bar), and text that is cut or sticks out. */
const look = page => page.evaluate(() => {
  const bar = el => (el.closest('[role=tablist]')?.querySelectorAll('[role=tab]').length ?? 0) >= 5;
  const shown = el => {
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6 || bar(el) || el.closest('[aria-hidden=true]')) return false;
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const hit = document.elementFromPoint(Math.min(Math.max(r.x + r.width / 2, 1), innerWidth - 1), Math.min(Math.max(r.y + r.height / 2, 1), innerHeight - 1));
    return !!hit && (el.contains(hit) || hit.contains(el));
  };
  const presses = [...document.querySelectorAll('a[href],button,[role=button],[role=radio],[role=switch],[role=tab],[tabindex="0"]')].filter(shown)
    .map(el => { const r = el.getBoundingClientRect(); return { name: el.getAttribute('aria-label') || el.innerText.trim(), x: r.x, y: r.y, w: r.width, h: r.height }; });
  const cut = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const el = n.parentElement;
    if (!n.nodeValue.trim() || /feather/i.test(getComputedStyle(el).fontFamily) || !shown(el)) continue;
    // The strip of notebooks scrolls sideways with doubled text.
    if (el.closest('[role=tablist]')) continue;
    const r = el.getBoundingClientRect();
    if (r.right > innerWidth + 1 || r.left < -1 || (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline')) cut.push(n.nodeValue.trim());
  }
  return { presses, cut };
});
/** At most `most` controls besides the four tabs of 기록 and the days of 최근 7일, none smaller than 40 dp high, nothing cut. */
const calm = (most, tabs = 4) => check(async page => {
  const { presses, cut } = await look(page);
  const own = presses.filter(({ name }) => !['관찰일기', '우정잉 일기', '실수노트', '노트함'].includes(name) && !/^\d+월 \d+일, /.test(name));
  console.log(own.length + ' controls: ' + own.map(p => p.name).join(' | '));
  assert.equal(presses.filter(({ name }) => ['관찰일기', '우정잉 일기', '실수노트', '노트함'].includes(name)).length, tabs);
  assert.ok(own.length <= most, own.length + ' controls, ' + most + ' allowed');
  assert.deepEqual(own.filter(p => p.h < 39.5 && !/일기 수정$/.test(p.name)), [], 'small touch targets');
  assert.equal(cut.join(' | '), '', 'cut: ' + cut.join(' | '));
});
const barHeight = page => page.evaluate(() => {
  const key = document.querySelector('[aria-label^="현재 시간 "]');
  let el = key;
  while (el && getComputedStyle(el).borderTopWidth === '0px') el = el.parentElement;
  return el.getBoundingClientRect().height;
});
/** The writing keys are on one line, equally high, inside the page. */
const keysFit = async (page, scrolls = false) => {
  const boxes = await Promise.all([...KEYS.slice(1), '키보드 내리기'].map(label => visible(page, label).last().boundingBox()));
  boxes.push(await start(page).last().boundingBox());
  assert.equal(new Set(boxes.map(b => Math.round(b.y))).size, 1, 'keys on two lines');
  assert.equal(new Set(boxes.map(b => Math.round(b.height))).size, 1, 'keys of different heights');
  assert.ok(boxes.every(b => b.height >= 44 && b.width >= 43.5), 'a key is under 44 dp');
  if (!scrolls) for (const b of boxes) assert.ok(b.x >= 0 && b.x + b.width <= page.viewportSize().width, 'a key is cut off');
};
const menu = name => [tap('더 보기'), tap(name)];

const rests = [
  ['', {}, 9], ['-blank', { storage: storage(sample.slice(0, 3)) }, 10], ['-new', { storage: storage([]) }, 10],
  ['-320-large', { ...size(320, 700), initScript: base.initScript + largeText }, 9], ['-tablet', size(1280, 800), 9],
];

export default [
  ...rests.map(([name, more, most]) => ({ ...base, ...more, name: 'diary-rest' + name, steps: [calm(most), check(async page => {
    for (const label of KEYS.slice(1)) await gone(page, label);
    for (const label of ['키보드 내리기', 'AI랑 읽기', '일기 검색']) await gone(page, label);
  })] })),
  // The keys come with the cursor and go with it. The editor stays the same one, with its words, its cursor and its undo.
  { ...base, name: 'diary-writing', steps: [check(async page => {
    const rests = await barHeight(page), top = (await body(page).boundingBox()).y;
    await body(page).evaluate(el => { window.__editor = el; });
    await start(page).click();
    await rest(500);
    same(await body(page).inputValue(), WRITTEN + '\n\n10:00\n');
    assert.ok(await body(page).evaluate(el => el === document.activeElement && el === window.__editor), 'the editor lost the cursor');
    assert.equal(await barHeight(page), rests, 'the bar changed its height');
    assert.equal((await body(page).boundingBox()).y, top, 'the page moved under the cursor');
    await keysFit(page);
    await page.keyboard.type('차를 마셨다');
    // Typed as whole words, without a key going up, which is when a browser tells where the cursor is.
    await page.keyboard.press('End');
    for (const label of KEYS.slice(1)) {
      await visible(page, label).click();
      await rest(350);
      assert.ok(await body(page).evaluate(el => el === document.activeElement), label + ' took the cursor');
    }
    await page.keyboard.type('쉬는 날');
    matches(await body(page).inputValue(), /\n10:00\n차를 마셨다 -> \n-> \n- 쉬는 날$/);
    await page.keyboard.press('Control+z');
    assert.doesNotMatch(await body(page).inputValue(), /쉬는 날$/);
    await page.keyboard.press('Control+y');
  }), snap('keys'), check(async page => {
    await press(page, '키보드 내리기');
    await gone(page, '목록 기호 넣기');
    assert.ok(await body(page).evaluate(el => el === window.__editor), 'the editor was replaced');
    assert.match(await page.evaluate(([k, d]) => JSON.parse(localStorage.getItem(k))[d].content, [entries, back(0)]), /쉬는 날/);
  })] },
  { ...base, ...size(320, 700), initScript: base.initScript + largeText, name: 'diary-writing-320-large', steps: [check(async page => {
    await body(page).click();
    await rest(500);
    await keysFit(page, true);
  }), calm(12)] },
  { ...base, name: 'diary-writing-old-day', steps: [check(async page => {
    // Straight from one day into another: the keys do not blink away.
    await body(page).click();
    await rest(400);
    await page.evaluate(() => { window.__gone = 0; new MutationObserver(() => {
      if (!document.querySelector('[aria-label="목록 기호 넣기"]')) window.__gone++;
    }).observe(document.body, { childList: true, subtree: true }); });
    const old = page.getByLabel(/^어제 .* 일기 본문$/);
    await old.scrollIntoViewIfNeeded();
    await old.click();
    await page.keyboard.press('Control+End');
    await rest(500);
    assert.equal(await page.evaluate(() => window.__gone), 0);
    await keysFit(page);
    await visible(page, '목록 기호 넣기').click();
    await rest(400);
    matches(await old.inputValue(), /\n- $/);
    assert.equal(await body(page).inputValue(), WRITTEN);
  })] },
  // Two empty days or more are one line. It opens them all, and a day somebody was in is never taken away again.
  { ...base, name: 'diary-folded', steps: [check(async page => {
    const line = page.getByLabel(`${span(5, 2)} · 4일 펼치기`, { exact: true });
    await line.scrollIntoViewIfNeeded();
    await rest(400);
    same(await page.getByLabel(/일기 본문$/).count(), 4);
  }), snap('closed'), check(async page => {
    await page.getByLabel(`${span(5, 2)} · 4일 펼치기`, { exact: true }).click();
    await rest(500);
    same(await page.getByLabel(/일기 본문$/).count(), 8);
    const empty = page.getByLabel(new RegExp(`^${short(3)} .* 일기 본문$`));
    await empty.scrollIntoViewIfNeeded();
    await empty.click();
    await page.keyboard.type('한 줄');
    await body(page).scrollIntoViewIfNeeded();
    await body(page).click();
    await rest(700);
    assert.equal(await empty.inputValue(), '한 줄');
  })] },
  // One step back over empty weeks ends at the next day with writing.
  { ...base, name: 'diary-older', steps: [check(async page => {
    const more = visible(page, '이전 날짜 더 불러오기');
    await more.scrollIntoViewIfNeeded();
    await more.click();
    await rest(1500);
    const old = page.getByLabel(new RegExp(`${short(45)} .* 일기 본문$`));
    await old.scrollIntoViewIfNeeded();
    assert.equal(await old.inputValue(), OLD);
    await page.getByLabel(`${span(44, 7)} · 38일 펼치기`, { exact: true }).waitFor({ timeout: 3000 });
  })] },
  // A day inside a folded line, from the calendar and from a link.
  { ...base, name: 'diary-jump', steps: [check(async page => {
    await page.locator('[aria-label$=" 날짜 선택"]').filter({ visible: true }).click();
    await rest(600);
    const day = today.subtract({ days: 3 });
    if (day.month !== today.month) await press(page, '이전 달');
    await page.getByRole('button', { name: new RegExp(`^${day.month}월 ${day.day}일`) }).filter({ visible: true }).last().click({ timeout: 4000 });
    await rest(1200);
    const field = page.getByLabel(new RegExp(`^${short(3)} .* 일기 본문$`));
    assert.ok(await field.evaluate(el => el === document.activeElement), 'an empty day opens for writing');
    const y = (await field.boundingBox()).y;
    assert.ok(y > 100 && y < 500, 'the day is at ' + y);
    await press(page, '오늘 일기로 돌아가기');
  })] },
  { ...base, name: 'diary-link', path: `/diary?section=thought&date=${back(4)}&at=1`, steps: [see('오늘'), check(async page => {
    const y = (await page.getByLabel(new RegExp(`^${short(4)} .* 일기 본문$`)).boundingBox()).y;
    assert.ok(y > 100 && y < 500, 'the day is at ' + y);
  })] },
  { ...base, name: 'diary-menu', steps: [tap('더 보기'), check(async page => {
    const { presses, cut } = await look(page);
    const names = presses.map(p => p.name).filter(name => name !== '닫기');
    assert.deepEqual(names, ['일기 검색', 'AI 주제 받기', 'AI랑 읽기', `본문 복사, ${WRITTEN.length}자`, '설정', '이 날짜 일기 삭제']);
    assert.equal(cut.join(' | '), '', 'cut: ' + cut.join(' | '));
    const tiles = presses.filter(p => names.slice(0, 3).includes(p.name));
    assert.equal(new Set(tiles.map(p => Math.round(p.y))).size, 1);
    assert.equal(new Set(tiles.map(p => Math.round(p.w))).size, 1);
  })] },
  { ...base, ...size(320, 700), initScript: base.initScript + largeText, name: 'diary-menu-320-large', steps: [tap('더 보기'), check(async page => {
    assert.equal((await look(page)).cut.join(' | '), '', 'cut');
  })] },
  { ...base, name: 'diary-menu-new', storage: storage([]), steps: [tap('더 보기'), check(async page => {
    for (const label of ['이 날짜 일기 삭제', '본문 복사']) await gone(page, label);
  })] },
  { ...base, name: 'diary-to-search', steps: [...menu('일기 검색'), { fill: { label: '일기 검색', value: '산책' } }, see(YESTERDAY)] },
  { ...base, name: 'diary-to-read', steps: [...menu('AI랑 읽기'), see('우정잉 일기 기록은 포함되지 않아요.')] },
  { ...base, name: 'diary-to-prompt', steps: [...menu('AI 주제 받기'), see('AI 연결 키가 필요해요.')] },
  { ...base, name: 'diary-to-review', steps: [tap('하루 돌아보기'), { wait: 400 }] },
  // 우정잉 일기: the day, what to write, the last 7 days. Search, the reminder and 설정 are in ⋯.
  { ...rewrite, name: 'rewrite-rest', steps: [calm(8), check(async page => { await gone(page, '우정잉 일기 검색'); })] },
  { ...rewrite, ...size(320, 700), initScript: base.initScript + largeText, name: 'rewrite-rest-320-large', steps: [calm(8)] },
  { ...rewrite, ...size(1280, 800), name: 'rewrite-rest-tablet', steps: [calm(8)] },
  { ...rewrite, name: 'rewrite-typed', steps: [{ fill: { label: '솔직한 마음', value: '말이 꼬여서 속상하다.' } }, tap('더 보기'), snap('menu'), { press: 'Escape' }, { wait: 500 },
    check(async page => { same(await visible(page, '솔직한 마음').last().inputValue(), '말이 꼬여서 속상하다.'); }), tap('전날'), snap('yesterday'), tap('오늘'),
    check(async page => { same(await visible(page, '솔직한 마음').last().inputValue(), '말이 꼬여서 속상하다.'); })] },
  { ...rewrite, name: 'rewrite-to-search', steps: [...menu('우정잉 일기 검색'), { wait: 400 }] },
  { ...base, name: 'diary-to-delete', steps: [...menu('이 날짜 일기 삭제'), see('삭제한 일기는 되돌릴 수 없어요.')] },
];
