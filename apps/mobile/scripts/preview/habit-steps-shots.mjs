import assert from 'node:assert/strict';
import { saveKey } from './ai-shots.mjs';
import { Temporal } from '@js-temporal/polyfill';
import { appendStep, catalogKey, checksKey, emptySteps } from '../../../../packages/shared/habitSteps.ts';
import { ids, TIME_ZONE, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

const today = Temporal.Now.plainDateISO(TIME_ZONE).toString();
const prefix = 'local/habit-steps-v1/' + USER_ID + '/';
const uid = i => '00000000-0000-4000-8030-' + String(i).padStart(12, '0');
const name = '물 8잔 마시기';
const titles = ['물병 씻기', '물 채우기', '아침에 한 잔', '외출 전 한 잔', '점심 준비', '점심에 한 잔', '오후 간식', '산책 후 한 잔', '저녁 준비', '저녁에 한 잔', '물병 비우기'];
const saved = base => JSON.stringify({ version: 1, revision: 1, base });
function storage(position, count, done) {
  let catalog = emptySteps, day = emptySteps;
  for (let i = 0; i < count; ++i) {
    const step = uid(i);
    catalog = appendStep(catalog, day, ids.detailHabit, today, { kind: 'add', name, title: titles[i], step }, uid(i + 20)).page;
    if (i < done) day = appendStep(catalog, day, ids.detailHabit, today, { kind: 'set', step, checked: true }, uid(i + 40)).page;
  }
  return { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID,
    'dayframe-personal-prefs-v1': JSON.stringify({ todayHabitsPosition: position }),
    [prefix + catalogKey]: saved(catalog), [prefix + checksKey(today)]: saved(day) };
}
const tap = label => ({ click: { label } });
const center = label => ({ measure: async page => {
  await page.getByLabel(label, { exact: true }).first().evaluate(el => el.scrollIntoView({ block: 'center' }));
} });
const fold = name + ' 하위 목록 펼치기';
// On 습관 the row's named button opens the list, and closes it again.
const close = name + ' 하위 목록 접기';
function shot(key, path, steps = [], count = 11, done = 1, position = 'list', width = 360, large = false) {
  return { name: 'steps-' + key, path, deviceScaleFactor: 1, viewport: { width, height: 800 }, storage: storage(position, count, done),
    initScript: [rpc, releases, large ? largeText : ''].join('\n'), steps };
}
function instrument() {
  let previous = new Map();
  window.rowRenders = 0;
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true, inject: () => 1, onCommitFiberUnmount() {},
    onCommitFiberRoot(_i, root) {
      const next = new Map();
      function visit(fiber) {
        for (let f = fiber; f; f = f.sibling) {
          const p = f.memoizedProps;
          if (typeof f.type === 'function' && p?.variant === 'today' && p.task && p.onComplete && 'inlineSubtask' in p) {
            const id = p.task.id;
            const prev = previous.get(id);
            if (!prev || (prev !== f && (f.flags & 1))) window.rowRenders++;
            next.set(id, f);
          }
          if (f.child) visit(f.child);
        }
      }
      visit(root.current);
      if (next.size) previous = next;
    },
  };
}
const perf = shot('renders', '/', [center(fold), { measure: async page => {
  const before = await page.evaluate(() => window.rowRenders);
  if (before < 100) throw Error('Missing task rows ' + before);
  await page.getByLabel('물 채우기 · ' + name + ' (' + today + ')', { exact: true }).first().click();
  await page.waitForTimeout(1200);
  const after = await page.evaluate(() => window.rowRenders);
  console.log('Task rows committed on tick and acknowledgement', after - before);
  if (before !== after) throw Error('Unrelated Today rows committed');
} }], 3);
perf.initScript += ';(' + instrument.toString() + ')();';
perf.prepare = db => {
  const seed = db.tasks[3];
  db.tasks = Array.from({ length: 100 }, (_, i) => ({ ...seed, id: uid(100 + i), position: i, title: '작업 ' + i }));
  db.focusSessions = [];
};
const auto = shot('auto', '/habits', [
  tap(fold),
  tap('물 채우기 · ' + name + ' (' + today + ')'),
  { expectText: '실행 취소' }, { snap: 'undo' },
  // The finished habit's list is on its own page.
  tap(name + ' 자세히 보기'), tap('물 채우기 · ' + name + ' (' + today + ')'),
  { measure: async page => {
    const writes = await page.evaluate(() => window.stepLogs);
    if (writes.length !== 1 || writes[0] !== 'PUT') throw Error(JSON.stringify(writes));
  } },
], 2);
auto.prepare = db => {
  db.habits[0].target_count = 1;
  db.habitLogs = db.habitLogs.filter(row => row.habit_id !== ids.detailHabit || row.log_date !== today);
};
const watchStepLogs = `;(() => {
  window.stepLogs = [];
  const prior = window.fetch;
  window.fetch = (url, args) => {
    if (String(url).includes('/habits/${ids.detailHabit}/step-logs/') && ['PUT','DELETE'].includes(args?.method)) window.stepLogs.push(args.method);
    return prior(url, args);
  };
})();`;
auto.initScript += watchStepLogs;
const undo = shot('guarded-undo', '/habits', [
  tap(fold),
  tap('물 채우기 · ' + name + ' (' + today + ')'), { expectText: '실행 취소' },
  { click: { text: '실행 취소' } }, { wait: 450 },
  { measure: async page => {
    const writes = await page.evaluate(() => window.stepLogs);
    if (writes.join() !== 'PUT,DELETE') throw Error('Missing guarded undo ' + writes);
    const step = page.getByLabel('물 채우기 · ' + name + ' (' + today + ')', { exact: true }).first();
    if (await step.getAttribute('aria-checked') !== 'true') throw Error('Parent undo changed the step');
  } },
], 2);
undo.prepare = auto.prepare;
undo.initScript += watchStepLogs;
const draft = shot('draft', '/habits', [
  tap(fold), tap('물 채우기 항목 메뉴'), { click: { text: '이름 바꾸기' } },
  { fill: { label: '항목 이름', value: '물 채우고 정리' } },
  tap('아침에 한 잔 · ' + name + ' (' + today + ')'), { click: { text: '저장' } },
  { expectText: '물 채우고 정리' }, center('물 채우고 정리 항목 메뉴'),
], 3);
const grouped = shot('grouped', '/', [center(fold)], 4);
grouped.storage['dayframe-today-group'] = 'priority';
grouped.storage['dayframe-habit-meta-v1'] = JSON.stringify({ [ids.detailHabit]: { priority: 2 } });
const chain = shot('chain', '/habits', [center(fold)], 3);
chain.storage['dayframe-habit-meta-v1'] = JSON.stringify({ [ids.detailHabit]: { after: ids.detailHabit.slice(0, -1) + '2' } });
const runner = shot('runner', '/habits?remaining=1', [{ measure: async page => {
  await page.getByLabel(/^남은 습관 .*차례로 시작$/).first().click({ timeout: 5000 });
  await page.waitForTimeout(550);
  await page.getByLabel(fold, { exact: true }).last().waitFor({ timeout: 3000 });
} }], 3);
runner.prepare = db => { db.habits = [db.habits[0]]; };
// A message stays above the buttons of the runner: over 이번만 건너뛰기 it took the tap while the timer ran on.
const runnerToast = shot('runner-toast', '/habits?remaining=1', [{ measure: async page => {
  await page.getByLabel(/^남은 습관 .*차례로 시작$/).first().click({ timeout: 5000 });
  await page.waitForTimeout(550);
  await page.getByRole('button', { name: /^완료|기록/ }).filter({ visible: true }).last().click({ timeout: 3000 });
  await page.waitForTimeout(500);
  const toast = await page.locator('[role="alert"]').last().boundingBox();
  const footer = await page.getByRole('button', { name: /이번만 건너뛰기|닫기|바로 시작/ }).filter({ visible: true }).last().boundingBox();
  assert.ok(toast.y + toast.height <= footer.y, JSON.stringify({ toast, footer }));
}, noSettle: true }], 3);
runnerToast.prepare = db => { db.habits = db.habits.slice(0, 2); };
// Two timed habits in a row, a long name: the message lies over neither 일시정지 nor 초기화 of the timer that has begun.
const runnerTimed = [360, 320].map(width => {
  const one = shot('runner-toast-timed-' + width, '/habits?remaining=1', [{ measure: async page => {
    await page.getByLabel(/^남은 습관 .*차례로 시작$/).first().click({ timeout: 5000 });
    await page.waitForTimeout(550);
    await page.getByRole('button', { name: /^완료|기록/ }).filter({ visible: true }).last().click({ timeout: 3000 });
    await page.waitForTimeout(700);
    const box = locator => locator.filter({ visible: true }).last().boundingBox();
    const toast = await box(page.locator('[role="alert"]'));
    for (const name of [/^(일시정지|시작|이어하기)$/, '타이머 초기화', '이번만 건너뛰기']) {
      const b = await box(page.getByRole('button', { name, exact: true }));
      assert.ok(b.y + b.height <= toast.y || b.y >= toast.y + toast.height, name + JSON.stringify({ toast, b }));
    }
  }, noSettle: true }], 3, 1, 'list', width, width === 320);
  one.prepare = db => {
    db.habits = db.habits.slice(0, 2).map(h => ({ ...h, name: '아침 식사 후 집 앞 공원에서 산책하기' }));
  };
  one.storage['dayframe-habit-meta-v1'] = JSON.stringify(Object.fromEntries([0, 1].map(i => [ids.detailHabit.slice(0, -1) + (i + 1), { minutes: 10 }])));
  return one;
});
const restore = shot('delete-undo', '/habit/' + ids.detailHabit, [
  tap('물 채우기 항목 메뉴'), { click: { text: '항목 삭제' } },
  { measure: page => page.getByText('삭제', { exact: true }).last().click({ timeout: 3000 }) },
  { expectText: '항목을 삭제했어요.' }, { snap: 'toast' }, { click: { text: '실행 취소' } },
  { measure: async page => {
    const labels = () => page.getByLabel(/ 항목 메뉴$/).evaluateAll(rows => rows.map(row => row.getAttribute('aria-label')).join());
    const expected = titles.slice(0, 3).map(title => title + ' 항목 메뉴').join();
    for (let i = 0; i < 20 && await labels() !== expected; i++) await page.waitForTimeout(100);
    if (await labels() !== expected) throw Error('Not restored in place: ' + await labels());
  } }], 3);
