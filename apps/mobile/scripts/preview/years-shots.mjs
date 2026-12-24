// Three and a half years of invented records on a CPU slowed six times: starting, every tab, typing in the busy screens.
//   node scripts/preview/run.mjs --shots scripts/preview/years-shots.mjs --out <dir>
// `long` counts the time over 50 ms in one go, when the screen cannot answer a finger. PROFILE=<file> also saves what ran.
import { writeFileSync } from 'node:fs';

import { Temporal } from '@js-temporal/polyfill';

import { newNote, noteKey } from '../../../../packages/shared/notes.ts';
import { KEY } from './ai-shots.mjs';
import { ids, TIME_ZONE, USER_ID } from './fixtures.mjs';
import { releases, rpc } from './record-preview.mjs';

const DAYS = 1280;
const now = Date.now(), DAY = 86_400_000;
const today = Temporal.Now.plainDateISO(TIME_ZONE);
const ago = days => today.subtract({ days }).toString();
const stamp = (days, hour = 12) => new Date(now - days * DAY - (12 - hour) * 3_600_000).toISOString();
const uid = (group, n) => '00000000-0000-4000-8' + String(group).padStart(3, '0') + '-' + String(n).padStart(12, '0');
let seed = 11;
const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const words = '도서관 창가에 앉아 첫 장을 읽었다 주인공이 비 오는 날 우산 없이 걷는 장면이 오래 남았다 '.split(' ').filter(Boolean);
const text = (n, count) => Array.from({ length: count }, (_, i) => words[(n * 7 + i * 5) % words.length]).join(' ');

function prepare(db) {
  const base = db.tasks[0], lists = [...Object.values(ids.project), null];
  for (let n = 0; n < 220; n++) {
    const due = n % 4 ? null : stamp(-(n % 60) - 1);
    db.tasks.push({ ...base, id: uid(200, n), title: '열린 할 일 ' + n + ' ' + text(n, 3), project_id: lists[n % 4], section_id: null, notes: n % 5 ? null : text(n, 30),
      position: 100 + n, priority: 1 + n % 4, due_at: due, all_day: !!due, created_at: stamp(n % 300) });
  }
  for (let n = 0; n < DAYS * 8; n++) {
    const at = stamp(n / 8), task = { ...base, id: uid(201, n), title: '한 일 ' + n + ' ' + text(n, 3), project_id: lists[n % 4], section_id: null, notes: null,
      position: 1000 + n, due_at: n % 2 ? at : null, all_day: true, completed_at: at, created_at: at, updated_at: at };
    db.tasks.push(task);
    db.completions.push({ task, completed_at: at, occurrence_due_at: task.due_at });
  }
  const habit = db.habits[0];
  for (let n = 0; n < 7; n++) db.habits.push({ ...habit, id: uid(202, n), name: '습관 ' + n, target_count: 1 + n % 2 });
  db.habitLogs = [];
  for (const item of db.habits) {
    Object.assign(item, { start_date: ago(DAYS), created_at: stamp(DAYS) });
    for (let d = 1; d < DAYS; d++) {
      if (random() < 0.75) db.habitLogs.push({ user_id: USER_ID, habit_id: item.id, log_date: ago(d), status: 'completed', count: item.target_count, created_at: stamp(d) });
    }
  }
  for (let n = 0; n < DAYS * 4; n++) {
    const start = now - DAY - n * DAY / 4;
    db.focusSessions.push({ id: uid(203, n), user_id: USER_ID, created_at: new Date(start).toISOString(), task_id: n % 3 ? uid(201, n * 2) : null, habit_id: null,
      started_at: new Date(start).toISOString(), ended_at: new Date(start + 1_500_000).toISOString(), planned_seconds: 1500, status: 'completed' });
  }
}

