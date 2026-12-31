// 예정 and 여러 날로 나누기: what stands on each at rest, and that everything that moved is still reached. Run light and dark:
//   node scripts/preview/run.mjs --shots scripts/preview/plan-calm-shots.mjs --out <dir> [--dark]
import assert from 'node:assert/strict';

import { createFixtures, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

// The days are written out below (12월 30일, 1월 1일, 이번 주 with 모레 in it), so the clock stands on that Wednesday whenever this runs.
const MORNING = Date.parse('2026-12-30T10:00:00+09:00');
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

/** A phone at 200%: the letters are drawn twice as large, and the app is told so (react-native-web always says 1). */
const twice = { measure: async page => {
  await page.route(/\/_expo\/static\/js\/.*\.js/, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replaceAll('fontScale:1', 'fontScale:2') });
  });
  await page.reload();
  await page.waitForTimeout(1500);
} };
const apart = async (page, today, name) => {
  const button = await seen(page, today).boundingBox(), range = await text(page, name).boundingBox();
  assert.ok(button.y >= range.y + range.height - 1 || button.x >= range.x + range.width, JSON.stringify([button, range]));
};

/** The database behind the page: what was really saved. */
let db;
const keep = { prepare: data => { db = data; } };
const none = data => { db = data; data.me.new_task_date = 'none'; };
const add = (title, due) => async page => {
  await press(page, '할 일 빠른 추가');
  await page.getByRole('textbox').filter({ visible: true }).last().fill(title);
  await press(page, '할 일 추가');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  const saved = db.tasks.find(task => task.title === title);
  assert.ok(saved, 'not saved');
  assert.equal(saved.due_at && new Date(Date.parse(saved.due_at) + 9 * 3_600_000).toISOString().slice(0, 10), due);
};
const FAR = '모임 장소 예약';
const far = data => { db = data; data.tasks.push({ ...data.tasks[0], id: '00000000-0000-4000-8098-000000000001', title: FAR, notes: null, project_id: null,
  section_id: null, due_at: new Date(MORNING + 12 * day).toISOString() }); };
const hold = async (page, title) => {
  await page.getByText(title).filter({ visible: true }).first().click({ delay: 700 });
  await says(page, '1개 선택됨');
};
const free = page => says(page, '0개 선택됨');
const later = page => page.getByLabel(/^1월 \d+일 이후/).filter({ visible: true }).click();

/** A subtask with its own day behind the fold, under a task that stays in view. */
const child = data => { far(data); data.tasks.at(-1).parent_task_id = data.tasks[0].id; };
const REPEAT = '공과금 내기';
const monthly = data => { const due = new Date(MORNING - 15 * day).toISOString(); data.tasks.push({ ...data.tasks[0], id: '00000000-0000-4000-8098-000000000002', title: REPEAT,
  notes: null, project_id: null, section_id: null, due_at: due, recurrence_rule: 'FREQ=MONTHLY', recurrence_mode: 'schedule', recurrence_anchor_at: due }); };