// Offline, the last tick must only offer the habit's own check, and a tap on it must check the habit.
const offline = shot('offline-last', '/habits', [tap(fold), { measure: async page => {
  const check = page.getByLabel('물 채우기 · ' + name + ' (' + today + ')', { exact: true }).first();
  await check.waitFor({ timeout: 5000 });
  await page.context().setOffline(true);
  await page.waitForTimeout(300);
  await check.click();
  await page.getByText('습관 체크가 남았어요.').first().waitFor({ timeout: 3000 });
  if ((await page.evaluate(() => window.stepLogs)).length) throw Error('Offline tick wrote the habit');
} }, { snap: 'left' }, { click: { text: '체크하기' } }, { expectText: '실행 취소' }, { rejectText: '습관 체크가 남았어요.' },
  { measure: async page => { await page.getByLabel(name + ' 기록 취소', { exact: true }).first().waitFor({ timeout: 3000 }); } }], 2);
offline.prepare = auto.prepare;
offline.initScript += watchStepLogs;
// The server refuses the habit check of an online last step: the same line offers it.
const refused = shot('refused-last', '/habits', [tap(fold), tap('물 채우기 · ' + name + ' (' + today + ')'),
  { expectText: '습관 체크가 남았어요.' }, { measure: async page => {
    if ((await page.evaluate(() => window.stepLogs)).join() !== 'PUT') throw Error('Expected one refused check');
  } }, { click: { text: '체크하기' } }, { expectText: '실행 취소' }, { rejectText: '습관 체크가 남았어요.' }], 2);
