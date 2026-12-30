// 목록 and the left menu (☰): what stands there at rest, and where everything that left the first view now is.
//   node scripts/preview/run.mjs --shots scripts/preview/lists-calm-shots.mjs --out <dir> [--dark]
import assert from 'node:assert/strict';

import { createFixtures, MORNING, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

const phone = { width: 360, height: 760 }, small = { width: 320, height: 700 };
const base = {
  path: '/inbox', now: MORNING, viewport: phone, initScript: rpc + releases,
  storage: { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID },
};
const large = { ...base, viewport: small, initScript: rpc + releases + largeText };
const { projects } = createFixtures();
const [WORK, HOME] = projects.map(project => project.name);

const named = (page, label) => page.getByLabel(label, { exact: true }).filter({ visible: true }).last();
const press = async (page, label) => { await named(page, label).click({ timeout: 4000 }); await page.waitForTimeout(450); };
const there = (page, label) => named(page, label).waitFor({ timeout: 4000 });
const gone = async (page, label) => assert.equal(await page.getByLabel(label, { exact: true }).filter({ visible: true }).count(), 0, label + ' is still there');
const at = (page, path) => page.waitForFunction(p => location.pathname === p, path, { timeout: 4000 });
const run = (...steps) => steps.map(measure => ({ measure }));
const list = name => page => page.getByRole('button', { name: new RegExp('^' + name + ' \\d+$') }).filter({ visible: true }).last().click({ timeout: 4000 });
const snap = name => ({ snap: name });
const wait = { wait: 450 };

/** Everything that can be pressed, inside the open sheet or ☰ when there is one; and text that is cut or leaves the page. */
const look = page => page.evaluate(() => {
  const visible = el => { const r = el.getBoundingClientRect(); return r.width > 5 && r.height > 5 && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight; };
  // The swipe buttons lie under their row.
  const onTop = el => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(Math.min(Math.max(r.x + r.width / 2, 1), innerWidth - 1), Math.min(Math.max(r.y + r.height / 2, 1), innerHeight - 1));
    return !!hit && (el.contains(hit) || hit.contains(el));
  };
  const layers = [...document.querySelectorAll('[aria-modal=true],[role=dialog]')].filter(visible);
  const menu = [...document.querySelectorAll('[aria-label="새 목록 추가"]')].filter(visible).at(-1);
  let root = layers.at(-1) ?? menu ?? document.body;
  while (root === menu || (menu && root.contains(menu) && !root.querySelector('[aria-label="검색"]'))) root = root.parentElement;
  const outside = el => !el.closest('[role=tablist]') && !el.closest('[aria-hidden=true]');
  const presses = [...root.querySelectorAll('button,[role=button],[role=radio],[role=switch],input[type=checkbox]')]
    .filter(el => outside(el) && visible(el) && onTop(el) && !/메뉴 닫기/.test(el.getAttribute('aria-label') ?? '')).map(el => {
      const r = el.getBoundingClientRect();
      return { name: el.getAttribute('aria-label') || el.innerText.trim(), w: Math.round(r.width), h: Math.round(r.height) };
    });
  const bad = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const el = n.parentElement;
    if (!n.nodeValue.trim() || !outside(el) || !visible(el) || /feather/i.test(getComputedStyle(el).fontFamily)) continue;
    const r = el.getBoundingClientRect();
    if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 3) bad.push('cut: ' + n.nodeValue.trim());
    else if ((r.right > innerWidth + 1 || r.left < -1) && !el.closest('[data-rail]')) bad.push('out: ' + n.nodeValue.trim());
  }
  return { presses, bad };
});
/** At most `most` choices, each of them 44 high; `mayCut` names what is allowed to end in … (an address, a chip in its rail). */
const calm = (most, mayCut = /$^/, low = /$^/) => async page => {
  const { presses, bad } = await look(page);
  console.log('\n  ' + presses.length + ': ' + presses.map(p => `${p.name} ${p.w}x${p.h}`).join(' | '));
  assert.ok(presses.length <= most, 'too many: ' + presses.length);
  assert.deepEqual(presses.filter(p => p.h < 44 && !low.test(p.name)), [], 'too low');
  assert.deepEqual(bad.filter(text => !mayCut.test(text)), []);
};
const names = async (page, wanted) => assert.deepEqual((await look(page)).presses.map(p => p.name), wanted);
/** Sizes `calm` leaves out: the colours of a list and the ✕ of the filter are 44 both ways. */
const roomy = async page => {
  const boxes = await page.getByLabel(/^(색상 .+|필터 해제)$/).filter({ visible: true }).evaluateAll(all => all.map(el => { const r = el.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }));
  assert.ok(boxes.length && boxes.every(([w, h]) => w >= 44 && h >= 44), JSON.stringify(boxes));
};
const reach = async (page, locator) => { await locator.filter({ visible: true }).last().scrollIntoViewIfNeeded(); await locator.filter({ visible: true }).last().click({ timeout: 4000 }); await page.waitForTimeout(450); };
const watchLists = async page => { page.sent = []; page.on('request', r => { if (!['GET', 'OPTIONS'].includes(r.method()) && r.url().includes('/projects')) page.sent.push(r.method()); }); };
const switches = page => page.getByRole('switch').filter({ visible: true }).evaluateAll(all => all.map(el => el.checked ?? el.getAttribute('aria-checked') === 'true'));
const openEditor = async page => { await press(page, '더 보기'); await press(page, '목록 관리, ' + WORK); await press(page, '목록 수정'); };
/** The rail of lists scrolls sideways; task rows and chips keep the sizes the whole app gives them. */
const RAIL = /^out: |미분류|전체|업무|개인|건강/;
const ROWS = /./;

