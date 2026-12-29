// The bottom toast over 할 일, with the + button, the check column and the tab bar in view.
//   node scripts/preview/run.mjs --shots scripts/preview/toast-shots.mjs --out scripts/preview/out/toast/light [--dark]
import assert from 'node:assert/strict';

import { USER_ID } from './fixtures.mjs';
import { largeText, offline, releases, rpc } from './record-preview.mjs';

const SMALL = { width: 360, height: 760 };
const TASK = '우유랑 계란 사기';
const complete = { click: { label: `${TASK} 완료` }, noSettle: true };
// 에일리 is the default completion effect; 반짝임 shows the pill without her.
const spark = { 'dayframe-personal-prefs-v1': JSON.stringify({ completionEffect: 'spark' }) };
const failWrites = { measure: (page) => page.route('**/api/v1/tasks/**', (route) => (route.request().method() === 'GET'
  ? route.fallback()
  : route.fulfill({ status: 422, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'INVALID', message: 'preview' } }) }))) };

/** Clear of the + button, the tab bar and the check column; an undo can be tapped in 48 × 48. */
const clear = (bars) => ({ measure: async (page) => {
  const toast = await page.locator('[role="alert"]').first().boundingBox();
  assert.ok(toast, 'no toast on screen');
  const apart = (box) => toast.x + toast.width <= box.x || box.x + box.width <= toast.x
    || toast.y + toast.height <= box.y || box.y + box.height <= toast.y;
  for (const target of [page.locator('[aria-label="할 일 빠른 추가"]'), ...(bars ? [page.getByRole('tablist')] : [])]) {
    for (const item of await target.filter({ visible: true }).all()) {
      const box = await item.boundingBox();
      assert.ok(apart(box), `toast ${JSON.stringify(toast)} over ${JSON.stringify(box)}`);
    }
  }
  const undo = page.locator('[role="alert"] [role="button"][aria-label="실행 취소"]');
  if (await undo.count()) {
    const box = await undo.first().boundingBox();
    assert.ok(box.width >= 48 && box.height >= 48, JSON.stringify(box));
    assert.ok(toast.x >= 64, `check column ${JSON.stringify(toast)}`);
  }
}, noSettle: true });
const layout = clear(true);
const shown = [{ wait: 350, noSettle: true }, layout];

/** The bottom toast must say this and offer (or not offer) an undo. */
const says = (message, undo = false) => ({ measure: async (page) => {
  const toast = page.locator('[role="alert"]').filter({ hasText: message }).first();
  await toast.waitFor({ timeout: 3000 });
  assert.equal(await toast.locator('[aria-label="실행 취소"]').count(), undo ? 1 : 0, message);
}, noSettle: true });
/** The change shows by itself: no toast, and a screen reader is still told. */
const onlySpoken = (message) => ({ measure: async (page) => {
  await page.locator('[aria-live="polite"]').filter({ hasText: message }).first().waitFor({ state: 'attached', timeout: 3000 });
  assert.equal(await page.locator('[role="alert"]').count(), 0, `a toast beside "${message}"`);
}, noSettle: true });
// The bar grows by the 오프라인 line; the toast must follow.
const goOffline = { measure: async (page) => {
  await page.context().setOffline(true);
  await page.getByText('오프라인', { exact: false }).last().waitFor({ timeout: 3000 });
} };
const undo = { click: { label: '실행 취소' } };

const seoulToday = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
const mine = { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID };
const rotation = {
  ...mine,
  'dayframe-pomodoro-rotations-v1': JSON.stringify([{ id: 'r1', name: '두 과목', focus: 25, rest: 5, repeatMode: 'cycles', cycles: 3,
    items: [{ name: '영어' }, { name: '수학' }] }]),
  'dayframe-pomodoro-progress-v1': JSON.stringify({ date: seoulToday, habits: {},
    groups: { r1: { completedSlots: 3, totalSlots: 6, completedByItem: {} } } }),
};
const resetSets = { click: { label: '두 과목 오늘 세트 초기화' }, noSettle: true };
const resetCount = (count) => ({ measure: async (page) =>
  assert.equal(await page.locator('[aria-label="두 과목 오늘 세트 초기화"]').filter({ visible: true }).count(), count) });
