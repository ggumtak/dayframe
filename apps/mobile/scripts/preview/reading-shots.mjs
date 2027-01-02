// Local-only fixtures. Use the real v1 validators and a fresh account per shot.
import { Temporal } from '@js-temporal/polyfill';
import { ebookKey, editEbook } from '../../../../packages/shared/ebook.ts';
import { readingKey } from '../../../../packages/shared/reading.ts';
import { editReadingBook, editReadingPlan, newReadingBook } from '../../../../packages/shared/readingEdits.ts';
import { TIME_ZONE, USER_ID } from './fixtures.mjs';
import { largeText, rpc, releases } from './record-preview.mjs';
// The app's own words, so a rewording never leaves this script behind.
import * as c from '../../src/features/reading/copy.ts';

const now = Temporal.Now.plainDateISO(TIME_ZONE);
const viewport = { width: 360, height: 760 };
const uid = i => '00000000-0000-4000-8080-' + String(i).padStart(12, '0');
const prefix = 'local/reading-v1/' + USER_ID + '/';
const saved = base => JSON.stringify({ version: 1, revision: 1, base });
const tap = label => ({ click: { label } });
const fill = (label, value) => ({ fill: { label, value } });
const text = expectText => ({ expectText });
const init = rpc + '\n' + releases + '\n' + `(() => {
  const original = window.fetch.bind(window);
  window.fetch = async (url, args) => {
    if (!String(url).startsWith('https://openlibrary.org/')) return original(url, args);
    if (String(url).includes('/search.json')) return Response.json({docs: [
      {key: '/works/OL1W', title: '가을의 우체국', author_name: ['테스트 작가']}
    ]});
    return Response.json({entries: [310, 280].map((number_of_pages, index) => ({
      key: '/books/OL' + (10 + index) + 'M', title: '가을의 우체국', number_of_pages,
      publish_date: String(2024 - index), publishers: ['예시 출판사'], languages: [{key: '/languages/kor'}]
    }))});
  };
})();`;

const checkStrip = { measure: async page => {
  const strip = await page.getByLabel(c.todayOpen, { exact: true }).boundingBox();
  const task = await page.getByText('팀 스탠드업').first().boundingBox();
  // One quiet line under the list: the first task keeps its place on the first screen.
  if (!strip || strip.height < 48 || strip.height > 52 || !task || task.y + task.height > strip.y
    || task.y + task.height > viewport.height) throw Error('Reading line displaced the first task');
} };
/** Today's page as the device keeps it. 할 일 keeps its line, also once the quota is read. */
const recorded = page => ({ measure: async view => {
  await view.waitForFunction(value => Object.keys(localStorage).some(key => key.includes('reading-v1')
    && localStorage.getItem(key).includes('"value":' + value)), page, { timeout: 4000 });
  await view.waitForTimeout(400);
  const lines = await view.getByLabel(c.todayOpen, { exact: true }).filter({ visible: true }).count();
  if (lines !== 1) throw Error('Reading lines: ' + lines);
} });
// Holds every load of the tasks, then lets them all fail.
const heldTasks = `(() => {
  const fetch = window.fetch.bind(window);
  window.tasksFail = window.holdTasks = !!window.failFirst;
  window.fetch = (url, args) => window.holdTasks && /\\/tasks(_with_kind)?\\?/.test(String(url))
    ? new Promise(done => {
      const before = window.failTasks;
      const fail = () => done(Response.json({ error: { code: 'BAD', message: 'x' } }, { status: 400 }));
      window.failTasks = () => { window.tasksFail = true; before?.(); fail(); };
      if (window.tasksFail) fail();
    })
    : fetch(url, args);
})();`;