/** Turning the wheel, as a finger does, brings the first and the last button of the open sheet into view. */
const reach = async page => {
  const { width, height } = page.viewportSize();
  await page.mouse.move(width / 2, height - 60);
  for (const [turn, index] of [[2000, -1], [-2000, 0]]) {
    await page.mouse.wheel(0, turn);
    await page.waitForTimeout(400);
    const b = (await buttons(page)).at(index);
    assert.ok(b.y >= 0 && b.y + b.h <= height, JSON.stringify(b));
  }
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
    assert.deepEqual((await buttons(page)).map(b => b.name), ['여러 개 선택', '주간 비교', '오늘로 이동', '검색']);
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
    assert.deepEqual((await buttons(page)).map(b => b.name), ['여러 개 선택', '여러 날로 나누기, 지난 일 2', '오늘로 이동', '검색']);
    await press(page, '여러 날로 나누기, 지난 일 2');
    await says(page, '2개 나눠 옮기기');
  }) },
  // The whole month, scrolled down: the calendar and its 오늘 are out of sight.
  { name: 'month-today', prepare: late, steps: run(page => segment(page, '월'), page => tap(page, '12월 전체 보기'), async page => {
    await page.mouse.move(180, 600);
    await page.mouse.wheel(0, 3000);
    await page.waitForTimeout(400);
    await press(page, '더 보기');
    await press(page, '오늘로 이동');
    await page.waitForTimeout(500);
    assert.equal(await days(page), 1);
    const box = await page.getByLabel(/^12월 30일/).filter({ visible: true }).first().boundingBox();
    assert.ok(box.y > 0 && box.y < 780, JSON.stringify(box));
  }) },
  { name: 'month-keys', steps: run(page => segment(page, '월'), async page => {
    for (const [key, name] of [['ArrowRight', '12월 31일'], ['ArrowRight', '1월 1일'], ['t', '12월 30일'], ['ArrowLeft', '12월 29일']]) {
      await page.keyboard.press(key);
      await page.waitForTimeout(400);
      await heading(page, name);
    }
  }) },
  { name: 'month-link', path: '/upcoming?view=month&date=' + NEXT + '&at=1', steps: run(page => heading(page, '1월 15일')) },
  // Only a chosen day is where a new task goes: one that shows itself is not.
  { name: 'add-month', prepare: none, steps: run(page => segment(page, '월'), add('날짜 없는 일', null), page => press(page, '다음 달'), add('다음 달을 보다 적은 일', null),
    page => page.getByLabel(/^1월 12일/).filter({ visible: true }).first().click(), add('고른 날의 일', '2027-01-12')) },
  { name: 'add-month-today', ...keep, steps: run(page => segment(page, '월'), page => press(page, '다음 달'), add('우산 챙기기', '2026-12-30')) },
  // No selected task is out of sight: what a fold, a day, another week or month hides is no longer selected.
  { name: 'hide-fold', prepare: far, steps: run(later, page => page.getByText(FAR).filter({ visible: true }).first().scrollIntoViewIfNeeded(), page => hold(page, FAR), later, free) },
  { name: 'hide-day', steps: run(page => hold(page, DENTIST), page => page.getByRole('tab', { name: /^1월 1일/ }).click(), free) },
  { name: 'hide-today', prepare: far, steps: run(page => press(page, '다음 주'), page => press(page, '다음 주'), page => hold(page, FAR), page => press(page, '이번 주로 돌아가기'), free) },
  { name: 'hide-month', steps: run(page => segment(page, '월'), page => press(page, '다음 달'), page => hold(page, '분리수거'), page => press(page, '오늘 선택'), free) },
  { name: 'hide-subtask', prepare: child, steps: run(later, page => press(page, '더 보기'), page => press(page, '여러 개 선택'),
    page => page.getByText(FAR).filter({ visible: true }).first().click(), page => says(page, '1개 선택됨'), later, free,
    page => page.getByText(DENTIST).filter({ visible: true }).first().click(), page => says(page, '1개 선택됨')) },
  // Done in 여러 날로 나누기, the repeat goes on to a day behind the fold.
  { name: 'hide-repeat', prepare: monthly, steps: [...run(page => hold(page, REPEAT), page => page.getByText(DENTIST).filter({ visible: true }).first().click(),
    page => says(page, '2개 선택됨')), ...open, ...run(page => sheet(page).getByLabel(REPEAT + ' 완료').click(), page => page.waitForTimeout(800),
    page => page.keyboard.press('Escape'), page => says(page, '1개 선택됨'))] },
  // Opening a fold hides nothing, and the selection stays.
  { name: 'keep-fold', prepare: far, steps: run(page => hold(page, DENTIST), later, page => says(page, '1개 선택됨')) },
  // Nothing today: 여러 개 선택 in the month lists what there is to select.
  { name: 'month-select', prepare: data => { data.tasks = data.tasks.filter(task => !task.due_at || Date.parse(task.due_at) > MORNING + day / 2); },
    steps: run(page => segment(page, '월'), page => press(page, '더 보기'), page => press(page, '여러 개 선택'), page => tap(page, '모두 선택'),
      page => page.getByText(/^[1-9]\d*개 선택됨$/).filter({ visible: true }).waitFor({ timeout: 3000 })) },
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
const pictures = ['week', 'week-day', 'month', 'month-next', 'menu', 'plan', 'suggest'];

