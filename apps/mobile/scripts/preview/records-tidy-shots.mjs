import assert from 'node:assert/strict';

import { MORNING, USER_ID } from './fixtures.mjs';
import { choose, notebook, notebooks, tab } from './notebooks.mjs';
import { largeText, releases, rpc, scaleText } from './record-preview.mjs';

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
const marker = 'dayframe-active-resolution-v1';
const localMarker = 'account-sync/local/' + USER_ID + '/' + marker;
const active = { ...storage, [localMarker]: JSON.stringify({ id: 'r1', at: createdAt }) };
const tap = label => ({ click: { label } });
/** 하루 한눈에, from the day's count on 할 일. */
const day = { click: { text: '하루 한눈에' } };
const expect = expectText => ({ expectText });
const seeResolution = expect('하루의 다짐');
const shared = { storage, initScript: rpc + releases, deviceScaleFactor: 1 };
const sections = Object.keys(notebooks);
const stableGrid = { measure: async page => {
  const start = await notebook('thought').measure(page);
  for (const section of sections.slice(1)) {
    await tab(page, section).click({ timeout: 3000 });
    assert.deepEqual(await notebook(section).measure(page), start);
  }
} };
const saved = value => ({ ...storage, 'dayframe-account': USER_ID, 'dayframe-diary-section': value });
const unchanged = value => ({ measure: async page => {
  assert.equal(await page.evaluate(() => localStorage.getItem('dayframe-diary-section')), value);
} });
const link = section => ({ measure: page => page.evaluate(next => {
  history.pushState(null, '', '/diary?section=' + next + '&at=2');
  dispatchEvent(new PopStateEvent('popstate', { state: null }));
}, section) });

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
const remote = (rows, record = key) => ({ measure: async page => {
  await page.evaluate(([k, value]) => window.previewRecordChange(k, value), [record, rows]);
  await page.waitForFunction(([k, value]) => localStorage.getItem(k) === JSON.stringify(value),
    [record === marker ? localMarker : record, rows], { timeout: 5000 });
} });
const input = page => page.getByLabel('다짐 입력', { exact: true });
const fill = value => ({ fill: { label: '다짐 입력', value } });
const syncedText = value => [{ ...items[0], text: value }, ...items.slice(1)];
const switched = { id: 'r2', at: '2026-12-11T02:00:00.000Z' };
const cleared = { id: null, at: '2026-12-12T02:00:00.000Z' };
const selectionId = page => page.evaluate(k => JSON.parse(localStorage.getItem(k))?.id, localMarker);
const checkDraft = value => ({ measure: async page => {
  if (await input(page).inputValue({ timeout: 2000 }) !== value) throw Error('Draft lost or stale');
} });
const narrow = { width: 320, height: 700 };
const older = Array.from({ length: 32 }, (_, i) => ({
  id: 'old-' + i, kind: 'resolve', text: '저장된 다짐 ' + (i + 1), createdAt: '2025-01-01T00:00:00.000Z',
}));
const wishes = Array.from({ length: 24 }, (_, i) => ({ id: 'w' + i, title: '여행 ' + i, done: false }));