function data(mode, date = now) {
  const storage = { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID };
  const today = date.toString();
  const start = mode === 'behind' ? date.subtract({ days: 6 }).toString() : today;
  const days = date.daysInMonth - date.day + 1;
  const stamp = (on, n) => ({ on, op: uid(n) });
  const put = page => { storage[prefix + readingKey(page)] = saved(page); };
  const add = (i, title, totalPages, initialPage = 0) => newReadingBook(uid(i), stamp(start, i + 10), i, {
    title, author: null, publisher: null, isbn13: null, totalPages, pageSource: totalPages ? 'manual' : null, sourceId: null,
  }, { startedOn: initialPage ? start : null, initialPage });
  const goal = editReadingPlan(undefined, date.with({ day: 1 }).toString(), stamp(start, 11),
    { target: mode === 'unknown' ? 1 : 3, minimum: 5 });
  if (mode !== 'new' && mode !== 'no-goal') put(goal);
  if (mode === 'new' || mode === 'empty') return storage;
  if (mode === 'oversized') {
    const large = add(1, '천 개의 산책길', 2000);
    for (let i = 0; i < 1025; i++) {
      const day = date.subtract({ days: 1024 - i }).toString();
      large.marks[day] = { head: { ...stamp(day, 100 + i), value: i }, copies: [] };
    }
    put(large);
    return storage;
  }
  const reader = value => {
    storage['local/ebook-v1/' + USER_ID + '/' + ebookKey(uid(1))] = saved(editEbook(undefined, uid(1), uid(60), value));
  };
  if (mode.startsWith('ebook')) {
    const b = add(1, '여름의 작은 도서관', mode === 'ebook-unknown' ? null : 100, 10);
    const corrected = Number(mode.split('-paper-')[1]);
    const typed = mode === 'ebook-saved' || !!corrected;
    const read = typed ? editReadingBook(b, stamp(today, 42), { mark: { day: today, through: 20 } }) : b;
    // Page 20 was 40 of 200 on the e-reader, and then the paper total was corrected.
    put(corrected ? editReadingBook(read, stamp(today, 43), { edition: { ...read.edition.head.value, totalPages: corrected } }) : read);
    if (mode !== 'ebook-new') {
      reader({ total: 200, format: 'ebook', ...(typed && { mark: { day: today, page: 40, total: 200, through: 20 } }) });
    }
    return storage;
  }
  if (mode === 'unknown') {
    put(add(1, '별자리 정원', null));
    return storage;
  }
  const pool = days * (mode === 'behind' ? 86 : 30);
  const firstPages = Math.max(30, Math.ceil(pool * 0.6));
  const first = add(1, '여름의 작은 도서관', 115 + firstPages, 115);
  const second = add(2, '오늘도 맑은 바다', pool - firstPages + 21, 21);
  const logged = editReadingBook(first, stamp(today, 42), { mark: { day: today, through: 127 } });
  if (mode === 'conflict') logged.marks[today].copies.push({ ...stamp(today, 43), value: 123 });
  put(logged);
  put(second);
  put(editReadingBook(add(3, '나무와 산책하는 시간', 216), stamp(start, 18), { finishedOn: start }));
  const practice = { id: uid(40), kind: 'practice', name: '수채화 그리기', createdAt: 1, updatedAt: 1, goal: '동네 풍경을 한 장씩 남기기' };
  const key = 'local/growth-v1/' + USER_ID + '/dayframe-practices-v1';
  storage[key] = mode === 'broken' ? 'bad journal' : saved({ version: 1, items: [practice], deletedIds: [] });
  if (mode === 'protected') storage[prefix + '.protected'] = JSON.stringify([readingKey(logged)]);
  return storage;
}

function shot(name, mode, path, steps, view = {}) {
  // Today's pages depend on the days left in the month, so a scene that names them has a fixed day.
  const day = { new: 25, behind: 19, 'ebook-new': 22 }[mode];
  const date = day ? now.with({ day }) : now;
  const shift = date.since(now).days * 86400000;
  const clock = shift ? 'const baseDate = Date.now.bind(Date); Date.now = () => baseDate() + ' + shift + ';' : '';
  return { name: 'reading-' + name, storage: data(mode, date), path, steps,
    viewport: { ...viewport, width: view.width ?? viewport.width }, deviceScaleFactor: 1,
    initScript: init + '\n' + clock + (view.large ? '\n' + largeText : '') };
}

