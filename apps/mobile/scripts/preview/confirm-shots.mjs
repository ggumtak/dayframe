// node scripts/preview/run.mjs --shots scripts/preview/confirm-shots.mjs
import assert from 'node:assert/strict';
import { largeText, releases, rpc } from './record-preview.mjs';

const habits = count => db => {
  db.habits = Array.from({ length: count }, (_, i) => ({
    ...db.habits[0], id: '00000000-0000-4000-8005-' + String(i + 1).padStart(12, '0'),
    name: '아침 운동 ' + (i + 1),
  }));
  db.habitLogs = [];
};

const tap = label => ({ click: { label } });
const assistant = [
  tap('먼저 AI 연결 키를 저장해 주세요'),
  { fill: { label: 'AI 연결 키', value: 'sk-ant-api03-preview' + 'x'.repeat(60) + 'abcd' } },
  tap('저장'), { wait: 300 }, tap('뒤로'),
  { fill: { label: '무엇을 도와드릴까요?', value: '습관 36개 삭제해줘' } },
  tap('자유 대화'), { wait: 600 }, tap('선택한 36개 삭제 확인'),
];
const selectAll = [
  tap('습관 메뉴'), { wait: 450 }, tap('여러 개 선택'), { wait: 450 },
  { click: { text: '모두 선택' } }, tap('삭제'),
];

const footer = label => ({ noSettle: true, measure: async page => {
  for (const name of [label, '취소']) {
    const button = page.getByRole('button', { name, exact: true }).last();
    const ok = await button.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.height >= 48 && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth
        && [r.top + 8, r.bottom - 8].every(y => el.contains(document.elementFromPoint(r.left + r.width / 2, y)));
    }, undefined, { timeout: 3000 });
    assert.ok(ok, name + ' must be visible and tappable');
  }
} });

const press = name => ({ measure: page => page.getByRole('button', { name, exact: true }).last().click({ timeout: 3000 }) });
// 36 archived habits and two in use, one of them with the name of an archived one: exactly the chosen ones are deleted.
const some = '00000000-0000-4000-8006-';
let gone; let store; let asked;
/** The habits the app asks the server to delete from now on. */
const deletes = page => {
  const ids = [];
  page.on('request', r => { if (r.method() === 'DELETE') ids.push(r.url().split('?')[0].split('/').at(-1)); });
  return ids;
};
const archived = {
  name: 'confirm-archived', path: '/assistant', viewport: { width: 360, height: 720 }, initScript: rpc + releases,
  prepare: db => {
    store = db;
    const one = (i, extra) => ({ ...db.habits[0], id: some + String(i).padStart(12, '0'), name: '습관 ' + i, archived_at: null, ...extra });
    db.habits = [one(1, { name: '습관 20' }), one(2),
      ...Array.from({ length: 36 }, (_, i) => one(i + 11, { archived_at: '2026-01-01T00:00:00.000Z' }))];
    db.habitLogs = db.habits.map((h, i) => ({ ...db.habitLogs[0], id: some.replace('8006', '8007') + String(i).padStart(12, '0'), habit_id: h.id }));
    gone = db.habits.slice(2).map(h => h.id);
  },
  steps: [
    ...assistant.slice(0, 5), { fill: { label: '무엇을 도와드릴까요?', value: '보관한 습관 전부 삭제해줘' } },
    tap('자유 대화'), { wait: 600 },
    { measure: async page => {
      const said = page.getByText('확실하지 않은 것은 뺐어요').filter({ visible: true }).first();
      await said.scrollIntoViewIfNeeded({ timeout: 3000 });
      assert.ok(await said.isVisible());
    }, noSettle: true }, { snap: 'reply' }, { expectText: '적용할 변경 37/37' }, { snap: 'top' },
    { measure: async page => assert.equal(await page.getByText(/^보관 중 · /).count(), 36), noSettle: true },
    tap('선택한 37개 삭제 확인'), { wait: 400 }, { expectText: '항목 37개를 삭제할까요?' },
    { measure: async page => assert.match(await page.getByText(/^• 습관 /).first().textContent(), /‘습관 20’ \(사용 중\)/), noSettle: true },
    { snap: 'sheet' }, press('취소'), { wait: 400 },
    { measure: async page => {
      assert.equal(store.habits.length, 38, 'nothing before the owner agrees');
      await page.getByText(/^사용 중 · /).filter({ visible: true }).first().click({ timeout: 3000 });
    }, noSettle: true },
    { snap: 'unticked' },
    { measure: page => { asked = deletes(page); }, noSettle: true },
    tap('선택한 36개 삭제 확인'), { wait: 400 }, press('36개 삭제'), { wait: 2500 }, { snap: 'after' },
    { measure: async () => {
      const kept = [some + '000000000001', some + '000000000002'];
      assert.deepEqual(store.habits.map(h => h.id), kept);
      assert.deepEqual(kept.map(id => store.habitLogs.filter(log => log.habit_id === id).length), [1, 1]);
      assert.deepEqual([...asked].sort(), [...gone].sort());
    }, noSettle: true },
  ],
};
// Two of them are used again on another device after they were proposed: the rest go, those two stay.
const restored = {
  ...archived, name: 'confirm-restored', steps: [
    ...archived.steps.slice(0, archived.steps.findIndex(step => step.snap === 'reply')),
    { measure: async page => {
      asked = deletes(page);
      for (const id of [gone[3], gone[30]]) store.habits.find(h => h.id === id).archived_at = null;
      // Archived again meanwhile: not the state that was agreed to either.
      store.habits.find(h => h.id === gone[31]).archived_at = '2026-01-05T00:00:00.000Z';
      // Read again on reconnect only a minute after the last time.
      await page.waitForTimeout(61_000);
      const read = page.waitForResponse(r => r.request().method() === 'GET' && /\/habits(\?|$)/.test(r.url()), { timeout: 8000 });
      await page.evaluate(() => { window.dispatchEvent(new Event('offline')); window.dispatchEvent(new Event('online')); });
      await read;
      await page.waitForTimeout(500);
    }, noSettle: true },
    tap('선택한 37개 삭제 확인'), { wait: 400 }, { snap: 'sheet' }, press('37개 삭제'), { wait: 2500 }, { snap: 'after' },
    { measure: async () => {
      const kept = [gone[3], gone[30], gone[31]];
      assert.deepEqual([...asked].sort(), [some + '000000000001', ...gone.filter(id => !kept.includes(id))].sort());
      assert.deepEqual(store.habits.map(h => h.id), [some + '000000000002', ...kept]);
      assert.equal(store.habitLogs.filter(log => [some + '000000000002', ...kept].includes(log.habit_id)).length, 4);
    }, noSettle: true },
  ],
};

