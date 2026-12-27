// Test-only React commit probe. No instrumentation or sample data in the app.
import assert from 'node:assert/strict';
import { record } from './record-preview.mjs';
import shots from './workout-batch1-shots.mjs';

export function instrument() {
  const counts = window.workoutCounts = { editor: 0, lists: 0, sets: 0, memo: 0, live: 0, hooks: 0 };
  let previous = new Map();
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true, inject: () => ++counts.hooks, onCommitFiberUnmount() {},
    onCommitFiberRoot(_i, root) {
      const next = new Map();
      function visit(fiber) {
        for (let f = fiber; f; f = f.sibling) {
          const p = f.memoizedProps;
          if (typeof f.type !== 'string' && p && typeof p === 'object') {
            let kind, id;
            if (p.s && p.activeRow && 'k' in p) { kind = 'sets'; id = 'set/' + p.s.id; }
            if (p.data?.[0]?.[0]?.sets?.length && p.renderItem && p.keyExtractor) { kind = 'lists'; id = f.type; }
            if (p.writing && 'initial' in p) { kind = 'memo'; id = 'memo/' + p.id; }
            if (p.persistTip && 'logs' in p && p.initial) kind = id = 'editor';
            if (p.draft && p.counts && p.change && 'compact' in p) kind = id = 'live';
            if (kind) {
              const prev = previous.get(id);
              // PerformedWork distinguishes actual renders from memo bailouts.
              if (!prev || (prev !== f && (f.flags & 1))) counts[kind]++;
              next.set(id, f);
            }
          }
          if (f.child) visit(f.child);
        }
      }
      visit(root.current);
      if (next.has('editor')) previous = next;
    },
  };
  const start = window.setInterval.bind(window), stop = window.clearInterval.bind(window);
  const clocks = window.workoutClocks = new Set();
  window.setInterval = (fn, ms, ...args) => {
    const timer = start(fn, ms, ...args);
    if (ms === 1000) clocks.add(timer);
    return timer;
  };
  window.clearInterval = timer => { clocks.delete(timer); stop(timer); };
}

const read = page => page.evaluate(() => window.workoutCounts);
const intervals = page => page.evaluate(() => [...window.workoutClocks]);
const delay = ms => ({ wait: ms, noSettle: true });
const tap = label => ({ click: { label }, noSettle: true });
const check = measure => ({ measure, noSettle: true });
const measure = (label, action, expectedRows = 0) => check(async page => {
  const before = await read(page);
  assert.ok(before.sets >= 3 && before.lists && before.editor && before.live && before.memo);
  await action(page);
  const after = await read(page);
  const delta = Object.fromEntries(Object.keys(before).map(k => [k, after[k] - before[k]]));
  console.log(label, delta);
  assert.equal(delta.sets, expectedRows);
  if (label !== 'controls' && !expectedRows) {
    assert.equal(delta.editor, 0);
    assert.equal(delta.lists, 0);
  }
  if (label === 'pad timer' || label === 'memo timer') assert.ok(delta.live >= 2);
  if (label === 'memo timer') assert.ok(delta.memo > 0);
});

const base = shots[0];
let baseline;
const open = '은별 접기 최근 기록 펼치기';
const field = '은별 접기 한 줄 메모';
const toggle = (page, label) => page.getByLabel(label, { exact: true }).first().click();
const seconds = page => page.evaluate(() => {
  const text = document.querySelector('[aria-label^="휴식 "][aria-label*=":"]')?.textContent;
  if (!text) throw new Error('No clock');
  const [min, sec] = text.split(':').map(Number);
  return min * 60 + sec;
});
const visibility = (page, state) => page.evaluate(state => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
  document.dispatchEvent(new Event('visibilitychange'));
}, state);
export default [{ ...base, name: 'workout-render-probe',
  initScript: base.initScript + '\n;(' + instrument.toString() + ')();',
  steps: [
    check(async page => { baseline = await intervals(page); }),
    tap('새벽빛 시작'), record, record, delay(600),
    measure('recent', async page => {
      await toggle(page, open);
      await page.getByText('왼쪽부터 반짝였다.', { exact: true }).waitFor();
      await toggle(page, '은별 접기 최근 기록 접기');
    }),
    tap('은별 접기 2세트 무게 kg'), delay(450),
    measure('pad timer', async page => {
      assert.equal((await intervals(page)).length, baseline.length + 1);
      const before = await seconds(page);
      await page.waitForTimeout(2450);
      assert.ok(before - await seconds(page) >= 2);
    }),
    measure('two pad keys', async page => {
      await toggle(page, '2');
      await toggle(page, '7');
      const kg = n => page.getByLabel('은별 접기 ' + n + '세트 무게 kg', { exact: true }).first().inputValue();
      assert.equal(await kg(2), '27');
      assert.equal(await kg(3), '16');
    }, 2),
    measure('controls', async page => {
      const before = await seconds(page);
      await toggle(page, '휴식 5초 늘리기');
      const added = await seconds(page) - before;
      assert.ok(added >= 4 && added <= 5);
      await toggle(page, '휴식 5초 줄이기');
      assert.ok(Math.abs(before - await seconds(page)) <= 1);
    }),
    tap(field), delay(480),
    measure('memo timer', async page => {
      const line = '금빛 점이 한 줄로 이어졌다.';
      for (const c of line) await page.keyboard.insertText(c);
      await page.waitForTimeout(2250);
      assert.equal(await page.getByLabel(field, { exact: true }).first().inputValue(), line);
      assert.ok(await page.evaluate(line => Object.keys(localStorage).some(key =>
        key.endsWith('/.active') && localStorage[key].includes(line)), line));
    }),
    check(async page => {
      const before = await seconds(page);
      await visibility(page, 'hidden');
      assert.equal((await intervals(page)).length, baseline.length);
      const paused = await read(page);
      await page.waitForTimeout(2350);
      assert.equal((await read(page)).live, paused.live);
      await visibility(page, 'visible');
      await page.waitForTimeout(160);
      const elapsed = before - await seconds(page);
      assert.ok(elapsed >= 2 && elapsed <= 4);
      assert.equal((await intervals(page)).length, baseline.length + 1);
      console.log('Background paused, foreground caught up by ' + elapsed + 's');
    }),
    tap('메모 입력 완료'), tap('마치기'), tap('이대로 저장'), delay(500),
    check(async page => {
      assert.equal((await intervals(page)).length, baseline.length);
      console.log('Clock removed at finish');
    }),
  ] }];