export default [
  ...list.map(shot => ({ ...base, ...shot, name: 'pc-' + shot.name })),
  ...list.filter(shot => pictures.includes(shot.name)).map(shot => ({
    ...base, ...shot, name: 'pc-' + shot.name + '-large', viewport: { width: 320, height: 780 }, initScript: base.initScript + largeText,
    // Under each other: the four are no longer one grid.
    steps: [twice, ...shot.name === 'plan' ? [...open, ...run(page => whole(page, ACTIONS))] : shot.steps],
  })),
  ...[['주', '다음 주', '이번 주로 돌아가기', '2027. 1/4 ~ 1/10'], ['월', '다음 달', '오늘 선택', '2027년 1월']].map(([view, next, today, name], i) => ({
    ...base, name: 'pc-today-large-' + i, viewport: { width: 320, height: 780 }, initScript: base.initScript + largeText,
    steps: [twice, ...run(page => segment(page, view), page => press(page, next), page => apart(page, today, name))] })),
  // The cursor's row is in view, however tall the rows are: x completes it.
  { ...base, name: 'pc-plan-keys-large', viewport: { width: 320, height: 780 }, initScript: base.initScript + largeText, prepare: late, steps: [twice, ...open, ...run(async page => {
    await sheet(page).getByLabel(pick(DENTIST)).click();
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press('j');
      await page.waitForTimeout(600);
      const at = await sheet(page).evaluate(root => {
        const row = [...root.querySelectorAll('[role=checkbox]')].map(box => box.parentElement.parentElement).find(el => getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)');
        let list = row; while (getComputedStyle(list).overflowY !== 'auto') list = list.parentElement;
        const a = row.querySelector('[role=checkbox]').getBoundingClientRect(), b = list.getBoundingClientRect();
        return { in: a.top >= b.top - 1 && a.bottom <= b.bottom + 1, a: a.top, b: [b.top, b.bottom] };
      });
      assert.ok(at.in, i + ' ' + JSON.stringify(at));
    }
  })] },
  // Half of a split screen at 200%: tasks to see, 모두 삭제 in view, the two that move at the top of the list.
  { ...base, name: 'pc-plan-short-large', viewport: { width: 320, height: 320 }, initScript: base.initScript + largeText, prepare: late, steps: [twice,
    ...run(page => press(page, '다음 주'), page => press(page, '더 보기'), page => press(page, '여러 날로 나누기, 지난 일 10'), async page => {
      const [scroll] = await sheet(page).evaluate(root => [...root.querySelectorAll('*')].filter(el => getComputedStyle(el).overflowY === 'auto' && el.querySelector('[role=checkbox]'))
        .map(el => { const r = el.getBoundingClientRect(); return { y: r.y, h: r.height }; }));
      const remove = (await buttons(page)).find(b => /모두 삭제$/.test(b.name));
      assert.ok(scroll.h >= 100 && remove.y + remove.h <= 320, JSON.stringify([scroll, remove]));
      await sheet(page).getByRole('button', { name: '모두 오늘로', exact: true }).click();
      await says(page, '지난 할 일 10개를 모두 오늘로 옮겼어요.');
    })] },
  { ...base, name: 'pc-menu-short', viewport: { width: 320, height: 320 }, steps: run(page => press(page, '다음 주'), page => press(page, '더 보기'), reach) },
  { ...base, name: 'pc-menu-short-large', viewport: { width: 320, height: 320 }, initScript: base.initScript + largeText,
    steps: [twice, ...run(page => press(page, '다음 주'), page => press(page, '더 보기'), reach)] },
  { ...base, name: 'pc-plan-narrow', viewport: { width: 250, height: 780 }, prepare: late, steps: [...open, ...run(async page => {
    await sheet(page).getByLabel(pick(DENTIST)).click();
    await page.waitForTimeout(300);
    await whole(page, ['오늘', '내일', '모레', '다음 주', '날짜 없음']);
  })] },
];