export default [
  { ...base, name: 'lists-inbox', steps: [...run(
    calm(16, RAIL, ROWS),
    async page => { for (const label of ['검색', '설정']) await gone(page, label); await there(page, '필터, 전체 4개'); await there(page, '미분류 하나씩 정리'); },
  ), snap('rest'), ...run(
    page => press(page, '필터, 전체 4개'), calm(6),
  ), snap('filter'), ...run(
    page => page.getByRole('radio', { name: /^날짜 없음/ }).click(), page => page.waitForTimeout(450),
    page => there(page, '필터, 날짜 없음 2개'), page => there(page, '날짜 정리'), page => gone(page, '분리수거 완료'),
  ), snap('filtered'), ...run(
    page => press(page, '필터 해제'), page => there(page, '분리수거 완료'),
    page => press(page, '필터, 전체 4개'), page => page.getByRole('button', { name: /^저장된 필터/ }).last().click(), page => page.waitForTimeout(500),
    page => page.getByRole('button', { name: /^가장 중요한 일/ }).last().click(), page => page.waitForTimeout(500),
    page => page.getByRole('heading', { name: '가장 중요한 일' }).last().waitFor({ timeout: 4000 }),
  )] },
  { ...base, name: 'lists-menu', steps: [...run(
    page => press(page, '더 보기'), calm(4), page => names(page, ['정렬, 직접 정렬', '여러 개 선택', '체크리스트 템플릿']),
  ), snap('inbox'), ...run(
    page => press(page, '정렬, 직접 정렬'), calm(5),
  ), snap('sort'), ...run(
    page => press(page, '이름순'), page => press(page, '더 보기'), page => there(page, '정렬, 이름순'),
    page => press(page, '체크리스트 템플릿'), calm(20, /./, ROWS),
  )] },
  { ...base, name: 'lists-select', steps: run(
    page => press(page, '더 보기'), page => press(page, '여러 개 선택'), page => page.getByText('0개 선택됨').last().waitFor({ timeout: 4000 }), page => gone(page, '미분류 하나씩 정리')) },
  { ...base, name: 'lists-one', steps: [...run(list(WORK), page => page.waitForTimeout(450), page => there(page, '1/6 완료'), page => there(page, '날짜 정리')), snap('rest'), ...run(
    page => press(page, '더 보기'), calm(4), page => names(page, ['정렬, 직접 정렬', '여러 개 선택', '체크리스트 템플릿', '목록 관리, ' + WORK]),
  ), snap('menu'), ...run(
    page => press(page, '목록 관리, ' + WORK), calm(5), page => names(page, ['목록 수정', '섹션 추가', '위로 옮기기', '아래로 옮기기', '목록 삭제']),
  ), snap('manage'), ...run(
    page => press(page, '아래로 옮기기'),
    async page => { const x = async label => (await page.locator(`[aria-label="${label}"]`).first().boundingBox()).x; assert.ok(await x(WORK + ' 5') > await x(HOME + ' 7'), 'the list did not move'); },
    page => press(page, '위로 옮기기'), page => press(page, '목록 수정'),
  ), snap('edit'), ...run(
    async page => assert.equal(await named(page, '목록 이름').inputValue(), WORK),
    roomy,
    page => press(page, '맨 위에 고정'), page => press(page, '진행률 표시'), page => press(page, '저장'),
    page => page.getByText('· ' + WORK, { exact: false }).first().waitFor({ timeout: 4000 }), page => gone(page, '1/6 완료'),
  )] },
  // Each switch counts at once, as a switch does: Back keeps it, and 저장 (a rename on the server) is not needed for it.
  { ...base, name: 'lists-switches', steps: run(watchLists, list(WORK), page => page.waitForTimeout(450), openEditor,
    async page => {
      const before = await switches(page);
      assert.deepEqual(before, [false, true, false, false]);
      for (const box of await page.getByRole('switch').filter({ visible: true }).all()) await box.click();
      await page.keyboard.press('Escape'); await page.waitForTimeout(500);
      await gone(page, '목록 이름');
      await openEditor(page);
      assert.deepEqual(await switches(page), before.map(on => !on), 'lost on Back');
      await press(page, '취소');
      await openEditor(page);
      assert.deepEqual(await switches(page), before.map(on => !on), 'lost on 취소');
      assert.deepEqual(page.sent, [], 'a switch wrote to the server');
      await press(page, '저장');
      await page.waitForTimeout(600);
      assert.equal(page.sent.length, 1, '저장 renames once: ' + page.sent);
    }) },
  // What the screen does not offer just now waits in ⋯.
  { ...base, name: 'lists-menu-filtered', steps: run(page => press(page, '필터, 전체 4개'), page => page.getByRole('radio', { name: /^날짜 없음/ }).click(), page => page.waitForTimeout(450), roomy,
    page => press(page, '더 보기'), calm(5), page => names(page, ['정렬, 직접 정렬', '여러 개 선택', '미분류 정리', '체크리스트 템플릿']),
    page => press(page, '미분류 정리'), page => page.getByText('1/4', { exact: true }).last().waitFor({ timeout: 4000 }).catch(() => page.getByText('0/4', { exact: true }).last().waitFor({ timeout: 1000 }))) },
  { ...base, name: 'lists-menu-paste', steps: [{ hold: { text: '휴대폰 사진 백업' } }, wait, ...run(page => press(page, '더 많은 기능'),
    async page => { if (await page.getByText('복사 · 복제').filter({ visible: true }).count()) await page.getByText('복사 · 복제').last().click(); await page.waitForTimeout(450); },
    page => page.getByRole('button', { name: /^할 일 복사/ }).filter({ visible: true }).last().click({ timeout: 4000 }), page => page.waitForTimeout(700),
    page => page.getByRole('button', { name: /붙여넣기/ }).filter({ visible: true }).last().waitFor({ timeout: 4000 }),
    page => press(page, '더 보기'), async page => assert.equal((await look(page)).presses.filter(p => /붙여넣기/.test(p.name)).length, 0, 'twice on one screen'),
    page => press(page, '여러 개 선택'), page => press(page, '더 보기'), calm(5),
    page => page.getByRole('button', { name: /붙여넣기/ }).filter({ visible: true }).last().click({ timeout: 4000 }), page => page.waitForTimeout(700),
    async page => assert.equal(await page.getByText('휴대폰 사진 백업', { exact: true }).filter({ visible: true }).count(), 2, 'not pasted'))] },
  { ...base, name: 'lists-menu-empty', prepare: db => { db.tasks = db.tasks.filter(task => task.project_id !== projects[0].id); }, steps: run(
    page => page.getByRole('button', { name: new RegExp('^' + WORK) }).filter({ visible: true }).first().click(), page => page.waitForTimeout(450),
    page => press(page, '더 보기'), calm(5), page => page.getByRole('button', { name: /^저장된 필터/ }).last().click(), page => page.waitForTimeout(500),
    page => page.getByRole('button', { name: /^가장 중요한 일/ }).last().waitFor({ timeout: 4000 })) },
  // A split screen: the last row of a sheet can still be scrolled to.
  { ...base, name: 'lists-low', viewport: { width: 360, height: 340 }, steps: run(page => press(page, '필터, 전체 4개'), page => reach(page, page.getByRole('button', { name: /^저장된 필터/ })),
    page => page.keyboard.press('Escape'), page => page.waitForTimeout(500), list(WORK), page => page.waitForTimeout(450),
    page => press(page, '더 보기'), page => reach(page, page.getByRole('button', { name: /^목록 관리/ })), page => page.waitForTimeout(450), page => reach(page, page.getByRole('button', { name: '목록 삭제' }))) },
  { ...base, name: 'lists-checklist', steps: run(list(WORK), page => page.waitForTimeout(450),
    page => press(page, '더 보기'), page => press(page, '목록 관리, ' + WORK), page => press(page, '목록 수정'), page => press(page, '체크리스트 모드'), page => press(page, '취소'),
    page => there(page, '1/6 완료, 체크리스트'), page => page.getByText('체크 모두 해제 (1)').waitFor({ timeout: 4000 })) },
  { ...base, name: 'lists-hold', steps: [{ hold: { label: WORK + ' 5' } }, wait, ...run(page => there(page, '목록 수정'), page => press(page, '목록 삭제'),
    page => page.getByText(`#${WORK} 목록을 삭제할까요?`).first().waitFor({ timeout: 4000 }))] },
  { ...base, name: 'lists-section', steps: [...run(list(WORK), page => page.waitForTimeout(450), page => press(page, '이번 주 섹션 관리'), calm(4),
    page => names(page, ['이름 바꾸기', '위로 옮기기', '아래로 옮기기', '섹션 삭제'])), snap('menu'), ...run(page => press(page, '아래로 옮기기'),
    async page => { const y = async label => (await named(page, label).boundingBox()).y; await press(page, '메뉴 닫기').catch(() => page.keyboard.press('Escape')); await page.waitForTimeout(500);
      assert.ok(await y('이번 주 섹션 접기') > await y('백로그 섹션 접기'), 'the section did not move'); })] },
  { ...base, name: 'lists-tidy', steps: [...run(page => press(page, '미분류 하나씩 정리'), page => page.getByText('미분류 정리').last().waitFor({ timeout: 4000 })), snap('one'), { press: 'Escape' }, wait,
    ...run(list('전체'), page => page.waitForTimeout(450), page => press(page, '날짜 정리'), page => page.getByText('날짜 정리').last().waitFor({ timeout: 4000 }))] },
  { ...base, name: 'lists-keys', steps: [{ press: ']' }, wait, ...run(page => page.getByRole('heading', { name: WORK }).last().waitFor({ timeout: 4000 })),
    { press: '[' }, wait, { press: 'Shift+BracketRight' }, wait, ...run(page => there(page, '필터, 오늘까지 1개'))] },
  { ...base, name: 'lists-link', path: '/inbox?scope=all&filter=undated&at=1', steps: run(page => page.getByLabel(/^필터, 날짜 없음 \d+개$/).waitFor({ timeout: 4000 }), page => there(page, '날짜 정리')) },
  { ...base, name: 'lists-new', path: '/inbox?create=1&at=1', steps: run(page => named(page, '목록 이름').waitFor({ timeout: 4000 }), calm(21, /$^/, /색상|목록 이름/), async page => assert.equal(await page.getByRole('switch').count(), 0)) },
  { ...large, name: 'lists-large', steps: [...run(calm(16, RAIL, ROWS)), snap('inbox'), ...run(list(WORK), page => page.waitForTimeout(450)), snap('one'), ...run(
    page => press(page, '필터, 전체 5개'), calm(6)), snap('filter'), { press: 'Escape' }, wait, ...run(
    page => press(page, '더 보기'), calm(4)), snap('menu'), ...run(page => press(page, '목록 관리, ' + WORK), calm(5)), snap('manage'), ...run(page => press(page, '목록 수정'), roomy)] },

  { ...base, name: 'drawer', path: '/', steps: [...run(page => press(page, '메뉴 열기'),
    async page => { for (const label of ['설정', '검색', '새 목록 추가', '우선순위표', '완료한 일', '태그 4개 펼치기', '저장된 필터 3개 펼치기']) await there(page, label); },
    async page => { for (const label of ['할 일, 7개', '앞으로 7일', '@외출', '태그 관리']) await gone(page, label); },
    calm(13, /preview@/)), snap('rest'), ...run(
    page => press(page, '태그 4개 펼치기'), page => there(page, '@외출')), snap('tags'), ...run(
    page => press(page, '태그 관리'), page => page.getByText('태그 관리').last().waitFor({ timeout: 4000 }), page => page.keyboard.press('Escape'), page => page.waitForTimeout(500),
    page => named(page, '메뉴 닫기').click({ position: { x: 350, y: 400 } }), page => page.waitForTimeout(400), page => press(page, '메뉴 열기'), page => there(page, '태그 4개 접기'),
    page => press(page, '저장된 필터 3개 펼치기'), page => press(page, '이번 주 일정'), page => at(page, '/inbox'), page => page.getByRole('heading', { name: '이번 주 일정' }).last().waitFor({ timeout: 4000 }))] },
  ...[['search', '검색', '/search'], ['settings', '설정', '/settings'], ['account', /^계정/, '/settings/account'], ['completed', '완료한 일', '/completed'], ['list', WORK + ', 5개', '/inbox'], ['inbox', '미분류, 4개', '/inbox']]
    .map(([name, label, path]) => ({ ...base, name: 'drawer-to-' + name, path: '/', steps: run(page => press(page, '메뉴 열기'),
      page => page.getByLabel(label, { exact: true }).filter({ visible: true }).last().click(), page => at(page, path)) })),
  { ...base, name: 'drawer-to-matrix', path: '/', steps: run(page => press(page, '메뉴 열기'), page => press(page, '우선순위표'), page => page.getByText('먼저', { exact: true }).first().waitFor({ timeout: 4000 })) },
  { ...base, name: 'drawer-to-new', path: '/', steps: run(page => press(page, '메뉴 열기'), page => press(page, '새 목록 추가'), page => there(page, '목록 이름')) },
  { ...base, name: 'drawer-no-tags', path: '/inbox', prepare: db => { db.tags.length = 0; db.taskTags.length = 0; }, steps: run(page => press(page, '메뉴 열기'),
    page => press(page, '태그 관리'), page => page.getByText('아직 태그가 없어요.').waitFor({ timeout: 4000 })) },
  { ...large, name: 'drawer-large', path: '/inbox', steps: run(page => press(page, '메뉴 열기'), calm(13, /preview@/)) },
];
