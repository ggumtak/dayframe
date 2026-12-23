// The bottom toast over 할 일, with the + button, the check column and the tab bar in view.
//   node scripts/preview/run.mjs --shots scripts/preview/toast-shots.mjs --out scripts/preview/out/toast/light [--dark]
import assert from 'node:assert/strict';

import { largeText } from './record-preview.mjs';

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
// At double text the tab bar grows past the fixed TAB_BAR_HEIGHT that app/_layout.tsx places the toast by.
const shownLarge = [{ wait: 350, noSettle: true }, clear(false)];

export default [
  { name: 'toast-plain', path: '/', steps: [{ press: 'r', noSettle: true }, ...shown] },
  { name: 'toast-undo', path: '/', storage: spark, steps: [complete, ...shown] },
  { name: 'toast-undo-360', path: '/', viewport: SMALL, storage: spark, steps: [complete, ...shown] },
  { name: 'toast-undo-ailey', path: '/', steps: [complete, ...shown] },
  { name: 'toast-undo-large', path: '/', viewport: SMALL, initScript: largeText, steps: [complete, ...shownLarge] },
  { name: 'toast-undo-list', path: '/inbox', storage: spark,
    steps: [{ click: { label: '휴대폰 사진 백업 완료' }, noSettle: true }, ...shown] },
  { name: 'toast-error', path: '/', steps: [failWrites, complete, { wait: 900, noSettle: true }, layout] },
];
