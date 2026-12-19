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
  tap('먼저 키를 저장해 주세요'),
  { fill: { label: 'Anthropic 키', value: 'sk-ant-api03-preview' + 'x'.repeat(60) + 'abcd' } },
  tap('저장'), { wait: 300 }, tap('뒤로'),
  { fill: { label: '무엇을 도와드릴까요?', value: '습관 36개 삭제해줘' } },
  tap('자유 부탁'), { wait: 600 }, tap('선택한 36개 삭제 확인'),
];
const selectAll = [
  tap('습관 메뉴'), { wait: 450 }, tap('여러 개 선택'), { wait: 450 },
  { click: { text: '전체 선택' } }, tap('삭제'),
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

export default [[36, 360], [300, 360], [500, 320]].map(([count, width]) => {
  const ai = count === 36;
  const check = footer(ai ? '36개 삭제' : '삭제');
  const more = '외 ' + (count - 4) + '개';
  return {
    name: 'confirm-' + count, path: ai ? '/assistant' : '/habits',
    viewport: { width, height: 720 }, prepare: habits(count), initScript: rpc + releases + (width === 320 ? largeText : ''),
    steps: [
      ...(ai ? assistant : selectAll), { wait: 400 },
      { expectText: ai ? '항목 36개를 삭제할까요?' : `선택한 습관 ${count}개를 삭제할까요?` },
      { expectText: more }, check,
      { measure: async page => {
        assert.equal(await page.getByText(/^• .*아침 운동 /).count(), 4);
        assert.equal(await page.getByText('모든 기록이 사라지며 되돌릴 수 없습니다', { exact: true }).count(), 1);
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
});