const each = (count, make) => Object.fromEntries(Array.from({ length: count }, (_, n) => make(n + 1)));
const mistakes = { reviews: {}, entries: Array.from({ length: 900 }, (_, n) => {
  const date = today.subtract({ days: Math.floor(n * 1.4) + 1 });
  return { id: uid(204, n), date: date.toString(), weekSaturday: date.add({ days: (6 - date.dayOfWeek % 7 + 7) % 7 }).toString(), rawText: text(n, 14), aiStatus: 'done',
    aiSummary: text(n, 6), aiCategory: ['말', '시간', '일'][n % 3], aiOrder: n % 5, aiRepeated: false, aiRepeatNote: null, aiOrganizedAt: stamp(n), fixPlan: text(n, 8),
    reviewed: true, createdAt: date.toString() + 'T12:00:00Z', updatedAt: date.toString() + 'T12:00:00Z' };
}) };
const lifts = ['달 굴리기', '별잎 펴기', '여름달 걷기', '구름 말기', '꽃비 받기', '노을 감기'];
const workouts = new Map();
for (let n = 0; n < 720; n++) {
  const end = now - DAY - n * 1.75 * DAY, month = new Date(end + 9 * 3_600_000).toISOString().slice(0, 7);
  const row = { id: 'w' + n + '/routine/one', name: '저녁별 A', start: end - 3_600_000, end,
    blocks: lifts.map((name, i) => [[name, Array.from({ length: 4 }, () => [String(20 + (n + i) % 40), '10', 90, true])]]) };
  workouts.set(month, [...(workouts.get(month) ?? []), row]);
}
const notes = Array.from({ length: 300 }, (_, n) => newNote(uid(205, n), uid(206, n), now - n * 3_600_000, { title: '예시 글 ' + n, text: text(n, 150) }));
const page = (base, revision = 1) => JSON.stringify({ version: 1, revision, base });
const storage = {
  'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID,
  'dayframe-diary-entries-v1': JSON.stringify(each(1000, n => [ago(n), { date: ago(n), content: text(n, 90), promptUsed: null, createdAt: stamp(n), updatedAt: stamp(n) }])),
  'dayframe-diary-rewrites-v1': JSON.stringify(each(900, n => [ago(n), { date: ago(n), original: text(n, 25), rewrite: text(n + 3, 25), createdAt: stamp(n), updatedAt: stamp(n) }])),
  'dayframe-mistake-notes-v1': JSON.stringify(mistakes),
  ...Object.fromEntries([...workouts].map(([month, rows]) => ['local/workout-v1/' + USER_ID + '/dayframe-workout-v1-' + month, page({ version: 1, rows })])),
  ...Object.fromEntries(notes.map(note => ['local/notes-v1/' + USER_ID + '/' + noteKey(note.id), page(note)])),
};

const watch = `window.tasks = []; new PerformanceObserver(list => { for (const e of list.getEntries()) window.tasks.push([e.startTime, e.duration]); }).observe({ type: 'longtask', buffered: true });`;
const read = page => page.evaluate(() => window.tasks.splice(0).map(([, ms]) => ms));
let requests = [];
const report = (name, took, tasks) => {
  const long = tasks.reduce((sum, ms) => sum + ms - 50, 0);
  console.log('  ' + name.padEnd(26) + String(Math.round(took)).padStart(6) + ' ms  long ' + String(Math.round(long)).padStart(6) + ' ms  worst ' + String(Math.round(Math.max(0, ...tasks))).padStart(5) + ' ms  requests ' + requests.length);
  if (process.env.REQUESTS) for (const [path, count] of Object.entries(Object.groupBy(requests, path => path)).map(([path, all]) => [path, all.length])) console.log('      ' + count + ' ' + path);
};
/** Waits until the page has been free for `quiet` ms. */
const idle = (page, quiet = 900) => page.evaluate(ms => new Promise(done => {
  let last = performance.now();
  const seen = new PerformanceObserver(() => { last = performance.now(); });
  seen.observe({ type: 'longtask' });
  const timer = setInterval(() => { if (performance.now() - last > ms) { clearInterval(timer); seen.disconnect(); done(); } }, 60);
}), quiet);
async function timed(page, name, act, until = async () => {}) {
  await read(page);
  const from = Date.now();
  await act();
  await until();
  const took = Date.now() - from;
  await idle(page);
  report(name, took, await read(page));
}
async function typed(page, name, field, value) {
  await page.evaluate(() => {
    window.keys = [];
    window.onKey ??= addEventListener('keydown', () => { const t = performance.now(); requestAnimationFrame(() => setTimeout(() => window.keys.push(performance.now() - t))); }, true) ?? 1;
  });
  await read(page);
  await field.pressSequentially(value, { delay: 110 });
  await idle(page);
  const keys = (await page.evaluate(() => window.keys)).sort((a, b) => a - b), tasks = await read(page);
  report(name + ' (median key)', keys[keys.length >> 1], tasks);
}
const shown = locator => locator.filter({ visible: true }).first();
const slow = async page => { const cdp = await page.context().newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 }); return cdp; };