export default [archived, restored, ...[[36, 360], [300, 360], [500, 320]].map(([count, width]) => {
  const ai = count === 36;
  const check = footer(ai ? '36개 삭제' : '삭제');
  const more = '외 ' + (count - 4) + '개 더 보기';
  return {
    name: 'confirm-' + count, path: ai ? '/assistant' : '/habits',
    viewport: { width, height: 720 }, prepare: habits(count), initScript: rpc + releases + (width === 320 ? largeText : ''),
    steps: [
      ...(ai ? assistant : selectAll), { wait: 400 },
      { expectText: ai ? '항목 36개를 삭제할까요?' : `선택한 습관 ${count}개를 삭제할까요?` },
      { expectText: more }, check,
      { measure: async page => {
        assert.equal(await page.getByText(/^• .*아침 운동 /).count(), 4);
        assert.equal(await page.getByText('습관 기록이 사라져요. 되돌릴 수 없어요.').count(), 1);
      }, noSettle: true }, { snap: 'collapsed' },
      { click: { text: more } }, { expectText: '접기' }, check, { snap: 'expanded' },
      { measure: async page => {
        const mounted = await page.getByText(/^• .*아침 운동 /).count();
        assert.ok(mounted > 4 && (ai || mounted < 150), 'expected a virtualized list, got ' + mounted);
      }, noSettle: true },
      { viewport: { width, height: 360 } }, check,
      { measure: async page => {
        const moved = await page.getByText('접기', { exact: true }).last().evaluate(el => {
          while (el && getComputedStyle(el).overflowY !== 'auto' && getComputedStyle(el).overflowY !== 'scroll') el = el.parentElement;
          if (!el) return false;
          el.scrollTop += 500;
          return el.scrollTop > 0;
        });
        assert.ok(moved, 'the list must scroll');
      } }, check,
      { click: { text: '접기' } }, { expectText: more }, { viewport: { width, height: 720 } }, check,
    ],
  };
})];