const copies = { ...mine, 'dayframe-diary-section': 'thought', 'dayframe-diary-entries-v1': JSON.stringify({ [seoulToday]: { date: seoulToday, content: '예시 일기', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  otherTexts: ['예시 첫째 글', '예시 둘째 글'] } }) };
const openCopies = { click: { text: '이 날짜의 다른 기록 · 2개' } };
const newList = (message) => [{ click: { label: '새 목록 만들기' } }, { fill: { label: '목록 이름', value: '여행' } }, { press: 'Enter', noSettle: true }, message];

/** Drags the toast like a finger and lets go. */
const drag = (dx, dy, from) => ({ measure: async (page) => {
  const toast = page.locator('[role="alert"]').first();
  // What follows the finger is inside the alert, which stays where it is (between them the gesture, without a box).
  const body = toast.locator('> * > *').first();
  const start = await body.boundingBox();
  const box = await (from ? toast.locator(`[aria-label="${from}"]`) : toast).boundingBox();
  const x = box.x + box.width / 2; const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i += 1) { await page.mouse.move(x + dx * i / 8, y + dy * i / 8); await page.waitForTimeout(30); }
  if (Math.abs(dx) > 60) {
    const now = await body.boundingBox();
    assert.ok(Math.abs(now.x - start.x) > 40, 'the toast does not follow the finger');
  }
  await page.waitForTimeout(120);
  await page.mouse.up();
  await page.waitForTimeout(500);
}, noSettle: true });
const toasts = (count) => ({ measure: async (page) => assert.equal(await page.locator('[role="alert"]').count(), count, 'toasts'), noSettle: true });
/** The task stays done: 실행 취소 was not pressed. */
const stillDone = { measure: async (page) => assert.equal(await page.locator(`[aria-label="${TASK} 완료"]`).filter({ visible: true }).count(), 0, 'the undo ran'), noSettle: true };
const plainToast = [{ press: 'r', noSettle: true }, says('새로고침 중이에요.')];
const tapIt = { measure: async (page) => { await page.locator('[role="alert"]').first().click(); await page.waitForTimeout(500); }, noSettle: true };