refused.prepare = auto.prepare;
refused.initScript += `;(() => { const f = window.fetch; window.fetch = (u, a) => String(u).includes('/step-logs/') && a?.method === 'PUT'
  ? Promise.resolve(new Response(JSON.stringify({ error: { code: 'BAD', message: 'x' } }), { status: 400, headers: { 'content-type': 'application/json' } })) : f(u, a); })();` + watchStepLogs;
const lineFits = [[360, false], [320, false], [360, true], [320, true]].map(([width, large]) => {
  const line = shot('unrecorded-' + width + (large ? '-large' : ''), '/habits', [tap(fold), tap('물 채우기 · ' + name + ' (' + today + ')'),
    { expectText: '습관 체크가 남았어요.' }, { measure: async page => {
      await page.getByText('체크하기', { exact: true }).first().evaluate(el => el.scrollIntoView({ block: 'center' }));
    } }], 2, 1, 'list', width, large);
  return Object.assign(line, { prepare: refused.prepare, initScript: line.initScript + refused.initScript.slice(refused.initScript.indexOf(';(() => { const f')) });
});
const archived = shot('archive', '/habit/' + ids.detailHabit, [{ measure: async page => {
  const check = page.getByLabel('물 채우기 · ' + name + ' (' + today + ')', { exact: true });
  if (!await check.isDisabled()) throw Error('Archived step is writable');
} }], 3);
archived.prepare = db => { db.habits[0].archived_at = new Date().toISOString(); };
export default [
  grouped, archived, chain, runner, runnerToast, ...runnerTimed,
  restore,
  auto, undo, draft, offline, refused, ...lineFits,
  shot('adjust-row', '/habit/' + ids.detailHabit, [{ expectText: '오늘 기록 바꾸기' }, { snap: 'row' },
    { click: { text: '오늘 기록 바꾸기' } }, { expectText: '건너뛰기' }], 3),
  shot('ai', '/assistant', [...saveKey(), { fill: { label: '무엇을 도와드릴까요?', value: '물 8잔 마시기에 물통 정리 항목 추가해 줘' } },
    tap('자유 대화'), { wait: 600 }, { expectText: '항목 추가' }, { snap: 'proposal' },
    tap('선택한 1개 적용'), { expectText: '실행 취소' }, { snap: 'applied' }, { click: { text: '실행 취소' } },
    { measure: async page => {
      const ops = await page.evaluate(key => {
        const row = JSON.parse(localStorage.getItem(key));
        return Object.values((row.pending ?? row.base).ops);
      }, prefix + catalogKey);
      const added = ops.find(op => op.title === '물통 정리');
      if (!added || !ops.some(op => op.kind === 'delete' && op.step === added.step)) throw Error('Undo failed');
    } }], 3),
  perf,
  shot('remaining', '/habits?remaining=1', [center(fold)], 3),
  shot('partial', '/habits', [center(fold), { expectText: '하위 목록 1/11' }]),
  shot('empty', '/habit/' + ids.detailHabit, [{ click: { text: '+ 항목 추가' } }, { fill: { label: '항목 이름', value: '물병 씻기' } }], 0, 0),
  shot('many', '/habits', [tap(fold), center(close)], 11, 1, 'list', 412),
  shot('settled', '/habits', [tap(fold), tap('물 채우기 · ' + name + ' (' + today + ')'), { snap: 'done' }, tap(close)], 2),
  shot('delete', '/habit/' + ids.detailHabit, [tap('물 채우기 항목 메뉴'), { click: { text: '항목 삭제' } }], 3),
  shot('detail', '/habit/' + ids.detailHabit, [], 3),
  shot('large', '/habits', [center(fold), tap(fold)], 3, 1, 'list', 320, true),
  shot('list', '/', [center(fold)], 4, 1, 'list'),
  // Above or below the to-dos the habits are one line that opens the 습관 tab, where the steps are.
  ...['top', 'bottom'].map(pos => shot(pos, '/', [{ expectText: '습관 5개 남음' }, { click: { text: '습관 5개 남음' } }, center(fold)], 4, 1, pos)),
];