// The first label in the page also matches a button behind the sheet. Take the one on top.
const last = label => ({ measure: page => page.getByLabel(label, { exact: true }).last().click({ timeout: 3000 }) });
const book = '여름의 작은 도서관';
// 독서 계획 shows the page and its steps. The form with every way to record is behind the book's ⋯.
const form = name => [tap(c.manageBook(name)), { measure: page => page.getByText(c.otherWays, { exact: true }).last().click({ timeout: 3000 }) }];
const log = form(book);
const openHistory = { click: { text: c.history } };
const openGoal = { click: { text: c.monthGoal } };
/** The page in the box of the steps on the screen in front. */
const page = value => ({ measure: async view => {
  const box = view.getByLabel(c.stepPage, { exact: true }).filter({ visible: true }).first();
  for (let i = 0; i < 30 && await box.inputValue() !== String(value); i++) await view.waitForTimeout(100);
  if (await box.inputValue() !== String(value)) throw Error('Shown ' + await box.inputValue() + ', not ' + value);
} });
const part = value => ({ measure: view => view.getByText(value).filter({ visible: true }).first().waitFor({ timeout: 3000 }) });
const todayLog = [c.recordLabel(book, now.toString()), '오늘 · ' + c.logDelta(12, 127)];
// Every way label and box title must be fully visible at any width and text size.
const fits = { measure: async page => {
  const clipped = await page.evaluate(() => [...document.querySelectorAll('[role=radio], [role=radio] *, input')].filter(el => {
    const box = el.getBoundingClientRect();
    return box.left < 0 || box.right > innerWidth || (el.tagName !== 'INPUT' && el.scrollWidth > el.clientWidth + 1);
  }).map(el => el.textContent || el.getAttribute('aria-label')));
  if (clipped.length) throw Error('Clipped: ' + clipped.join(', '));
} };
// At normal text size a button label stays on one line.
const oneLine = { measure: async page => {
  const wrapped = await page.evaluate(() => [...document.querySelectorAll('[role=button] [dir], [role=radio] [dir]')]
    .filter(el => el.offsetParent && el.textContent && el.getBoundingClientRect().height > 30).map(el => el.textContent));
  if (wrapped.length) throw Error('Wrapped: ' + wrapped.join(', '));
} };
// The e-book side as it opens: the page still to type, the total remembered and nothing to save.
const emptyPage = { measure: async page => {
  const value = async label => page.getByLabel(label, { exact: true }).last().inputValue();
  const [read, total] = [await value(c.ebookInput), await value(c.ebookTotalShort)];
  if (read !== '' || total !== '200' || !await page.getByRole('button', { name: c.save, exact: true }).last().isDisabled()) {
    throw Error('Not an empty e-book side: ' + read + ' of ' + total);
  }
} };
/** The page in the box of the steps, and the same page on the device. */
const bookmark = page => ({ measure: async view => {
  await view.waitForFunction(value => Object.keys(localStorage).some(key => key.includes('reading-v1-book')
    && localStorage.getItem(key).includes('"value":' + value + '}')), page, { timeout: 4000 });
  const shown = await view.getByLabel(c.stepPage, { exact: true }).inputValue();
  if (shown !== String(page)) throw Error('Shown ' + shown + ', saved ' + page);
} });
/** Every step stands whole on the screen, at least 44 high, and none lies over another. */
const stepsFit = { measure: async page => {
  const boxes = [];
  for (const label of [...[-10, -1, 1, 10].map(c.stepLabel), c.stepPage]) {
    const box = await page.getByLabel(label, { exact: true }).filter({ visible: true }).first().boundingBox();
    if (!box || box.x < 0 || box.x + box.width > page.viewportSize().width) throw Error('Off the screen: ' + label);
    if (label !== c.stepPage && (box.height < 44 || box.width < 44)) throw Error('Too small: ' + label);
    boxes.push(box);
  }
  if (boxes.some((a, i) => boxes.some((b, j) => i < j && a.x < b.x + b.width && b.x < a.x + a.width
    && a.y < b.y + b.height && b.y < a.y + a.height))) throw Error('Steps overlap');
} };
const quick = (...steps) => ({ measure: async page => {
  // All in one go, faster than a save: none may be lost.
  await page.evaluate(labels => labels.forEach(label => document.querySelector('[aria-label="' + label + '"]').click()), steps.map(c.stepLabel));
} });
/** What can be pressed on 독서 계획, rows of other books aside. */
const few = { measure: async page => {
  const seen = await page.evaluate(() => [...document.querySelectorAll('[role=button], input')]
    .filter(el => el.offsetParent && !el.closest('[aria-hidden=true]')).map(el => el.getAttribute('aria-label') ?? el.textContent));
  if (seen.length > 13) throw Error(seen.length + ' things to press: ' + seen.join(' / '));
} };
const sizes = [320, 360].flatMap(width => [false, true].map(large => ({ width, large })));