export default [
  ...[['down', 0, 70], ['left', -110, 0], ['right', 110, 0]].flatMap(([way, dx, dy]) => [
    { name: 'toast-swipe-plain-' + way, path: '/settings', steps: [...plainToast, drag(dx, dy), toasts(0)] },
    { name: 'toast-swipe-undo-' + way, path: '/', storage: spark, steps: [complete, ...shown, drag(dx, dy), toasts(0), stillDone] },
  ]),
  { name: 'toast-swipe-from-undo', path: '/', storage: spark, steps: [complete, ...shown, drag(-110, 0, '실행 취소'), toasts(0), stillDone] },
  { name: 'toast-swipe-short', path: '/', storage: spark, steps: [complete, ...shown, drag(-30, 0), toasts(1), stillDone, undo] },
  { name: 'toast-swipe-up', path: '/', storage: spark, steps: [complete, ...shown, drag(0, -70), toasts(1)] },
  // Up off the button and part of the way back, fast: still above where the finger came down.
  { name: 'toast-swipe-back', path: '/', storage: spark, steps: [complete, ...shown, { measure: async (page) => {
    const { x, y } = await page.locator('[role="alert"]').first().boundingBox();
    await page.mouse.move(x + 30, y + 30);
    await page.mouse.down();
    for (let i = 1; i <= 8; i += 1) { await page.mouse.move(x + 30, y + 30 - 8 * i); await page.waitForTimeout(20); }
    await page.waitForTimeout(150);
    for (let i = 1; i <= 4; i += 1) await page.mouse.move(x + 30, y - 34 + 12 * i);
    await page.mouse.up();
    await page.waitForTimeout(400);
  }, noSettle: true }, toasts(1)] },
  // Out to the right and quickly back, past where it began.
  { name: 'toast-swipe-reversed', path: '/', storage: spark, steps: [complete, ...shown, { measure: async (page) => {
    const { x, y } = await page.locator('[role="alert"]').first().boundingBox();
    await page.mouse.move(x + 30, y + 24);
    await page.mouse.down();
    for (let i = 1; i <= 8; i += 1) { await page.mouse.move(x + 30 + 10 * i, y + 24); await page.waitForTimeout(20); }
    await page.waitForTimeout(150);
    for (let i = 1; i <= 10; i += 1) await page.mouse.move(x + 110 - 10 * i, y + 24);
    await page.mouse.up();
    await page.waitForTimeout(400);
  }, noSettle: true }, toasts(1), stillDone] },
  // A second finger beside the one on 실행 취소: nothing is pressed and nothing is closed.
  { name: 'toast-two-fingers', path: '/', storage: spark, steps: [complete, ...shown, { measure: async (page) => {
    const toast = await page.locator('[role="alert"]').first().boundingBox();
    const button = await page.getByRole('button', { name: '실행 취소', exact: true }).last().boundingBox();
    const a = { x: button.x + button.width / 2, y: button.y + 24, id: 1 }; const b = { x: toast.x + 40, y: toast.y + 24, id: 2 };
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    await touch('touchStart', [a]); await page.waitForTimeout(60);
    await touch('touchStart', [a, b]); await page.waitForTimeout(60);
    await touch('touchEnd', [a]); await page.waitForTimeout(60);
    await touch('touchEnd', []); await page.waitForTimeout(400);
  }, noSettle: true }, toasts(1), stillDone] },
  // Another task is checked while the finger is down: its message is not the one being swiped.
  { name: 'toast-swipe-replaced', path: '/', storage: spark, steps: [complete, ...shown, { measure: async (page) => {
    const toast = page.locator('[role="alert"]').first();
    const { x, y } = await toast.boundingBox();
    await page.mouse.move(x + 30, y + 20);
    await page.mouse.down();
    const before = await toast.textContent();
    const next = page.locator('[role="checkbox"][aria-label$=" 완료"][aria-checked="false"]').filter({ visible: true }).first();
    await next.evaluate(el => el.click());
    await page.waitForTimeout(600);
    assert.notEqual(await toast.textContent(), before, 'the second message did not come');
    for (let i = 1; i <= 8; i += 1) { await page.mouse.move(x + 30 - 14 * i, y + 20); await page.waitForTimeout(30); }
    await page.mouse.up();
    await page.waitForTimeout(400);
  }, noSettle: true }, toasts(1)] },
  { name: 'toast-tap-plain', path: '/settings', steps: [...plainToast, tapIt, toasts(0)] },
  { name: 'toast-plain', path: '/settings', steps: [{ press: 'r', noSettle: true }, says('새로고침 중이에요.')] },
  { name: 'toast-none-refresh', path: '/', steps: [{ press: 'r', noSettle: true }, onlySpoken('새로고침 중이에요.')] },
  { name: 'toast-none-list', path: '/inbox', steps: newList(onlySpoken('#여행 목록을 만들었어요.')) },
  { name: 'toast-list-offline', path: '/inbox', initScript: offline,
    steps: [...newList(says('인터넷에 연결되면 #여행 목록이 표시돼요.')), ...shown] },
  { name: 'toast-reset', path: '/habits', storage: rotation, initScript: rpc + releases,
    steps: [{ click: { label: '번갈아 집중 1개' } }, { wait: 300 }, resetCount(1), resetSets, says('초기화했어요', true), resetCount(0), undo, resetCount(1), resetSets, { wait: 350, noSettle: true }] },
  { name: 'toast-diary-copy', path: '/diary?section=thought', storage: copies, initScript: rpc + releases, steps: [openCopies, { click: { text: '모두 삭제' }, noSettle: true },
    says('다른 기록을 모두 삭제했어요.', true), undo, { expectText: '이 날짜의 다른 기록 · 2개' }] },
  { name: 'toast-undo', path: '/', storage: spark, steps: [complete, ...shown] },
  { name: 'toast-undo-360', path: '/', viewport: SMALL, storage: spark, steps: [complete, ...shown] },
  { name: 'toast-undo-ailey', path: '/', steps: [complete, ...shown] },
  { name: 'toast-undo-large', path: '/', viewport: SMALL, initScript: largeText, steps: [complete, ...shown] },
  { name: 'toast-undo-large-offline', path: '/', viewport: { width: 320, height: 700 }, initScript: largeText, steps: [goOffline, complete, ...shown] },
  { name: 'toast-undo-list', path: '/inbox', storage: spark,
    steps: [{ click: { label: '휴대폰 사진 백업 완료' }, noSettle: true }, ...shown] },
  { name: 'toast-error', path: '/', steps: [failWrites, complete, { wait: 900, noSettle: true }, layout] },
  { name: 'ai-key-320-large', path: '/ai-key', viewport: { width: 320, height: 700 }, initScript: largeText, steps: [{ measure: async (page) => {
    const box = await page.locator('[aria-label="붙여넣기"]').first().boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 320 - 16, JSON.stringify(box));
  } }] },
];