export default [{
  name: 'years', path: '/', storage, prepare, initScript: rpc + releases + watch, viewport: { width: 390, height: 844 }, deviceScaleFactor: 1,
  steps: [{ wait: 6000 }, { measure: async page => {
    console.log('\n  ' + DAYS + ' days of records, CPU x6');
    const cdp = await slow(page);
    const origin = new URL(page.url()).origin;
    const only = process.env.ONLY;
    page.on('request', request => { if (/\/(functions|rest)\/v1\//.test(request.url()) && request.method() !== 'OPTIONS') requests.push(request.method() + ' ' + request.url().split('/v1/').at(-1).replace(/[?&](offset|limit)=\d+/g, '').replace(/0{8}-[-0-9a-f]+/g, '…')); });
    const step = async (name, run) => {
      if (only && !only.split(',').some(part => name.includes(part))) return;
      requests = [];
      if (process.env.PROFILE) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 500 }); await cdp.send('Profiler.start'); }
      await run(name);
      if (process.env.PROFILE) writeFileSync(process.env.PROFILE + '-' + name.replace(/[^\p{L}\d]+/gu, '_') + '.cpuprofile', JSON.stringify((await cdp.send('Profiler.stop')).profile));
    };
    const task = () => shown(page.getByText('저녁 운동 30분'));
    await step('start', async name => {
      const from = Date.now();
      await page.reload({ waitUntil: 'commit' });
      await task().waitFor({ timeout: 60_000 });
      const took = Date.now() - from;
      await idle(page, 2500);
      report(name, took, await read(page));
    });
    const press = label => shown(page.getByRole('tablist').getByText(label, { exact: true }));
    const go = label => async () => {
      if (await press(label).count()) return press(label).click();
      await press('더').click();
      await shown(page.getByText(label, { exact: true })).click();
    };
    // Here a tab's code is loaded when it is first opened, which a phone does not do. Until its content is there, nothing is measured yet.
    const drawn = async label => {
      const before = await page.evaluate(() => document.querySelectorAll('*').length);
      return () => page.waitForFunction(count => document.querySelectorAll('*').length > count + 40, before, { timeout: 60_000, polling: 'raf' }).catch(() => console.log('  not drawn: ' + label));
    };
    const tab = async (label, first = true) => { await step('tab ' + label, async name => timed(page, name, go(label), first ? await drawn(label) : undefined)); };
    for (const label of ['예정', '목록', '집중', '습관', '기록', '운동', '성장']) await tab(label);
    await page.screenshot({ path: process.env.PREVIEW_BUILD_DIR + '/growth.png' });
    await tab('할 일', false);
    await page.screenshot({ path: process.env.PREVIEW_BUILD_DIR + '/today.png' });
    await step('open a task', name => timed(page, name, () => task().click()));
    await page.screenshot({ path: process.env.PREVIEW_BUILD_DIR + '/task.png' });
    await page.goBack();
    await idle(page);
    await step('check a task', name => timed(page, name, () => shown(page.getByRole('checkbox', { name: /저녁 운동 30분/ })).click()));
    await page.goto(origin + '/');
    await idle(page, 2500);
    await step('open quick add', name => timed(page, name, () => shown(page.locator('[aria-label="할 일 빠른 추가"]')).click()));
    const entry = shown(page.locator('[aria-label="할 일 입력"]'));
    await step('type in quick add', name => typed(page, name, entry, '내일 오전 10시 치과 예약 #개인'));
    await page.keyboard.press('Escape');
    await page.goto(origin + '/search');
    await idle(page, 2500);
    await step('type in search', name => typed(page, name, page.getByLabel('검색어').first(), '도서관 창가'));
    await page.goto(origin + '/assistant/ask');
    await idle(page, 2500);
    await shown(page.getByText('AI 비서 설정')).click();
    await shown(page.locator('[aria-label="Anthropic 키"]')).fill(KEY);
    await shown(page.locator('[aria-label="저장"]')).click();
    await page.waitForTimeout(500);
    await shown(page.locator('[aria-label="뒤로"]')).click();
    await idle(page);
    await step('type to 에일리', name => typed(page, name, shown(page.locator('[aria-label="자유 부탁 메시지"]')), '내일 할 일 정리해 줘'));
  } }],
}];
