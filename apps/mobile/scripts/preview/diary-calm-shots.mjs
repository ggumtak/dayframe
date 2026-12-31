// 관찰일기 and 우정잉 일기 as calm pages: what can be pressed at rest, the writing keys that come with the cursor, the days
// without writing on one line, and where everything that left the page now is. Invented sample text only.
//   node scripts/preview/run.mjs --shots scripts/preview/diary-calm-shots.mjs --out <dir> [--dark]
import assert from 'node:assert/strict';

import { Temporal } from '@js-temporal/polyfill';

import { MORNING, TIME_ZONE, USER_ID } from './fixtures.mjs';
import { choose, notebook, notebooks, writingDay } from './notebooks.mjs';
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
const DOWN = '키보드 내리기';
/** Keys the bar no longer has: only the time and 내리기 come with the cursor. */
const GONE = ['화살표 넣기', '다음 줄 화살표 넣기', '목록 기호 넣기'];
const start = page => page.locator('[aria-label^="현재 시간 "]').filter({ visible: true });

/** What can be pressed on the page (without the tab bar), and text that is cut or sticks out. */
const look = page => page.evaluate(() => {
  const bar = el => el.closest('[role=tablist]')?.querySelector('[role=tab][aria-label="할 일"]');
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
    const r = el.getBoundingClientRect();
    if (r.right > innerWidth + 1 || r.left < -1 || (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline')) cut.push(n.nodeValue.trim());
  }
  return { presses, cut };
});
/** Count the new search separately so the previous limits on other controls still hold. */
const calm = (most, section = 'thought') => check(async page => {
  await notebook(section).measure(page);
  const { presses, cut } = await look(page);
  const labels = Object.values(notebooks);
  const own = presses.filter(({ name }) => !labels.includes(name) && !/^\d+월 \d+일, /.test(name));
  console.log(own.length + ' controls: ' + own.map(p => p.name).join(' | '));
  assert.deepEqual(presses.filter(p => labels.includes(p.name)).map(p => p.name), labels);
  assert.equal(own.filter(p => p.name === '모든 기록 검색').length, 1);
  assert.ok(own.length - 1 <= most, own.length + ' controls including search');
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
const keysFit = async page => {
  for (const label of GONE) await gone(page, label);
  const boxes = [await visible(page, DOWN).last().boundingBox(), await start(page).last().boundingBox()];
  assert.equal(new Set(boxes.map(b => Math.round(b.y))).size, 1, 'keys on two lines');
  assert.equal(new Set(boxes.map(b => Math.round(b.height))).size, 1, 'keys of different heights');
  assert.ok(boxes.every(b => b.height >= 44 && b.width >= 43.5), 'a key is under 44 dp');
  for (const b of boxes) assert.ok(b.x >= 0 && b.x + b.width <= page.viewportSize().width, 'a key is cut off');
};
const count = page => page.locator('[aria-label^="글자 수 "]').filter({ visible: true });
const counts = async (page, text) => same(await count(page).getAttribute('aria-label'), `글자 수 ${text.length}자`);
/** The day that the top of the page names. */
const named = page => page.locator('[aria-label$=" 날짜 선택"]').filter({ visible: true }).getAttribute('aria-label');
/** How high the feed of days is; with `line`, after bringing that element to its top. */
const feed = (page, line = null) => page.evaluate(el => {
  let box = el ?? document.querySelector('[id^="thought-diary-body-"]');
  while (!/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
  if (el) box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top + 4;
  return box.clientHeight;
}, line);
const LONG = Array.from({ length: 200 }, (_, i) => `${i + 1}번째 줄`).join('\n');
const menu = name => [tap('더 보기'), tap(name)];

// The web Keyboard never fires events. Shrink the available screen in the same frame as the Android event.
const softwareKeyboard = `(() => {
  let define, visible = false;
  const events = { keyboardDidShow: new Set(), keyboardDidHide: new Set() };
  const wrap = (factory, id, deps) => define(function (...args) {
    factory.apply(this, args);
    const keyboard = args[4].exports?.default;
    if (!keyboard?.dismiss || !keyboard.isVisible || !keyboard.addListener) return;
    keyboard.isVisible = () => visible;
    keyboard.addListener = (event, handler) => {
      events[event]?.add(handler);
      return { remove() { events[event]?.delete(handler); } };
    };
  }, id, deps);
  Object.defineProperty(window, '__d', { configurable: true, get: () => define && wrap, set: value => { define = value; } });
  window.previewKeyboard = show => {
    visible = show;
    // Allow 300 dp for the keyboard and 24 for the status bar. Web keeps its bottom tabs in the layout.
    const height = innerHeight - 300 - 24 + 58;
    document.getElementById('root').style.maxHeight = show ? height + 'px' : '';
    for (const handler of events[show ? 'keyboardDidShow' : 'keyboardDidHide']) handler({ endCoordinates: { height: 300, screenY: height } });
  };
})();`;

const fourLines = async field => {
  const lines = await field.evaluate(el => {
    const r = el.getBoundingClientRect(), style = getComputedStyle(el);
    let clip = el.parentElement;
    while (!/auto|scroll/.test(getComputedStyle(clip).overflowY)) clip = clip.parentElement;
    const frame = clip.getBoundingClientRect();
    const top = r.y + parseFloat(style.paddingTop) + parseFloat(style.borderTopWidth);
    const bottom = r.bottom - parseFloat(style.paddingBottom) - parseFloat(style.borderBottomWidth);
    return (Math.min(bottom, frame.bottom) - Math.max(top, frame.y)) / parseFloat(style.lineHeight);
  });
  assert.ok(lines >= 4, 'only ' + lines + ' lines in view');
};

const tab = async (page, name) => { await page.getByRole('tab', { name, exact: true }).filter({ visible: true }).last().click({ timeout: 4000 }); await rest(700); };
/** 관찰일기 is the page, and is the one that opens next time. */
const home = async page => {
  await body(page).waitFor({ timeout: 4000 });
  same(await page.locator('[role=tab][aria-selected=true]', { hasText: '관찰일기' }).filter({ visible: true }).count(), 1);
  same((await page.evaluate(() => localStorage.getItem('dayframe-diary-section'))).replaceAll('"', ''), 'thought');
};

const rests = [
  ['', {}, 9], ['-blank', { storage: storage(sample.slice(0, 3)) }, 10], ['-new', { storage: storage([]) }, 10],
  ['-320-large', { ...size(320, 700), initScript: base.initScript + largeText }, 9], ['-tablet', size(1280, 800), 9],
];

export default [
  ...rests.map(([name, more, most]) => ({ ...base, ...more, name: 'diary-rest' + name, steps: [calm(most), check(async page => {
    for (const label of [...GONE, DOWN, 'AI랑 읽기', '일기 검색']) await gone(page, label);
    same(await count(page).count(), 0);
  })] })),
  { ...base, name: 'diary-software-keyboard', ...size(360, 640), initScript: base.initScript + softwareKeyboard,
    steps: [notebook('thought', 3), check(async page => {
      const text = '하나\n둘\n셋\n넷';
      await body(page).fill(text);
      await page.keyboard.press('Control+Home');
      await rest(400);
      const top = (await body(page).boundingBox()).y;
      await body(page).evaluate(el => { window.__editor = el; window.previewKeyboard(true); });
      await rest(500);
      same(await page.getByRole('tab', { name: '관찰일기', exact: true }).count(), 0);
      await fourLines(body(page));
      await keysFit(page);
      await page.evaluate(() => window.previewKeyboard(false));
      await rest(500);
      assert.ok(await body(page).evaluate(el => el === window.__editor && el === document.activeElement && el.selectionStart === 0));
      same(await body(page).inputValue(), text);
      same((await body(page).boundingBox()).y, top);
    }), notebook('thought', 3)] },
  ...[['rewrite', '솔직한 마음'], ['mistake', '실수 입력'], ['insight', '깨달음 입력']].map(([section, label]) => ({
    ...base, ...size(360, 640), now: writingDay, name: 'diary-software-keyboard-' + section,
    path: '/diary?section=' + section, initScript: base.initScript + softwareKeyboard, storage: storage([]),
    steps: [notebook(section), check(async page => {
      const field = visible(page, label).last(), text = '하나\n둘\n셋\n넷';
      await field.fill(text);
      await field.evaluate(el => { window.__editor = el; window.previewKeyboard(true); });
      await rest(500);
      await fourLines(field);
      await page.evaluate(() => window.previewKeyboard(false));
      await rest(500);
      assert.ok(await field.evaluate(el => el === window.__editor));
      same(await field.inputValue(), text);
    }), notebook(section)],
  })),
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
    await counts(page, WRITTEN + '\n\n10:00\n');
    await page.keyboard.type('차를 마셨다');
    await counts(page, WRITTEN + '\n\n10:00\n차를 마셨다');
    // Typed as whole words, without a key going up, which is when a browser tells where the cursor is.
    await page.keyboard.press('End');
    await start(page).click();
    await rest(350);
    assert.ok(await body(page).evaluate(el => el === document.activeElement), 'the time took the cursor');
    await page.keyboard.type('쉬는 날');
    matches(await body(page).inputValue(), /\n10:00\n차를 마셨다\n\n10:00\n쉬는 날$/);
    await page.keyboard.press('Control+z');
    assert.doesNotMatch(await body(page).inputValue(), /쉬는 날$/);
    await page.keyboard.press('Control+y');
  }), snap('keys'), check(async page => {
    await press(page, '키보드 내리기');
    await gone(page, DOWN);
    assert.ok(await body(page).evaluate(el => el === window.__editor), 'the editor was replaced');
    assert.match(await page.evaluate(([k, d]) => JSON.parse(localStorage.getItem(k))[d].content, [entries, back(0)]), /쉬는 날/);
  })] },
  { ...base, ...size(320, 700), initScript: base.initScript + largeText, name: 'diary-writing-320-large', steps: [check(async page => {
    await body(page).click();
    await rest(500);
    await keysFit(page);
  }), calm(12)] },
  { ...base, name: 'diary-writing-old-day', steps: [check(async page => {
    // Straight from one day into another: the keys do not blink away.
    await body(page).click();
    await rest(400);
    await page.evaluate(() => { window.__gone = 0; new MutationObserver(() => {
      if (!document.querySelector('[aria-label="키보드 내리기"]')) window.__gone++;
    }).observe(document.body, { childList: true, subtree: true }); });
    const old = page.getByLabel(/^어제 .* 일기 본문$/);
    await old.scrollIntoViewIfNeeded();
    await old.click();
    await page.keyboard.press('Control+End');
    await rest(500);
    assert.equal(await page.evaluate(() => window.__gone), 0);
    await keysFit(page);
    await start(page).click();
    await rest(400);
    matches(await old.inputValue(), /\n\n10:00\n$/);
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
  // Of 200 lines never more than a few percent are in view, and the days beside them are one folded line: the page is at
  // the long day all the same, and its keys, 본문 복사 and 삭제 are too.
  { ...base, name: 'diary-long', storage: storage([[6, LONG], [1, YESTERDAY], [0, WRITTEN]]), steps: [check(async page => {
    const long = page.getByLabel(new RegExp(`^${short(6)} .* 일기 본문$`));
    const box = await page.getByLabel(`${span(5, 2)} · 4일 펼치기`, { exact: true });
    await box.scrollIntoViewIfNeeded();
    await rest(600);
    const { x, y } = await box.boundingBox();
    await page.mouse.move(x + 20, y - 60);
    for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -400); await rest(150); }
    await rest(500);
    const seen = await long.boundingBox();
    assert.ok(seen.y < 0 && seen.y + seen.height > 780, 'the long day does not fill the page');
    assert.ok((await named(page)).startsWith(short(6)), 'the page says ' + await named(page));
    const today = await visible(page, '오늘 일기로 돌아가기').boundingBox();
    assert.ok(today.width >= 44 && today.height >= 44, '오늘 is ' + today.width + ' wide');
  }), tap('더 보기'), snap('menu'), check(async page => {
    await visible(page, `본문 복사, ${short(6)} · ${LONG.length.toLocaleString('en-US')}자`).waitFor({ timeout: 3000 });
    await press(page, `이 날짜 일기 삭제, ${short(6)}`);
    await page.getByText(`${short(6)} 일기를 삭제할까요?`, { exact: true }).waitFor({ timeout: 3000 });
    await press(page, '취소');
    await start(page).click();
    await rest(600);
    same(await page.getByLabel(new RegExp(`^${short(6)} .* 일기 본문$`)).inputValue(), LONG + '\n\n10:00\n');
    await press(page, '키보드 내리기');
    assert.deepEqual(await page.evaluate(k => Object.fromEntries(Object.values(JSON.parse(localStorage.getItem(k))).map(e => [e.date, e.content])), entries),
      { [back(6)]: LONG + '\n\n10:00\n', [back(1)]: YESTERDAY, [back(0)]: WRITTEN });
  })] },
  // The cursor and what is selected at it stay in today while another day is read: the page is at the day on the screen,
  // and only 기록 남기기 goes back to the cursor.
  { ...base, name: 'diary-cursor-away', storage: storage([[6, LONG], [1, YESTERDAY], [0, WRITTEN]]), steps: [check(async page => {
    const read = async () => {
      const { x, y, width } = await body(page).boundingBox();
      await page.mouse.move(x + width / 2, Math.min(y + 20, 500));
      for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, -400); await rest(150); }
      await rest(500);
      assert.ok(await body(page).evaluate(el => el === document.activeElement), 'the cursor left today');
      assert.ok((await named(page)).startsWith(short(6)), 'the page says ' + await named(page));
      await visible(page, '오늘 일기로 돌아가기').waitFor({ timeout: 1000 });
    };
    await body(page).click();
    await page.keyboard.press('Control+Home');
    for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowRight');
    await rest(400);
    await read();
    await start(page).click();
    await rest(1200);
    const { y, height } = await body(page).boundingBox();
    assert.ok(y > 0 && y + Math.min(height, 60) < 700, 'today is at ' + y);
    assert.ok((await named(page)).startsWith(short(0)), 'the page says ' + await named(page));
    matches(await body(page).inputValue(), /^10:00\n ?창문을/);
    await read();
  }), tap('더 보기'), check(async page => {
    await visible(page, `본문 복사, ${short(6)} · ${LONG.length.toLocaleString('en-US')}자`).waitFor({ timeout: 3000 });
    await visible(page, `이 날짜 일기 삭제, ${short(6)}`).waitFor({ timeout: 3000 });
  })] },
  // A low window with nothing but a folded line of another month: the page is at its newest day, and writes there.
  { ...base, name: 'diary-only-folded', path: `/diary?section=thought&date=${back(90)}&at=1`, storage: storage([[90, OLD], [0, WRITTEN]]), steps: [{ wait: 800 }, check(async page => {
    const line = page.getByLabel(/일 펼치기$/).filter({ visible: true }).last();
    await page.setViewportSize({ width: 360, height: 780 - await feed(page) + 40 });
    await rest(400);
    await feed(page, await line.elementHandle());
    await rest(600);
    assert.ok((await named(page)).startsWith(short(91)), 'the page says ' + await named(page));
  }), snap('line'), check(async page => {
    await start(page).click();
    await rest(1000);
    assert.ok((await named(page)).startsWith(short(91)), 'the page says ' + await named(page));
    await page.setViewportSize({ width: 360, height: 780 });
    await rest(400);
    await press(page, '키보드 내리기');
    assert.deepEqual(await page.evaluate(k => Object.fromEntries(Object.values(JSON.parse(localStorage.getItem(k))).map(e => [e.date, e.content])), entries),
      { [back(90)]: OLD, [back(91)]: '10:00\n', [back(0)]: WRITTEN });
  })] },
  // The top line is as high for the longest date with 오늘 beside it as for today alone, or the days would jump under it.
  ...[['', {}], ['-320', size(320, 700)], ['-320-large', { ...size(320, 700), initScript: base.initScript + largeText }]].map(([name, more]) => (
    { ...base, ...more, name: 'diary-top-line' + name, path: `/diary?section=thought&date=${back(400)}&at=1`, storage: storage([[400, OLD], [0, WRITTEN]]), steps: [{ wait: 800 }, check(async page => {
      assert.match(await named(page), /^\d{4}년 /);
      assert.equal((await look(page)).cut.join(' | '), '', 'cut');
      const then = await feed(page);
      await press(page, '오늘 일기로 돌아가기');
      await rest(900);
      assert.ok((await named(page)).startsWith(short(0)));
      same(await feed(page), then);
      await gone(page, '오늘 일기로 돌아가기');
    })] })),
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
    // Once more, and back at today before that jump has put its cursor.
    await page.locator('[aria-label$=" 날짜 선택"]').filter({ visible: true }).click();
    await rest(600);
    if (day.month !== today.month) await press(page, '이전 달');
    await page.evaluate(() => {
      window.__back = new Promise(done => { const seen = new MutationObserver(() => {
        const key = document.querySelector('[aria-label="오늘 일기로 돌아가기"]');
        if (key) { seen.disconnect(); key.click(); done(true); }
      }); seen.observe(document.body, { childList: true, subtree: true }); });
    });
    await page.getByRole('button', { name: new RegExp(`^${day.month}월 ${day.day}일`) }).filter({ visible: true }).last().click({ timeout: 4000 });
    await page.evaluate(() => window.__back);
    await rest(1200);
    assert.ok((await named(page)).startsWith(short(0)), 'the page says ' + await named(page));
    assert.ok(!await field.evaluate(el => el === document.activeElement), 'the older jump took the cursor');
  })] },
  { ...base, name: 'diary-link', path: `/diary?section=thought&date=${back(4)}&at=1`, steps: [see('오늘'), check(async page => {
    const y = (await page.getByLabel(new RegExp(`^${short(4)} .* 일기 본문$`)).boundingBox()).y;
    assert.ok(y > 100 && y < 500, 'the day is at ' + y);
  })] },
  { ...base, name: 'diary-menu', steps: [tap('더 보기'), check(async page => {
    const { presses, cut } = await look(page);
    const names = presses.map(p => p.name).filter(name => name !== '닫기');
    assert.deepEqual(names, ['일기 검색', 'AI 주제 받기', 'AI랑 읽기', `본문 복사, ${short(0)} · ${WRITTEN.length}자`, '설정', `이 날짜 일기 삭제, ${short(0)}`]);
    assert.equal(cut.join(' | '), '', 'cut: ' + cut.join(' | '));
    const tiles = presses.filter(p => names.slice(0, 3).includes(p.name));
    assert.equal(new Set(tiles.map(p => Math.round(p.y))).size, 1);
    assert.equal(new Set(tiles.map(p => Math.round(p.w))).size, 1);
  })] },
  { ...base, ...size(320, 700), initScript: base.initScript + largeText, name: 'diary-menu-320-large', steps: [tap('더 보기'), check(async page => {
    assert.equal((await look(page)).cut.join(' | '), '', 'cut');
  })] },
  // A low window with large letters: the last line can still be reached.
  { ...base, ...size(640, 340), initScript: base.initScript + largeText, name: 'diary-menu-low', steps: [tap('더 보기'), check(async page => {
    const last = visible(page, `이 날짜 일기 삭제, ${short(0)}`);
    await last.scrollIntoViewIfNeeded();
    const { y, height } = await last.boundingBox();
    assert.ok(y >= 0 && y + height <= 340, 'out of reach at ' + y);
  })] },
  { ...base, name: 'diary-menu-new', storage: storage([]), steps: [tap('더 보기'), check(async page => {
    same(await page.locator('[aria-label^="이 날짜 일기 삭제"], [aria-label^="본문 복사"]').count(), 0);
  })] },
  { ...base, name: 'diary-to-search', steps: [...menu('일기 검색'), { fill: { label: '일기 검색', value: '산책' } }, see(YESTERDAY)] },
  { ...base, name: 'diary-to-read', steps: [...menu('AI랑 읽기'), see('우정잉 일기 기록은 포함되지 않아요.')] },
  { ...base, name: 'diary-to-prompt', steps: [...menu('AI 주제 받기'), see('AI 연결 키가 필요해요.')] },
  { ...base, name: 'diary-to-review', steps: [tap('하루 돌아보기'), { wait: 400 }] },
  // 우정잉 일기: the day, what to write, the last 7 days. Search, the reminder and 설정 are in ⋯.
  { ...rewrite, name: 'rewrite-rest', steps: [calm(8, 'rewrite'), check(async page => { await gone(page, '우정잉 일기 검색'); })] },
  { ...rewrite, ...size(320, 700), initScript: base.initScript + largeText, name: 'rewrite-rest-320-large', steps: [calm(8, 'rewrite')] },
  { ...rewrite, ...size(320, 780), name: 'rewrite-week-320', steps: [check(async page => {
    await page.getByText(/^최근 7일/).last().scrollIntoViewIfNeeded();
    const boxes = await Promise.all((await page.getByLabel(/^\d+월 \d+일, (우정잉|작성|기록)/).filter({ visible: true }).all()).map(day => day.boundingBox()));
    same(boxes.length, 7);
    assert.ok(boxes.every(b => b.width >= 43.9 && b.height >= 44 && b.x >= 0 && b.x + b.width <= 320), JSON.stringify(boxes.map(b => [b.x, b.width])));
  })] },
  { ...rewrite, ...size(1280, 800), name: 'rewrite-rest-tablet', steps: [calm(8, 'rewrite')] },
  { ...rewrite, name: 'rewrite-typed', steps: [{ fill: { label: '솔직한 마음', value: '말이 꼬여서 속상하다.' } }, tap('더 보기'), snap('menu'), { press: 'Escape' }, { wait: 500 },
    check(async page => { same(await visible(page, '솔직한 마음').last().inputValue(), '말이 꼬여서 속상하다.'); }), tap('전날'), snap('yesterday'), tap('오늘'),
    check(async page => { same(await visible(page, '솔직한 마음').last().inputValue(), '말이 꼬여서 속상하다.'); })] },
  { ...rewrite, name: 'rewrite-to-search', steps: [...menu('우정잉 일기 검색'), { wait: 400 }] },
  { ...rewrite, name: 'diary-date-to-rewrite', path: `/diary?section=thought&date=${back(1)}&at=1`,
    steps: [notebook('thought'), choose('rewrite'), notebook('rewrite'), see(past[0][2]), { rejectText: past[0][1] }] },
  // 기록 once more in the tab bar: from any other notebook to 관찰일기, opened by a link or not. From another tab it stays where it was.
  ...['rewrite', 'mistake', 'insight', 'bucket', 'note'].flatMap(section => [['', { path: '/diary' }], ['-link', { path: '/diary?section=' + section + '&at=1' }]]
    .map(([name, more]) => ({ ...base, ...more, storage: { ...storage(), 'dayframe-diary-section': name ? 'thought' : section }, name: 'diary-again-' + section + name, steps: [{ wait: 500 }, check(async page => {
      await notebook(section).measure(page);
      same(await body(page).count(), 0);
      await tab(page, '할 일');
      await tab(page, '기록');
      await notebook(section).measure(page);
      same(await body(page).count(), 0);
      await tab(page, '기록');
      await home(page);
    })] }))),
  // Words that were being written are there when the notebook is opened again.
  ...[['rewrite', '우정잉 일기', '솔직한 마음'], ['mistake', '실수노트', '실수 입력']].map(([section, name, label]) => ({ ...base, path: '/diary', name: 'diary-again-typed-' + section,
    now: writingDay, storage: { ...storage(), 'dayframe-diary-section': section }, steps: [{ wait: 500 }, check(async page => {
      await visible(page, label).last().click();
      await page.keyboard.type('쓰다 만 글');
      await tab(page, '기록');
      await home(page);
      await tab(page, name);
      same(await visible(page, label).last().inputValue(), '쓰다 만 글');
    })] })),
  // On 관찰일기 itself it still goes to today.
  { ...base, name: 'diary-again-today', path: `/diary?section=thought&date=${back(400)}&at=1`, storage: storage([[400, OLD], [0, WRITTEN]]), steps: [{ wait: 800 }, check(async page => {
    assert.match(await named(page), /^\d{4}년 /);
    await tab(page, '기록');
    await rest(900);
    assert.ok((await named(page)).startsWith(short(0)), 'the page says ' + await named(page));
    await home(page);
  })] },
  { ...base, name: 'diary-to-delete', steps: [...menu(`이 날짜 일기 삭제, ${short(0)}`), see('삭제한 일기는 되돌릴 수 없어요.')] },
];
