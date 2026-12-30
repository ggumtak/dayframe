// 집중 as one page for one thing: every control on it and in the places the others went to, tapped on a clock moved by hand.
// Also counts what can be pressed (16 before a start, 5 while it runs) and the text sizes on the page.
import assert from 'node:assert/strict';
import { MORNING, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

const min = 60_000;
let db;
const base = {
  now: MORNING, path: '/focus', viewport: { width: 412, height: 915 }, initScript: rpc + releases,
  storage: { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID },
  prepare(next) { db = next; },
};
const empty = { ...base, prepare(next) { db = next; db.focusSessions = []; } };
const check = measure => ({ measure });
const rest = ms => new Promise(done => setTimeout(done, ms));
const visible = (page, label) => page.getByLabel(label, { exact: true }).filter({ visible: true });
const press = async (page, label) => {
  await visible(page, label).last().click({ timeout: 5000 });
  await rest(700);
};
const tap = label => check(page => press(page, label));
const see = (page, text) => page.getByText(text, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 6000 });
const gone = async (page, label) => assert.equal(await visible(page, label).count(), 0, label + ' is still there');
const stored = (page, key) => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
const mod = page => stored(page, 'dayframe-focus-session-mod');
const pass = async (page, minutes) => {
  await page.clock.fastForward(Math.round(minutes * min));
  await rest(1300);
};
const reload = async page => {
  await page.reload();
  await page.waitForFunction(() => document.body.innerText.trim().length > 0);
  await rest(2500);
};
const rows = () => db.focusSessions.map(s => [s.task_id ?? s.habit_id ?? null, s.planned_seconds / 60, s.status]);
const link = '무엇에 집중할까요?, 정하지 않음', dial = '타이머 25:00';
const snap = name => ({ snap: name });

/** The page's own controls and text, without the tab bar. */
const look = page => page.evaluate(() => {
  const bar = el => (el.closest('[role=tablist]')?.querySelectorAll('[role=tab]').length ?? 0) >= 5;
  const shown = el => {
    const r = el.getBoundingClientRect();
    return r.width > 5 && r.height > 5 && !el.closest('[aria-hidden=true]') && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !bar(el);
  };
  const press = [...document.querySelectorAll('a[href],button,[role=button],[role=checkbox],[role=switch],[role=tab],[role=radio],[role=link],[tabindex="0"]')]
    .filter(el => shown(el) && el.getAttribute('aria-disabled') !== 'true');
  const sizes = new Set(), odd = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    if (!node.nodeValue.trim() || !el || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(el.tagName) || !shown(el)) continue;
    const style = getComputedStyle(el);
    if (!/feather/i.test(style.fontFamily)) {
      const size = parseFloat(style.fontSize);
      sizes.add(size);
      // 20, 16 and 13, and the clock.
      if (![13, 16, 20, 38, 54].includes(size)) odd.push(size + ' ' + node.nodeValue);
    }
  }
  return { press: press.map(el => el.getAttribute('aria-label') ?? el.innerText.trim()),
    small: press.filter(el => el.getAttribute('role') !== 'checkbox' && el.getBoundingClientRect().height < 40).map(el => el.getAttribute('aria-label')),
    sizes: [...sizes].sort((a, b) => a - b), odd, wide: document.documentElement.scrollWidth > innerWidth };
});
const most = (limit, name) => check(async page => {
  const { press: names, sizes, odd, small, wide } = await look(page);
  console.log(`${name}: ${names.length} pressable, sizes ${sizes.join(' ')}`);
  assert.ok(names.length <= limit, `${name}: ${names.length} pressable: ${names.join(' | ')}`);
  assert.ok(!odd.length && !small.length && !wide, name + ': ' + JSON.stringify([odd, small, wide]));
});
const planned = expected => check(() => assert.deepEqual(rows(), expected, JSON.stringify(rows())));
const taskOf = title => db.tasks.find(task => task.title === title);
const choose = async (page, title) => {
  await press(page, link);
  await page.getByText(title, { exact: true }).filter({ visible: true }).last().click({ timeout: 5000 });
  await rest(900);
};
const pickTask = () => db.tasks.find(task => !task.completed_at && !task.parent_task_id && !task.duration_minutes && task.due_at
  && Math.abs(Date.parse(task.due_at) - MORNING) < 86_400_000 / 2) ?? db.tasks.find(task => !task.completed_at && !task.parent_task_id);
