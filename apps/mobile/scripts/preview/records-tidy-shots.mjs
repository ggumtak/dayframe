import { USER_ID } from './fixtures.mjs';
import { releases, rpc } from './record-preview.mjs';

const text = '상대의 말을 끝까지 듣고 요지를 파악하자. 말할 때는 나에게 집중하자.';
const createdAt = '2026-12-10T02:00:00.000Z';
const previous = '산책할 때 휴대폰은 주머니에 두자.';
const items = [
  { id: 'r1', kind: 'resolve', text, createdAt },
  { id: 'r2', kind: 'resolve', text: previous, createdAt: '2026-11-30T02:00:00.000Z' },
  { id: 'i', kind: 'insight', text: '밖에 나가 걸으면 생각이 정리된다.', createdAt, pinned: true },
];
const key = 'dayframe-insights-v1';
const storage = { 'account-sync/mirror-owner': USER_ID, [key]: JSON.stringify(items) };
const active = { ...storage, [key]: JSON.stringify([{ ...items[0], activeResolutionAt: createdAt }, ...items.slice(1)]) };
const tap = label => ({ click: { label } });
const expect = expectText => ({ expectText });
const seeResolution = expect('하루의 다짐');
const shared = { storage, initScript: rpc + releases, deviceScaleFactor: 1 };
const strip = { measure: async page => {
  const labels = ['관찰일기', '실수노트', '우정잉 일기'];
  for (const label of labels) {
    const tab = page.getByRole('tab', { name: label, exact: true });
    await tab.waitFor({ timeout: 3000 });
    if (!await tab.evaluate(el => el.getBoundingClientRect().right <= innerWidth &&
      [...el.querySelectorAll('*')].every(node => node.scrollWidth <= node.clientWidth + 1))) throw Error('Clipped ' + label);
  }
} };

// Verify a resolution update in isolation, without counting memo bailouts.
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
export default [
  { ...shared, name: 'records-renders', path: '/', storage: active,
    initScript: shared.initScript + ';(' + instrument.toString() + ')();',
    steps: [seeResolution, tap('하루의 다짐: ' + text), tap('수정'),
      { fill: { label: '다짐 입력', value: '바뀐 문구' } },
      { measure: async page => {
        const before = await page.evaluate(() => window.rowRenders);
        await page.getByLabel('저장', { exact: true }).first().click({ timeout: 3000 });
        await page.getByText('바뀐 문구', { exact: true }).first().waitFor({ timeout: 3000 });
        const after = await page.evaluate(() => window.rowRenders);
        if (!before || after !== before) throw Error('TaskRow renders ' + before + ' → ' + after);
      } },
    ] },
  { ...shared, name: 'records-clock', path: '/diary?section=thought', steps: [
    { measure: async page => {
      await page.locator('[aria-label^="현재 시각 "][aria-label$=" 넣기"]').first().click({ timeout: 3000 });
      const body = page.getByLabel('관찰일기 본문', { exact: true });
      if (!/\d{2}:\d{2}/.test(await body.inputValue())) throw Error('Missing timestamp');
    } },
    tap('하루 돌아보기'),
  ] },
  ...[320, 412].flatMap(width => {
    const viewport = { width, height: width === 320 ? 700 : 915 };
    const shot = (name, path, steps = [], seed = storage) =>
      ({ ...shared, name: name + '-' + width, path, viewport, steps, storage: seed });
    return [
      ...['thought', 'mistake', 'rewrite'].map(section => shot(section, '/diary?section=' + section, [strip])),
      shot('collection', '/diary', [tap('모아보기'), expect('깨달음')]),
      shot('insight', '/diary?section=insight', [tap('다짐: ' + text), tap('하루의 다짐으로 표시'), seeResolution]),
      shot('today-empty', '/', [{ rejectText: '하루의 다짐' }]),
      shot('today', '/', [seeResolution], active),
    ];
  }),
  { ...shared, name: 'records-back', path: '/diary?section=rewrite', steps: [
    tap('모아보기'), tap('버킷리스트'), tap('기록으로 돌아가기'), tap('우정잉 일기 검색'),
  ] },
  { ...shared, name: 'records-saved', path: '/diary', storage: { ...storage, 'dayframe-diary-section': 'insight' },
    steps: [tap('기록으로 돌아가기'), strip, tap('더 보기'), expect('AI 주제 받기')] },
  { ...shared, name: 'records-switch', path: '/', storage: active, steps: [
    ...['오전', '오후', '저녁', '전체'].flatMap(label => [
      { measure: page => page.locator('[role=tab][aria-label^="' + label + ',"]').first().click({ timeout: 3000 }) }, seeResolution,
    ]),
    tap('하루의 다짐: ' + text), { snap: 'menu' }, tap('수정'),
    { fill: { label: '다짐 입력', value: '한 번 더 생각하자.' } }, tap('저장'),
    tap('하루의 다짐: 한 번 더 생각하자.'), tap('새 다짐으로 바꾸기'), { snap: 'picker' }, { click: { text: previous } },
    tap('하루의 다짐: ' + previous), tap('새 다짐으로 바꾸기'),
    { fill: { label: '다짐 입력', value: '매일 한 줄 쓰자.' } }, tap('새 다짐으로 표시'),
    tap('하루의 다짐: 매일 한 줄 쓰자.'), tap('표시 해제'), { rejectText: '하루의 다짐' },
    { measure: async page => {
      const rows = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
      if (rows.length !== 4 || rows.some(row => row.activeResolutionAt) ||
        !rows.some(row => row.id === 'r1' && row.text === '한 번 더 생각하자.' && row.createdAt === createdAt)) throw Error('Resolution history');
    } },
  ] },
];