export default [
  { ...shared, name: 'records-review-today', path: '/diary?section=thought&review=1',
    steps: [{ measure: page => page.getByText(/^오늘 · .* 돌아보기$/).waitFor({ timeout: 3000 }) }] },
  { ...shared, name: 'records-wish-redirect', path: '/bucket-list?wish=w21&at=2', viewport: narrow,
    storage: { ['local/bucket-v2/' + encodeURIComponent(USER_ID)]: JSON.stringify({
      revision: 1, base: { wishes, deletedIds: [] }, blocked: [], imported: [],
    }) },
    steps: [notebook('bucket'), { measure: async page => {
      const target = page.getByText(wishes[21].title, { exact: true });
      await target.waitFor({ timeout: 3000 });
      const params = new URL(page.url()).searchParams;
      if (params.get('wish') !== 'w21' || params.get('at') !== '2' ||
        !await target.evaluate(el => el.getBoundingClientRect().bottom < innerHeight)) throw Error('Lost wish target');
    } }] },
  ...[false, true].flatMap(clear => [
    ['edit', syncedText('다른 기기의 문구')],
    ['delete', items.slice(1)],
    ['convert', [{ ...items[0], kind: 'insight', text: '다른 기기의 깨달음' }, ...items.slice(1)]],
  ].map(([change, rows]) => ({
    ...shared, name: 'records-' + (clear ? 'clear-' : 'mark-') + change, path: '/diary?section=insight',
    storage: clear ? active : storage, viewport: narrow, steps: [
      tap((clear ? '하루의 다짐: ' : '다짐: ') + text), { fill: { label: '내용 수정', value: '내 문구' } },
      remote(rows),
      { measure: async page => {
        const before = await page.evaluate(k => window.previewRecord(k), key);
        await page.getByLabel(clear ? '할 일에서 숨기기' : '할 일에 표시', { exact: true }).click({ timeout: 3000 });
        if (clear || change === 'edit') {
          await page.waitForFunction(([k, id]) => window.previewRecord(k)?.payload?.id === id,
            [marker, clear ? null : 'r1'], { timeout: 5000 });
        } else {
          await page.getByText('다짐이 바뀌어 표시를 바꾸지 못했어요.', { exact: true }).waitFor({ timeout: 3000 });
        }
        const field = page.getByLabel('내용 수정', { exact: true });
        if (!await field.isVisible() || await field.inputValue() !== '내 문구') throw Error('Marker lost the draft');
        const [disk, server] = await page.evaluate(k => [localStorage.getItem(k), window.previewRecord(k)], key);
        if (disk !== JSON.stringify(rows) || JSON.stringify(server) !== JSON.stringify(before)) throw Error('Marker wrote insights');
        const expected = clear ? null : change === 'edit' ? 'r1' : undefined;
        if (await selectionId(page) !== expected) throw Error('Wrong selection');
      } }, { snap: 'draft' }, tap('저장'),
      { measure: async page => {
        await page.waitForFunction(k => window.previewRecord(k)?.payload.some(row => row.text === '내 문구'), key, { timeout: 5000 });
        const copies = await page.evaluate(k => [JSON.parse(localStorage.getItem(k)), window.previewRecord(k).payload], key);
        for (const copy of copies) {
          if (JSON.stringify(copy.slice(0, -1)) !== JSON.stringify(rows) || copy.at(-1).id === 'r1' ||
            copy.at(-1).text !== '내 문구' || copy.at(-1).kind !== 'resolve') throw Error('Save lost synced writing');
        }
      } },
    ],
  }))),
  { ...shared, name: 'records-sync-text', path: '/', storage: active, steps: [
    tap('하루의 다짐: ' + text), tap('수정'), remote(syncedText('동기화된 문구')), checkDraft('동기화된 문구'),
    { measure: async page => {
      if (!await page.getByLabel('저장', { exact: true }).first().isDisabled()) throw Error('Clean save enabled');
    } },
    fill('내 문구'), remote(syncedText('다른 기기의 문구')), checkDraft('내 문구'), tap('저장'),
    { measure: async page => {
      const rows = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
      if (rows.length !== 4 || rows.find(row => row.id === 'r1')?.text !== '다른 기기의 문구' ||
        await selectionId(page) !== 'r1' || !rows.some(row => row.text === '내 문구' && row.id !== 'r1')) throw Error('Lost conflict copy');
    } },
  ] },
  ...['edit', 'replace'].map(mode => ({
    ...shared, name: 'records-sync-' + mode, path: '/', storage: active, viewport: narrow, steps: [
      tap('하루의 다짐: ' + text), tap(mode === 'edit' ? '수정' : '다른 다짐으로 바꾸기'),
      fill('작성 중인 다짐'), remote(switched, marker), checkDraft('작성 중인 다짐'),
      remote(cleared, marker), checkDraft('작성 중인 다짐'), { snap: 'draft' }, tap(mode === 'edit' ? '저장' : '따로 저장'),
      { measure: async page => {
        const rows = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
        const saved = rows.find(row => row.text === '작성 중인 다짐');
        if (!saved || (mode === 'edit') !== (saved.id === 'r1') || rows.some(row => 'activeResolutionAt' in row) || await selectionId(page) !== null ||
          rows.find(row => row.id === 'r2')?.text !== previous) throw Error('Wrong draft target or selection');
      } },
    ],
  })),
  { ...shared, name: 'records-picker-320', path: '/', viewport: narrow,
    storage: { ...active, [key]: JSON.stringify([...JSON.parse(active[key]), ...older]) },
    steps: [tap('하루의 다짐: ' + text), tap('다른 다짐으로 바꾸기'),
      { measure: async page => {
        await input(page).focus();
        await page.setViewportSize({ width: 320, height: 380 }); // Simulate 320 dp occupied by the keyboard.
      } }, { snap: 'keyboard' },
      { measure: async page => {
        await page.mouse.move(160, 310);
        await page.mouse.wheel(0, 3000);
      } }, { snap: 'end' },
      { measure: async page => {
        const last = page.getByText(older.at(-1).text, { exact: true });
        if (!await last.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight && el.getBoundingClientRect().top >= 0)
          || !await input(page).evaluate(el => el === document.activeElement)) throw Error('Unreachable with keyboard');
        await last.tap({ timeout: 3000 });
      } }, tap('하루의 다짐: ' + older.at(-1).text),
    ] },
  ...['write', 'pick'].map(mode => ({
    // After noon its line has left the list, and 하루 한눈에 has it.
    ...shared, now: MORNING + 5 * 3600e3, name: 'records-menu-' + mode, path: '/', viewport: { width: 360, height: 760 }, steps: [
      day, { snap: 'menu' }, tap('하루의 다짐 정하기'), { snap: 'sheet' },
      ...(mode === 'write' ? [fill('새 문구'), tap('새 다짐으로 표시'), tap('하루의 다짐: 새 문구')]
        : [{ click: { text: previous } }, tap('하루의 다짐: ' + previous)]),
      { click: { text: '표시 해제' } }, { rejectText: previous }, day, tap('하루의 다짐 정하기'),
    ],
  })),
  { ...shared, name: 'records-menu-active', path: '/', storage: active, steps: [seeResolution, day, { rejectText: '하루의 다짐 정하기' }] },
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
      await page.locator('[aria-label^="현재 시간 "][aria-label$=" 넣기"]').first().click({ timeout: 3000 });
      const body = page.getByLabel('관찰일기 본문', { exact: true });
      if (!/\d{2}:\d{2}/.test(await body.inputValue())) throw Error('Missing timestamp');
    } },
    tap('하루 돌아보기'),
  ] },
  ...[320, 360, 412].flatMap(width => {
    const viewport = { width, height: width === 320 ? 700 : width === 360 ? 760 : 915 };
    const shot = (name, path, steps = [], seed = storage) =>
      ({ ...shared, name: name + '-' + width, path, viewport, steps, storage: seed });
    return [
      ...sections.filter(id => id !== 'insight').map(id => shot(id, '/diary?section=' + id, [notebook(id, 3)])),
      ...[1, 1.3, 1.5, 2].map(scale => ({
        ...shot('notebooks-' + scale, '/diary', [stableGrid]),
        initScript: shared.initScript + scaleText(scale),
      })),
      { ...shot('legacy-link-large', '/diary?section=box', [notebook('thought', 2), unchanged('insight')], saved('insight')),
        initScript: shared.initScript + largeText },
      shot('insight', '/diary?section=insight', [notebook('insight', 3), tap('다짐: ' + text), tap('할 일에 표시'), expect('할 일에서 숨기기'), tap('취소'), seeResolution]),
      shot('today-empty', '/', [{ rejectText: '하루의 다짐' }]),
      shot('today', '/', [seeResolution], active),
    ];
  }),
  { ...shared, name: 'records-wrapped-labels', path: '/diary', viewport: narrow, initScript: shared.initScript + scaleText(2.5),
    steps: [stableGrid, { measure: async page => {
      assert.ok((await tab(page, 'note').boundingBox()).height > 48, 'wrapped labels must raise every cell');
    } }] },
  { ...shared, name: 'records-filtered', path: '/diary?section=insight',
    storage: { ...storage, [key]: JSON.stringify([...items, ...older]) },
    steps: [notebook('insight'), { fill: { label: '깨달음 찾기', value: '없는 말' } }, expect('찾는 기록이 없어요.'),
      choose('note'), choose('insight'), expect('찾는 기록이 없어요.'),
      { measure: async page => assert.equal(await page.getByLabel('깨달음 찾기').inputValue(), '없는 말') },
      { rejectText: '아직 깨달음이나 다짐이 없어요.' }, tap('검색어 지우기'), expect(previous)] },
  { ...shared, name: 'records-back', path: '/diary?section=rewrite', steps: [
    notebook('rewrite'), choose('bucket'), notebook('bucket'), choose('rewrite'), notebook('rewrite'),
    tap('더 보기'), tap('우정잉 일기 검색'), expect('우정잉 일기 검색'),
  ] },
  { ...shared, name: 'records-search-access', path: '/diary', viewport: { width: 360, height: 640 },
    steps: sections.flatMap(id => [choose(id), notebook(id), tap('모든 기록 검색'), expect('모든 기록 검색'), tap('뒤로'), notebook(id)]) },
  { ...shared, name: 'records-saved', path: '/diary', storage: saved('insight'),
    steps: [notebook('insight'), unchanged('insight'), choose('thought'), notebook('thought'), tap('더 보기'), expect('AI 주제 받기')] },
  ...['box', 'invalid'].map(value => ({ ...shared, name: 'records-saved-' + value, path: '/diary', storage: saved(value),
    steps: [notebook('thought'), unchanged(value)] })),
  { ...shared, name: 'records-mounted-links', path: '/diary', storage: saved('note'),
    steps: [notebook('note'), ...sections.flatMap(id => [link(id), notebook(id)]), link('box'), notebook('thought'), unchanged('note')] },
  { ...shared, name: 'records-switch', path: '/', storage: active, steps: [
    ...['오전', '오후', '저녁', '전체'].flatMap(label => [
      tap('더 보기'), { wait: 400 }, { click: { text: '시간대' } },
      { measure: page => page.getByText(new RegExp('^' + label + '( \\d+)?$')).last().click({ timeout: 3000 }) }, seeResolution,
    ]),
    tap('하루의 다짐: ' + text), { snap: 'menu' }, tap('수정'),
    { fill: { label: '다짐 입력', value: '한 번 더 생각하자.' } }, tap('저장'),
    tap('하루의 다짐: 한 번 더 생각하자.'), tap('다른 다짐으로 바꾸기'), { snap: 'picker' }, { click: { text: previous } },
    tap('하루의 다짐: ' + previous), tap('다른 다짐으로 바꾸기'),
    { fill: { label: '다짐 입력', value: '매일 한 줄 쓰자.' } }, tap('새 다짐으로 표시'),
    tap('하루의 다짐: 매일 한 줄 쓰자.'), tap('표시 해제'), { rejectText: '하루의 다짐: ' },
    { measure: async page => {
      const rows = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
      if (rows.length !== 4 || rows.some(row => 'activeResolutionAt' in row) || await selectionId(page) !== null ||
        !rows.some(row => row.id === 'r1' && row.text === '한 번 더 생각하자.' && row.createdAt === createdAt)) throw Error('Resolution history');
    } },
  ] },
];