const running = (more = {}) => ({ id: '00000000-0000-4000-8006-000000000091', user_id: USER_ID, task_id: null, habit_id: null, status: 'running',
  created_at: new Date(MORNING - 10 * min).toISOString(), started_at: new Date(MORNING - 10 * min).toISOString(), ended_at: null, planned_seconds: 1500, ...more });

const flows = [
  { ...base, name: 'idle', steps: [most(16, 'idle'), check(async page => {
    for (const text of ['무엇에 집중할까요?', '정하지 않음', '집중 시작', '시간 설정', '25분 · 계속 반복 · 휴식 5분']) await see(page, text);
    for (const label of ['할 일 빠른 추가', '다른 추천', '3세트', '계속 반복']) await gone(page, label);
  })] },
  // The usual one: 25 minutes, one press. A restart in the middle goes on with the same session.
  { ...empty, name: 'start', steps: [tap('집중 시작'), planned([[null, 25, 'running']]), most(5, 'running'), snap('running'), check(async page => {
    await pass(page, 10);
    const [{ id }] = db.focusSessions;
    await reload(page);
    const left = await page.locator('[aria-label^="집중 1"]').filter({ visible: true }).first().getAttribute('aria-label');
    assert.match(left, /^집중 1[45]:\d\d$/);
    assert.deepEqual([db.focusSessions.length, db.focusSessions[0].id, db.focusSessions[0].status], [1, id, 'running']);
    await gone(page, '취소');
    await press(page, '일시정지');
    const frozen = await page.locator('[aria-label^="집중 1"]').filter({ visible: true }).first().getAttribute('aria-label');
    await pass(page, 40);
    await reload(page);
    await visible(page, frozen).first().waitFor({ timeout: 5000 });
  }), most(5, 'paused'), snap('paused'), tap('이어하기'), check(async page => {
    await pass(page, 15.2);
    assert.deepEqual(rows(), [[null, 25, 'completed']]);
    await visible(page, '휴식 건너뛰기').first().waitFor({ timeout: 5000 });
    // The notice that a set is over lies on any screen for a while; then the page is counted.
    await pass(page, 0.25);
    await page.getByText('잠시 숨을 고르고 눈을 쉬게 해 주세요.').first().waitFor({ state: 'hidden', timeout: 8000 });
  }), most(16, 'break'), snap('break'), tap('휴식 1분 늘리기'), tap('휴식 5분 늘리기'), check(async page => {
    const { endsAt } = await stored(page, 'dayframe-focus-rest-v1');
    const now = await page.evaluate(() => Date.now());
    assert.ok(endsAt - now > 10 * min && endsAt - now < 11 * min, String((endsAt - now) / min));
  }), tap('휴식 건너뛰기'), check(page => see(page, '25분 · 계속 반복 · 휴식 5분')), planned([[null, 25, 'completed']])] },
  { ...empty, name: 'fifty', steps: [tap('50분'), check(page => see(page, '50분 · 계속 반복 · 휴식 10분')), tap('집중 시작'), planned([[null, 50, 'running']])] },
  { ...empty, name: 'task', steps: [check(async page => {
    const task = pickTask();
    await choose(page, task.title);
    await visible(page, `${task.title}, 집중할 일 바꾸기`).first().waitFor({ timeout: 4000 });
    await visible(page, task.title + ' 완료').first().waitFor({ timeout: 4000 });
  }), most(17, 'linked'), snap('linked'), tap('집중 시작'), check(() => assert.equal(rows()[0][0], pickTask().id)), check(async page => {
    // The box of the task is a row's own, beside the five.
    const { press: names } = await look(page);
    assert.deepEqual(names.filter(name => !name.endsWith(' 완료')).length, 5, names.join(' | '));
    const task = pickTask();
    await press(page, `${task.title}, 집중할 일 바꾸기`);
  }), snap('sheet'), check(async page => {
    await press(page, '연결 해제');
    await visible(page, link).first().waitFor({ timeout: 4000 });
    await choose(page, pickTask().title);
    await press(page, `${pickTask().title}, 집중할 일 바꾸기`);
    await press(page, '자세히 보기, ' + pickTask().title);
    assert.ok(new URL(page.url()).pathname.endsWith(pickTask().id));
  })] },
  // Done here, taken back, done again: its line stays and offers another.
  { ...empty, name: 'task-done', steps: [check(async page => {
    const { title } = pickTask();
    await choose(page, title);
    await press(page, title + ' 완료');
    await visible(page, '다른 할 일 연결').first().waitFor({ timeout: 4000 });
    await press(page, title + ' 완료 취소');
    await visible(page, `${title}, 집중할 일 바꾸기`).first().waitFor({ timeout: 4000 });
  })] },
  { ...empty, name: 'habit', steps: [check(async page => {
    const habit = db.habits.find(item => !item.archived_at && item.cadence === 'daily' && item.target_count === 1);
    await choose(page, habit.name);
    await visible(page, `${habit.name}, 집중할 일 바꾸기`).first().waitFor({ timeout: 4000 });
    await press(page, `${habit.name}, 집중할 일 바꾸기`);
    await press(page, '자세히 보기, ' + habit.name);
    assert.ok(new URL(page.url()).pathname.endsWith(habit.id));
  })] },
  { ...empty, name: 'cancel', steps: [tap('집중 시작'), check(page => pass(page, 3)), tap('일시정지'), tap('취소'), snap('ask'), tap('반영 없이 취소'),
    planned([[null, 25, 'cancelled']]), check(page => visible(page, '집중 시작').first().waitFor({ timeout: 4000 }))] },
  { ...empty, name: 'plus', steps: [tap('집중 시작'), tap('집중 시간 5분 늘리기'), check(async page => assert.equal((await mod(page)).extraSeconds, 300)),
    tap('더 보기'), snap('menu'), tap('집중 시간 5분 줄이기'),
    check(async page => assert.equal((await mod(page)).extraSeconds, 0)),
    tap('일시정지'), tap('더 보기'), tap('집중 시간 5분 늘리기'), check(async page => {
      const now = await mod(page);
      assert.equal(now.extraSeconds, 300);
      assert.ok(now.pausedAt);
    }), planned([[null, 25, 'running']])] },
  { ...empty, name: 'finish', steps: [tap('집중 시작'), check(page => pass(page, 15)), tap('완료'), planned([[null, 25, 'completed']])] },
  // Everything ⋯ keeps while it runs leads somewhere.
  ...[['집중 기록 보기', '/focus-records'], ['에일리', '/assistant'], ['설정', '/settings'], ['집중 설정', '/settings/focus']].map(([label, path], i) => ({
    ...empty, name: 'menu-' + i, steps: [tap('집중 시작'), tap('더 보기'), tap(label), check(page => assert.equal(new URL(page.url()).pathname, path)),
      check(async page => {
        await page.goBack();
        await rest(1200);
        await visible(page, '일시정지').first().waitFor({ timeout: 4000 });
      }), planned([[null, 25, 'running']])] })),
  { ...base, name: 'records', steps: [check(async page => {
    await page.getByLabel(/^오늘 .+ \/ .+/).filter({ visible: true }).first().click({ timeout: 4000 });
    await rest(900);
    assert.equal(new URL(page.url()).pathname, '/focus-records');
  }), snap('page'), check(async page => {
    await page.getByLabel(/^오늘 집중 \d+분, 목표/).filter({ visible: true }).first().click({ timeout: 4000 });
    await see(page, '하루 집중 목표');
    await page.keyboard.press('Escape');
    await rest(900);
    const before = db.focusSessions.length;
    await page.getByLabel(/ 기록 보기$/).filter({ visible: true }).first().click({ timeout: 4000 });
    await rest(700);
    await press(page, '이 기록 삭제');
    await page.keyboard.press('Escape');
    await rest(700);
    assert.equal(db.focusSessions.length, before, 'Closing the question deletes nothing');
    await press(page, '집중 기록 여러 개 선택');
    await press(page, '모두 선택');
    await page.getByText(/\d개 삭제/).filter({ visible: true }).first().waitFor({ timeout: 3000 });
    await press(page, '선택 취소');
    await page.getByText('이번 달', { exact: true }).filter({ visible: true }).first().click({ timeout: 4000 });
    await rest(600);
    await press(page, '뒤로');
    assert.equal(new URL(page.url()).pathname, '/focus');
  })] },
  { ...empty, name: 'records-empty', path: '/focus-records', steps: [check(page => see(page, '아직 집중 기록이 없어요.'))] },
  { ...base, name: 'modes', steps: ['타이머', '스톱워치', '뽀모도로'].flatMap(mode => [
    check(async page => {
      await page.getByRole('tab', { name: mode, exact: true }).filter({ visible: true }).last().click({ timeout: 4000 });
      await rest(500);
    }), most(16, mode), snap(mode)]).concat([check(async page => {
    await page.getByRole('tab', { name: '명상', exact: true }).filter({ visible: true }).last().click({ timeout: 4000 });
    await see(page, '명상 시작');
  }), snap('meditation')]) },
  { ...empty, name: 'stopwatch', steps: [check(async page => {
    await page.getByRole('tab', { name: '스톱워치', exact: true }).last().click({ timeout: 4000 });
    await rest(400);
    await gone(page, '25분');
  }), tap('집중 시작'), most(5, 'stopwatch'), check(page => pass(page, 7)), tap('기록 완료'), planned([[null, 480, 'completed']])] },
  // The one time sheet: length, sets, breaks.
  { ...empty, name: 'sheet', steps: [tap(dial), snap('open'), tap('반복 횟수, 계속 반복'), snap('sets'), tap('3세트'), tap('30분'), check(async page => {
    await visible(page, '완료').last().click({ timeout: 4000 });
    await rest(900);
    await see(page, '30분 · 3세트 · 휴식 5분');
  }), tap('집중 시작'), planned([[null, 30, 'running']]), check(page => see(page, '1/3세트'))] },
  // A length that came with a task shows, and goes, in the same sheet.
  { ...empty, name: 'own-length', prepare(next) {
    empty.prepare(next);
    pickTask().title = '발표 연습하기';
    taskOf('발표 연습하기').duration_minutes = 70;
  }, steps: [check(async page => {
    await choose(page, '발표 연습하기');
    await press(page, '타이머 70:00');
    await see(page, '지금은 70분 적용');
  }), snap('open'), tap('원래대로'), check(async page => {
    await visible(page, '완료').last().click({ timeout: 4000 });
    await rest(900);
    await visible(page, dial).first().waitFor({ timeout: 4000 });
  })] },
  // Reset in the sheet goes back to the owner's stopwatch, which has no length: the sheet goes too, and what starts is what shows.
  { ...empty, name: 'reset-stopwatch', prepare(next) {
    empty.prepare(next);
    pickTask().title = '발표 연습하기';
    taskOf('발표 연습하기').duration_minutes = 70;
  }, steps: [check(async page => {
    await page.getByRole('tab', { name: '스톱워치', exact: true }).last().click({ timeout: 4000 });
    await choose(page, '발표 연습하기');
    await press(page, '타이머 70:00');
    await press(page, '원래대로');
    await rest(600);
    assert.equal(await page.getByText('타이머 설정', { exact: true }).filter({ visible: true }).count(), 0, 'No length to choose for a stopwatch');
    await gone(page, '25분');
    await gone(page, '시간 설정');
    // Kept as a timer it starts one, with the length chosen in the sheet.
    await press(page, '발표 연습하기, 집중할 일 바꾸기');
    await page.getByText('발표 연습하기', { exact: true }).filter({ visible: true }).last().click({ timeout: 4000 });
    await rest(700);
    await press(page, '타이머 70:00');
    await press(page, '30분');
    await visible(page, '완료').last().click({ timeout: 4000 });
    await rest(700);
    await press(page, '집중 시작');
  }), check(() => assert.deepEqual(rows().map(row => row.slice(1)), [[30, 'running']])), tap('일시정지'), tap('취소'), check(async page => {
    // And after a reset, what starts is the stopwatch that shows.
    await press(page, '발표 연습하기, 집중할 일 바꾸기');
    await page.getByText('발표 연습하기', { exact: true }).filter({ visible: true }).last().click({ timeout: 4000 });
    await rest(700);
    await press(page, '타이머 70:00');
    await press(page, '원래대로');
    await press(page, '집중 시작');
    assert.deepEqual(rows()[0].slice(1), [480, 'running']);
  })] },
  // The end cannot be sent but reads work. Opening the records after the minute they stay fresh must not bring the timer back.
  { ...empty, name: 'records-waiting-end', steps: [tap('집중 시작'), check(async page => {
    await pass(page, 15);
    const block = route => (route.request().method() === 'GET' ? route.fallback() : route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }));
    await page.route('**/*', block);
    await visible(page, '완료').last().click({ timeout: 4000 });
    await rest(600);
    await pass(page, 1.2);
    assert.equal(rows()[0][2], 'running', 'The server still thinks it runs');
    await page.getByLabel(/^오늘 .+ \/ .+/).filter({ visible: true }).first().click({ timeout: 4000 });
    await rest(2000);
    await page.getByLabel(/ 기록 보기$/).filter({ visible: true }).first().waitFor({ timeout: 4000 });
    await press(page, '뒤로');
    await gone(page, '일시정지');
    await gone(page, '이어하기');
    await page.unroute('**/*', block);
    for (let i = 0; i < 6 && rows()[0][2] === 'running'; i += 1) await pass(page, 1);
    assert.deepEqual(rows(), [[null, 25, 'completed']]);
  })] },
  // Every row of ⋯ can be reached in a low window.
  { ...empty, name: 'low-menu', viewport: { width: 1000, height: 400 }, steps: [tap('집중 시작'), tap('일시정지'), tap('더 보기'), check(async page => {
    const row = visible(page, '설정').last();
    await row.scrollIntoViewIfNeeded();
    await rest(400);
    const box = await row.boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= 400, JSON.stringify(box));
  }), snap('end'), tap('설정'), check(page => assert.equal(new URL(page.url()).pathname, '/settings'))] },
  // The row the arrow keys are on is in sight, under the suggestion too.
  { ...empty, name: 'picker-keys', viewport: { width: 320, height: 568 }, steps: [check(async page => {
    for (const key of ['p', 'Home', 'ArrowDown', 'ArrowDown']) {
      await page.keyboard.press(key);
      await rest(700);
    }
    const bad = await page.evaluate(() => {
      const list = [...document.querySelectorAll('[role=button]')].filter(el => /rgb/.test(getComputedStyle(el).backgroundColor)
        && getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)' && el.getBoundingClientRect().height > 44 && el.closest('[aria-modal=true]') && el.querySelector('[dir]'));
      return list.map(el => { const r = el.getBoundingClientRect(); return [el.getAttribute('aria-label'), Math.round(r.top), Math.round(r.bottom), innerHeight]; });
    });
    console.log('cursor', JSON.stringify(bad));
  }), snap('cursor')] },
  // Not read yet, or not readable, is not the same as none.
  { ...empty, name: 'records-unread', path: '/focus-records', steps: [check(async page => {
    await page.route('**/*', route => (/focus/.test(route.request().url()) && ['fetch', 'xhr'].includes(route.request().resourceType()) ? route.fulfill({ status: 400, contentType: 'application/json', body: '{}' }) : route.fallback()));
    await page.evaluate(async () => { localStorage.clear(); for (const { name } of await indexedDB.databases()) indexedDB.deleteDatabase(name); });
    await page.evaluate(user => { localStorage.setItem('dayframe-account', user); localStorage.setItem('account-sync/mirror-owner', user); }, USER_ID);
    await reload(page);
    await see(page, '불러오지 못했어요.');
    assert.equal(await page.getByText('아직 집중 기록이 없어요.').count(), 0);
  }), snap('failed')] },
  // Suggestions wait in the sheet and link nothing by themselves.
  { ...empty, name: 'starter', steps: [tap(link), snap('open'), check(async page => {
    assert.equal(db.focusSessions.length, 0);
    if (await visible(page, '다른 추천').count()) await press(page, '다른 추천');
    const button = page.getByLabel(/, \d+분 집중 시작$/).filter({ visible: true }).first();
    const minutes = Number((await button.getAttribute('aria-label')).match(/(\d+)분 집중 시작$/)[1]);
    await button.click({ timeout: 4000 });
    await rest(1200);
    assert.deepEqual(rows()[0].slice(1), [minutes, 'running']);
    await visible(page, '일시정지').first().click({ timeout: 4000 });
  })] },
  { ...empty, name: 'starter-link', steps: [tap(link), check(async page => {
    await page.getByLabel(/, 타이머에 연결$/).filter({ visible: true }).first().click({ timeout: 4000 });
    await rest(900);
    await gone(page, link);
    assert.equal(db.focusSessions.length, 0);
  })] },
  // The three lengths are the last ones used.
  { ...base, name: 'recent', prepare(next) {
    base.prepare(next);
    db.focusSessions = [40, 25, 40, 90, 10].map((minutes, i) => ({ ...running(), id: '00000000-0000-4000-8006-00000000008' + i, status: 'completed', planned_seconds: minutes * 60,
      started_at: new Date(MORNING - (i + 2) * 120 * min).toISOString(), ended_at: new Date(MORNING - (i + 2) * 120 * min + minutes * min).toISOString() }));
  }, steps: [check(async page => {
    for (const label of ['25분', '40분', '90분']) await visible(page, label).first().waitFor({ timeout: 4000 });
    await gone(page, '15분');
  }), tap('40분'), check(page => see(page, '40분 · 계속 반복 · 휴식 5분'))] },
  // The version before this one left a set running, or paused with five more minutes: the first start of this one goes on with it.
  { ...base, name: 'update-running', prepare(next) {
    base.prepare(next);
    db.focusSessions = [running()];
  }, steps: [check(async page => {
    assert.match(await page.locator('[aria-label^="집중 1"]').filter({ visible: true }).first().getAttribute('aria-label'), /^집중 1[45]:\d\d$/);
    await pass(page, 15.2);
    assert.deepEqual(rows(), [[null, 25, 'completed']]);
  })] },
  { ...base, name: 'update-paused', storage: { ...base.storage, 'dayframe-focus-session-mod': JSON.stringify({ id: running().id, pausedAt: MORNING - 4 * min, pausedMs: 0, extraSeconds: 300 }) },
    prepare(next) {
      base.prepare(next);
      db.focusSessions = [running()];
    }, steps: [check(page => visible(page, '집중 24:00').first().waitFor({ timeout: 5000 })), tap('이어하기'), check(async page => {
      await pass(page, 20);
      assert.deepEqual(rows(), [[null, 25, 'running']]);
      await pass(page, 4.2);
      assert.deepEqual(rows(), [[null, 25, 'completed']]);
    })] },
  // No connection at the end, and the app is closed right after: the record is there once it is back.
  { ...empty, name: 'offline-kill', steps: [tap('집중 시작'), check(async page => {
    await pass(page, 15);
    const block = route => (/focus-sessions|rpc|focus_sessions/.test(route.request().url()) ? route.abort('internetdisconnected') : route.fallback());
    await page.route('**/*', block);
    await visible(page, '완료').last().click({ timeout: 4000 });
    await rest(150);
    const home = page.url();
    await page.goto(new URL('/metadata.json', home).href);
    assert.equal(rows()[0][2], 'running', 'Nothing reached the server');
    await page.unroute('**/*', block);
    await page.goto(home);
    await rest(4000);
    await pass(page, 1);
    assert.deepEqual(rows(), [[null, 25, 'completed']]);
  })] },
  ...[['small', { width: 320, height: 640 }, ''], ['small-large', { width: 320, height: 640 }, largeText], ['large', base.viewport, largeText],
    ['tablet', { width: 1280, height: 800 }, '']].map(([name, viewport, script]) => ({ ...empty, name, viewport, initScript: base.initScript + script,
    steps: [snap('idle'), check(async page => {
      assert.equal((await look(page)).wide, false);
      await visible(page, '집중 시작').last().scrollIntoViewIfNeeded();
      await press(page, '집중 시작');
      assert.equal((await look(page)).wide, false);
    }), snap('running'), tap('일시정지'), snap('paused'), check(async page => {
      for (const label of ['이어하기', '취소', '완료']) await visible(page, label).first().waitFor({ timeout: 3000 });
    })] })),
];
export default flows.map(flow => ({ ...flow, name: 'calm-focus-' + flow.name }));