export default [
  shot('growth', 'active', '/growth', [page(127), text(book), text('수채화 그리기')]),
  shot('on-track', 'active', '/reading', [text(c.toGo(18)), few]),
  shot('behind', 'behind', '/reading', [text(c.status.behind), openGoal, text(c.goalName), oneLine]),
  shot('empty', 'empty', '/reading', [text(c.status.chooseBook)]),
  shot('unknown', 'unknown', '/reading', [part(c.unknownPages), text(c.fillTotal)]),
  shot('today', 'active', '/', [text(c.quietPage(145)), checkStrip]),
  shot('progress', 'active', '/', [tap(c.todayOpen), text(c.todayComplete(145))]),
  // More pages can still be recorded from 할 일 once today's are read.
  shot('logged', 'active', '/', [tap(c.todayOpen), tap(c.todayComplete(145)), recorded(145), text(c.todayDoneShort)]),
  shot('today-link', 'active', '/', [tap(c.todayOpen), text(c.open), { snap: 'sheet' }, tap(c.open), text(c.nextBooks)]),
  // Leaving would drop a typed page, so the way out waits until it is saved or undone.
  shot('typed-page', 'active', '/', [tap(c.todayOpen), text(c.open), fill(c.inputPage, '130'), { rejectText: c.open }, { snap: 'typed' },
    fill(c.inputPage, '127'), text(c.open), fill(c.inputPage, '130'), tap(c.save), recorded(130), text(c.quietPage(145))]),
  // The day turns while a page is typed. The sheet stays, and what the screen writes by itself is of the new day at once:
  // here the mark of a habit that sits that day out.
  ...[['midnight', '/'], ['midnight-plan', '/morning-plan']].map(([name, path]) => (base => ({
    ...base, now: Date.parse(`${now}T23:57:00+09:00`), storage: { ...base.storage,
      ...(path !== '/' && { ['local/planning-v1/' + USER_ID + '/dayframe-planning-v1']: saved({
        version: 1, enabled: true, openOnBoot: false, quietUntilDone: false, cutoffMinutes: 720 }) }),
      'dayframe-habit-meta-v1': JSON.stringify({ '00000000-0000-4000-8005-000000000002': {
        weekdays: [1, 2, 3, 4, 5, 6, 7].filter(day => day !== now.add({ days: 1 }).dayOfWeek) } }) },
  }))(shot(name, 'active', path, [tap(c.todayOpen), fill(c.inputPage, '130'), { measure: async page => {
    const tomorrow = now.add({ days: 1 }).toString(), marks = [];
    page.on('request', r => { if (r.method() === 'PUT' && r.url().endsWith('/logs/' + tomorrow)) marks.push(r.postDataJSON().status); });
    await page.clock.fastForward(5 * 60_000);
    await page.waitForTimeout(1500);
    const value = await page.getByLabel(c.inputPage, { exact: true }).last().inputValue({ timeout: 2000 });
    if (value !== '130') throw Error('The typed page was lost: ' + value);
    if (path === '/' && marks.join() !== 'frozen') throw Error('Marks of the new day: ' + marks.join());
  } }]))),
  shot('finish-early', 'active', '/', [tap(c.todayOpen), tap(c.finish), text(c.finishCheck),
    { snap: 'ask' }, { click: { text: c.cancel } }, text(c.todayComplete(145)), tap(c.finish), tap(c.finish), text(c.finishToast(book))]),
  shot('keyboard-done', 'active', '/', [tap(c.todayOpen), fill(c.inputPage, '130'), { press: 'Enter' }, recorded(130)]),
  // Refreshing the tasks fails while a page is being typed: the sheet and the number stay.
  (base => ({ ...base, initScript: base.initScript + heldTasks, prepare: db => { db.tasks = []; db.completions = []; } }))(
    shot('refresh-failed', 'active', '/', [text('오늘 할 일이 없어요.'), { measure: async page => {
      await page.evaluate(() => { window.holdTasks = true; });
      await page.keyboard.press('r');
      await page.waitForFunction(() => !!window.failTasks, undefined, { timeout: 4000 });
    } }, tap(c.todayOpen), fill(c.inputPage, '130'), { measure: async page => {
      await page.evaluate(() => { window.failTasks(); });
      await page.getByText('불러오지 못했어요.').first().waitFor({ state: 'attached', timeout: 8000 });
      const value = await page.getByLabel(c.inputPage, { exact: true }).last().inputValue({ timeout: 2000 });
      if (value !== '130') throw Error('The typed page was lost: ' + value);
    } }, { snap: 'typed' }, tap(c.save), recorded(130)])),
  // Nothing of the tasks is on the device and their first load failed: trying again keeps the sheet too.
  (base => ({ ...base, initScript: base.initScript + 'window.failFirst = true;' + heldTasks }))(
    shot('refresh-retry', 'active', '/', [text('불러오지 못했어요.'), tap(c.todayOpen), fill(c.inputPage, '130'), { measure: async page => {
      await page.evaluate(() => {
        window.tasksFail = false;
        window.failTasks = undefined;
        // Away and back, as the app sees it.
        for (const state of ['hidden', 'visible']) {
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
          document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
        }
      });
      await page.waitForFunction(() => !!window.failTasks, undefined, { timeout: 4000 });
      await page.getByText('불러오지 못했어요.').first().waitFor({ state: 'detached', timeout: 4000 });
      const value = () => page.getByLabel(c.inputPage, { exact: true }).last().inputValue({ timeout: 2000 });
      if (await value() !== '130') throw Error('The typed page was lost while trying again');
      await page.evaluate(() => window.failTasks());
      await page.getByText('불러오지 못했어요.').first().waitFor({ state: 'attached', timeout: 4000 });
      if (await value() !== '130') throw Error('The typed page was lost after trying again');
    } }, tap(c.save), recorded(130)])),
  shot('new-goal', 'new', '/reading', [tap(c.startGoal), fill(c.target, '4'), text(c.goalChoice(1, 4))]),
  shot('setup', 'new', '/reading', [tap(c.startGoal), fill(c.target, '4'), tap(c.goalChoice(1, 4)),
    part(c.quota(0, 1)), tap(c.addBook), fill(c.bookTitle, '하늘 정원'), fill(c.total, '200'), last(c.addBook),
    part(c.wholeBook(200)), ...form('하늘 정원'), tap(c.ways.percent), fill(c.inputPercent, '15'),
    text(c.converted(30)), tap(c.save), page(30)]),
  shot('book', 'empty', '/reading', [tap(c.addBook), fill(c.bookTitle, '나무와 산책하는 시간')]),
  shot('editions', 'empty', '/reading', [tap(c.addBook), fill(c.bookTitle, '가을의 우체국'), tap(c.findBook),
    { click: { text: '테스트 작가' } }, text(c.bookLine('가을의 우체국', 310)), text(c.bookLine('가을의 우체국', 280))]),
  shot('history', 'active', '/reading', [openHistory, text(todayLog[1])]),
  shot('corrected', 'active', '/reading', [openHistory, tap(todayLog.join(', ')),
    fill(c.inputPage, '121'), tap(c.save), text(c.toGo(24))]),
  shot('ebook-first', 'ebook-new', '/reading', [...log, { snap: 'before' }, tap(c.ways.ebook), text(c.ebookSetup), { snap: 'switched' },
    fill(c.ebookInput, '40'), fill(c.ebookTotalShort, '200'), text(c.ebookConverted(20)), { snap: 'typed' }, tap(c.save),
    page(20), ...log, text(c.amount(20, 100) + ' · ' + c.ebookAt(40, 200)), text(c.todayCompleteEbook(80))]),
  shot('ebook-goal', 'ebook-new', '/reading', [...log, tap(c.ways.ebook), fill(c.ebookInput, '40'), fill(c.ebookTotalShort, '200'),
    tap(c.todayCompleteEbook(80)), page(40), ...log, text(c.ebookInput), emptyPage]),
  ...[80, 120].map(total => shot('ebook-paper-corrected-' + total, 'ebook-paper-' + total, '/reading', [...log, text(c.ebookInput), emptyPage,
    { rejectText: c.correction }, { rejectText: c.finish }])),
  shot('ebook-over', 'ebook-saved', '/reading', [tap(c.ebookLog), fill(c.ebookInput, '240'), text(c.ebookOver(200))]),
  shot('ebook-resized', 'ebook-saved', '/reading', [...log, fill(c.ebookTotalShort, '400'), { rejectText: c.ebookConverted(10) }, { snap: 'typed' },
    fill(c.ebookInput, '120'), text(c.ebookConverted(30)), tap(c.save), page(30)]),
  shot('ebook-total-done', 'ebook-new', '/reading', [...log, tap(c.ways.ebook), fill(c.ebookInput, '40'), fill(c.ebookTotalShort, '200'),
    { press: 'Enter' }, page(20)]),
  shot('ebook-paper', 'ebook-saved', '/reading', [...log, tap(c.ways.through), fill(c.inputPage, '30'), tap(c.save), page(30)]),
  shot('ebook-unknown', 'ebook-unknown', '/reading', [...log, tap(c.ways.ebook), text(c.ebookUnknown), { snap: 'asked' }, last(c.fillTotal), text(c.ebookTotalHelp)]),
  shot('ebook-edit', 'ebook-saved', '/reading', [tap(c.manageBook(book)), tap(c.editBook), { snap: 'saved' }, fill(c.ebookTotal, '0'), tap(c.save), text(c.ebookTotalError)]),
  ...sizes.flatMap(size => {
    const name = size.width + (size.large ? '-large' : '');
    return [
      shot('ways-' + name, 'ebook-new', '/reading', [...log, text(c.wayTitle), fits, { snap: 'paper' }, tap(c.ways.more), fits, { snap: 'more' },
        tap(c.ways.percent), fits, { snap: 'percent' }, tap(c.ways.ebook), fits], size),
      shot('ways-ebook-' + name, 'ebook-saved', '/reading', [...log, text(c.ebookConverted(20)), fits, ...(size.large ? [] : [oneLine])], size),
      shot('form-' + name, 'ebook-saved', '/reading', [tap(c.manageBook(book)), tap(c.editBook), fits], size),
    ];
  }),
  // Today's share in one tap, and its undo.
  shot('reach', 'active', '/reading', [tap(c.reach(145)), bookmark(145), text(c.todayDone), { snap: 'done' }, tap(c.undo), bookmark(127)]),
  shot('finish-now', 'ebook-new', '/reading', [fill(c.stepPage, '100'), { press: 'Enter' }, text(c.status.confirmFinish), { snap: 'last' },
    tap(c.finishNow), text(c.finished), { snap: 'said' }]),
  // Another book comes up with one tap. Recording it keeps it there, also back on the page it began with.
  shot('pick', 'active', '/reading', [tap(c.pickBook('오늘도 맑은 바다')), page(21), tap(c.pickBook(book)), page(127), tap(c.pickBook('오늘도 맑은 바다')),
    tap(c.stepLabel(1)), bookmark(22), tap(c.stepLabel(-1)), page(21), { measure: async view => {
      await view.waitForTimeout(300);
      if (await view.getByLabel(c.stepPage, { exact: true }).inputValue() !== '21') throw Error('The book changed under the finger');
    } }]),
  // A page still being typed is saved as another book takes its place, and that book stays.
  shot('pick-typing', 'active', '/reading', [fill(c.stepPage, '131'), text(c.save), { snap: 'typing' }, tap(c.pickBook('오늘도 맑은 바다')), page(21),
    { measure: view => view.waitForTimeout(400) }, page(21), tap(c.pickBook(book)), page(131)]),
  shot('typed-save', 'active', '/reading', [fill(c.stepPage, '140'), tap(c.save), bookmark(140), text(c.reach(145))]),
  // Without a goal the page still moves.
  shot('no-goal', 'no-goal', '/reading', [text(c.startGoal), tap(c.stepLabel(10)), page(137)]),
  shot('growth-steps', 'active', '/growth', [stepsFit, tap(c.stepLabel(10)), bookmark(137), text(c.toGo(8))]),
  shot('steps', 'active', '/reading', [stepsFit, bookmark(127), tap(c.stepLabel(1)), bookmark(128), quick(10, 10, 1, 1, -10, -1), bookmark(139)]),
  shot('steps-floor', 'active', '/reading', [quick(-10, -10), page(115), { measure: async page => {
    if (!await page.getByLabel(c.stepLabel(-1), { exact: true }).isDisabled()) throw Error('Below the first page');
  } }]),
  shot('steps-typed', 'active', '/reading', [fill(c.stepPage, '131'), { press: 'Enter' }, bookmark(131),
    // A step while a number is typed counts from that number.
    fill(c.stepPage, '140'), tap(c.stepLabel(1)), bookmark(141)]),
  shot('steps-bad', 'active', '/reading', [fill(c.stepPage, '3'), { press: 'Enter' }, { measure: async page => {
    await page.getByText('115쪽부터').waitFor({ timeout: 3000 });
  } }, bookmark(127)]),
  shot('steps-left', 'active', '/growth', [tap(c.open), fill(c.stepPage, '133'), tap(c.back), { measure: async page => {
    await page.waitForFunction(() => Object.keys(localStorage).some(key => key.includes('reading-v1-book')
      && localStorage.getItem(key).includes('"value":133}')), undefined, { timeout: 4000 });
  } }]),
  ...sizes.map(size => shot('growth-' + size.width + (size.large ? '-large' : ''), 'active', '/growth', [stepsFit], size)),
  ...sizes.map(size => shot('steps-' + size.width + (size.large ? '-large' : ''), 'active', '/reading', [stepsFit], size)),
  shot('reorder', 'active', '/reading', [tap(c.manageBook(book)), tap(c.reorder), tap(c.up('오늘도 맑은 바다')), text(c.reorderDone)]),
  shot('finish', 'unknown', '/reading', [...form('별자리 정원'), tap(c.finish), text(c.finished), { snap: 'said' }, text(c.status.complete)]),
  shot('conflict', 'conflict', '/reading', [{ click: { text: c.review } }, text(c.keep)]),
  shot('resolved', 'conflict', '/reading', [{ click: { text: c.review } }, { click: { text: c.marks(123) } },
    tap(c.keep), text(c.toGo(22)), { rejectText: c.review }]),
  shot('protected', 'protected', '/reading', [text(c.protectedTitle)]),
  shot('oversized', 'oversized', '/reading', [tap(c.retry), text(c.tooLarge)]),
  shot('journal-error', 'broken', '/growth', [text('연습 기록을 열 수 없어요.'), tap(c.open), text(c.nextBooks)]),
];
