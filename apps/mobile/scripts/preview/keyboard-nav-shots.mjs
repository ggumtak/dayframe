// Tab / Shift+Tab between the bottom tabs and Ctrl+N on every tab's add button. Synthetic records only.
import { ids, USER_ID } from './fixtures.mjs';
import { notebook, notebooks } from './notebooks.mjs';
import { fontScale, largeText, releases, rpc } from './record-preview.mjs';
import workout from './workout-shots.mjs';

const owner = { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID };
const createdAt = Date.UTC(2026, 10, 2);
const storage = {
  ...owner,
  ['local/growth-v1/' + USER_ID + '/dayframe-practices-v1']: JSON.stringify({ version: 1, revision: 1, base: { version: 1, deletedIds: [],
    items: [{ kind: 'practice', id: '00000000-0000-4000-8010-000000000001', name: '종이접기', createdAt, updatedAt: createdAt }] } }),
  ['local/workout-v1/' + USER_ID + '/dayframe-workout-v1']: JSON.stringify({ version: 1, revision: 1, base: { version: 1,
    rows: [{ id: 'one', name: '새벽별 A', start: 0, end: 0, blocks: [[['별 접기', [['10', '10', 60, false]]]]] }] } }),
  'dayframe-insights-v1': JSON.stringify([{ id: 'i', kind: 'insight', text: '걸으면 생각이 정리된다.', createdAt: '2026-11-02T00:00:00.000Z' }]),
};
const bar = (order, hidden) => ({ 'dayframe-tab-bar-v1': JSON.stringify({ order, hidden, growthHidden: hidden.includes('growth') }) });
const base = { viewport: { width: 360, height: 760 }, deviceScaleFactor: 1, initScript: rpc + releases, storage };

const press = key => ({ press: key });
const tap = label => ({ click: { label } });
const fill = (label, value) => ({ fill: { label, value } });
const text = expectText => ({ expectText });
const at = path => ({ measure: page => page.waitForFunction(p => location.pathname === p, path, { timeout: 4000 }) });
/** Nothing opened and nothing moved. */
const still = path => ({ measure: async page => {
  await page.waitForTimeout(500);
  if (new URL(page.url()).pathname !== path) throw Error('Moved to ' + page.url());
  if (await quickAdd(page).count()) throw Error('Quick add opened');
} });
const quickAdd = page => page.getByLabel('할 일 입력', { exact: true });
const adds = key => [press(key), { measure: async page => {
  await quickAdd(page).waitFor({ timeout: 4000 });
  if (await quickAdd(page).count() !== 1) throw Error('More than one quick add');
} }, press('Escape'), { measure: page => quickAdd(page).waitFor({ state: 'detached', timeout: 4000 }) }];
const holds = (label, value) => ({ measure: async page => {
  const now = await page.getByLabel(label, { exact: true }).filter({ visible: true }).first().inputValue({ timeout: 3000 });
  if (now !== value) throw Error(label + ': ' + now);
} });
const walk = (key, ...paths) => paths.flatMap(path => [press(key), at(path)]);
const cursorIn = label => ({ measure: async page => {
  await page.waitForFunction(l => document.activeElement?.getAttribute('aria-label') === l, label, { timeout: 3000 });
} });
const typed = value => ({ measure: page => page.keyboard.type(value) });
const selected = name => ({ measure: page => page.locator('[role=tab][aria-selected=true]', { hasText: name }).filter({ visible: true }).first().waitFor({ timeout: 3000 }) });
const galleryCursor = (category, name) => ({ measure: async page => {
  const chip = page.getByLabel(category, { exact: true });
  const box = await chip.boundingBox();
  if (!box || box.x < 0 || box.x + box.width > page.viewportSize().width) throw Error('Category off screen: ' + category);
  const tint = await chip.evaluate(el => getComputedStyle(el).backgroundColor);
  const focused = await page.locator('[aria-label^="' + name + ', "]').evaluate((el, tint) => {
    const row = el.parentElement, r = row.getBoundingClientRect();
    const list = row.parentElement.parentElement.parentElement.getBoundingClientRect();
    return getComputedStyle(row).backgroundColor === tint && row.lastElementChild.clientWidth === 3
      && r.top >= list.top - 1 && r.bottom <= list.bottom + 1;
  }, tint);
  if (!focused) throw Error('Keyboard cursor missing or off screen: ' + name);
} });
// The modes of 집중 do not carry aria-selected on the web, so its saved choice is read.
const mode = value => ({ measure: page => page.waitForFunction(v => JSON.parse(localStorage.getItem('dayframe-focus-prefs') ?? '{}').mode === v, value, { timeout: 3000 }) });
const singleOff = { ...storage, 'dayframe-personal-prefs-v1': JSON.stringify({ singleKeyShortcuts: false }) };
const editor = workout.find(shot => shot.name === 'workout-360-history');
const openMenu = [tap('저녁별 A 수정'), tap('별 접기 펼치기'), tap('별 접기 메뉴'), { measure: page => page.getByLabel('운동 메뉴', { exact: true }).waitFor({ timeout: 3000 }) }];
const every = ['/inbox', '/upcoming', '/habits', '/focus', '/growth', '/workout', '/diary'];
const cycle = (forward, reverse) => {
  const ids = Object.keys(notebooks).slice(1);
  return [
    ...[...ids, 'thought'].flatMap(id => [press(forward), notebook(id)]),
    ...[...ids.reverse(), 'thought'].flatMap(id => [press(reverse), notebook(id)]),
  ];
};

export default [
  { ...base, name: 'keys-tab-order', path: '/', storage: { ...storage, ...bar(['diary', 'habits', 'inbox', 'focus', 'upcoming', 'growth', 'workout'], ['inbox', 'growth']) },
    steps: [...walk('Tab', '/diary', '/habits', '/focus', '/upcoming', '/workout', '/', '/diary'), { snap: 'diary' },
      ...walk('Shift+Tab', '/', '/workout', '/upcoming')] },
  { ...base, name: 'keys-tab-more', path: '/', viewport: { width: 320, height: 700 }, steps: [...walk('Tab', ...every, '/')] },
  { ...base, name: 'keys-tab-single-off', path: '/', storage: { ...storage, 'dayframe-personal-prefs-v1': JSON.stringify({ singleKeyShortcuts: false }) },
    steps: [...walk('Tab', '/inbox', '/upcoming'), press('n'), still('/upcoming'), ...adds('Control+n')] },
  { ...base, name: 'keys-tab-guards', path: '/', steps: [
    press('q'), fill('할 일 입력', '우유'), press('Tab'), holds('할 일 입력', '우유'), at('/'), press('Escape'), press('Escape'),
    { wait: 500 }, press('Shift+Slash'), { wait: 400 }, press('Tab'), { wait: 400 }, at('/'), { snap: 'help' }, press('Escape'), { wait: 400 },
    tap('더 보기'), press('Tab'), press('Control+n'), { wait: 400 }, still('/'),
  ] },
  { ...editor, name: 'keys-tab-workout-menu', steps: [...openMenu, press('Tab'), press('Control+n'), still('/workout'), { snap: 'open' },
    press('Escape'), { measure: page => page.getByLabel('운동 메뉴', { exact: true }).waitFor({ state: 'detached', timeout: 3000 }) }, at('/workout'), ...walk('Tab', '/diary')] },
  // Left open and hidden behind another tab, the menu must not keep the keys to itself.
  { ...editor, name: 'keys-tab-workout-menu-left', steps: [...openMenu, { measure: page => page.getByRole('tab', { name: '집중' }).last().click({ timeout: 3000 }) },
    at('/focus'), { wait: 500 }, ...adds('Control+n'), ...walk('Tab', '/growth')] },
  { ...base, name: 'keys-views-single-off', path: '/', storage: singleOff, steps: [
    press(']'), { wait: 400 }, text('차례로 시작'), press('Control+BracketRight'), { wait: 400 }, { rejectText: '차례로 시작' }, press('Control+BracketLeft'), text('차례로 시작'),
    ...walk('Tab', '/inbox', '/upcoming'), press('Control+BracketRight'), selected('월'), press('Control+BracketLeft'), selected('주'),
    ...walk('Tab', '/habits'), press('Control+BracketRight'), selected('피부'), press('Control+BracketLeft'), selected('습관'),
    ...walk('Tab', '/focus'), press('Control+BracketRight'), mode('timer'), press('Control+BracketLeft'), mode('pomodoro'),
    ...walk('Tab', '/growth', '/workout', '/diary'), press(']'), notebook('thought'), ...cycle('Control+BracketRight', 'Control+BracketLeft')] },
  { ...base, name: 'keys-notebooks', path: '/diary', steps: [notebook('thought'), ...cycle(']', '['),
    { measure: async page => {
      await page.keyboard.down('BracketRight');
      await page.keyboard.down('BracketRight');
      await page.keyboard.up('BracketRight');
    } }, notebook('rewrite'), tap('더 보기'), press(']'), text('우정잉 일기 검색'), press('Escape'), notebook('rewrite'),
    fill('솔직한 마음', '기록'), press('Control+BracketRight'), press(']'), holds('솔직한 마음', '기록]'), notebook('rewrite')] },
  ...[[360, false], [320, true]].flatMap(([width, large]) => [['', 'today'], ['upcoming', 'upcoming'], ['diary', 'diary']].map(([path, name]) => (
    { ...base, name: 'keys-help-' + name + '-' + width, path: '/' + path, viewport: { width, height: 760 }, initScript: base.initScript + (large ? '\n' + largeText : ''),
      steps: [{ wait: 400 }, press('Shift+Slash'), text('보기 전환')] }))),
  { ...base, name: 'keys-tab-held', path: '/', steps: [{ measure: async page => {
    await page.keyboard.down('Tab');
    for (let i = 0; i < 6; i++) { await page.keyboard.down('Tab'); await page.waitForTimeout(60); }
    await page.keyboard.up('Tab');
  } }, { wait: 500 }, at('/inbox')] },
  { ...base, name: 'keys-tab-detail', path: '/habit/new', steps: [press('Tab'), { wait: 500 }, at('/habit/new')] },
  { ...base, name: 'keys-tab-focus-run', path: '/focus', steps: [{ click: { text: '집중 시작' } }, text('일시정지'),
    ...walk('Tab', '/growth'), ...walk('Shift+Tab', '/focus'), text('일시정지'), ...adds('Control+n'), text('일시정지')] },
  { ...base, name: 'keys-upcoming-view', path: '/upcoming', steps: [press('Shift+BracketRight'),
    { measure: page => page.locator('[role=tab][aria-selected=true]', { hasText: '월' }).first().waitFor({ timeout: 3000 }) },
    press('Shift+BracketLeft'), { measure: page => page.locator('[role=tab][aria-selected=true]', { hasText: '주' }).first().waitFor({ timeout: 3000 }) }] },
  // Every tab is mounted first, so a hidden one would show itself by answering.
  { ...base, name: 'keys-add-tabs', path: '/', steps: [
    ...walk('Tab', ...every, '/'), ...adds('Control+n'), ...adds('n'),
    ...walk('Tab', '/inbox'), ...adds('Control+n'),
    ...walk('Tab', '/upcoming'), ...adds('Control+n'),
    ...walk('Tab', '/habits'), press('Control+n'), at('/habit/new'), { snap: 'habit' }, { measure: page => page.goBack() }, at('/habits'),
    { wait: 500 }, press('Control+n'), at('/habit/new'), { measure: page => page.goBack() }, at('/habits'),
    ...walk('Tab', '/focus'), ...adds('Control+n'),
    ...walk('Tab', '/growth'), press('Control+n'), text('새 연습'), fill('연습 이름', '매듭'), { snap: 'growth' }, press('Escape'), { wait: 500 },
    ...walk('Tab', '/workout'), press('Control+n'), { measure: page => page.getByText('운동 추가', { exact: true }).first().waitFor({ timeout: 4000 }) }, { snap: 'workout' },
    press('Control+n'), still('/workout'), tap('취소'), { wait: 500 },
    ...walk('Tab', '/diary'), press('Control+n'), still('/diary'),
  ] },
  { ...base, name: 'keys-add-today-views', path: '/', steps: [press(']'), text('할 일 추가'), ...adds('Control+n'),
    press(']'), { wait: 500 }, ...adds('Control+n')] },
  { ...base, name: 'keys-add-insight', path: '/diary?section=insight', steps: [press('Control+n'), cursorIn('깨달음 입력'), still('/diary'),
    typed('천천히 해도 된다'), holds('깨달음 입력', '천천히 해도 된다'), press('Control+n'), text('깨달음을 남겼어요.'), holds('깨달음 입력', ''), text('천천히 해도 된다')] },
  { ...base, name: 'keys-add-bucket', path: '/diary?section=bucket', steps: [press('Control+n'), cursorIn('버킷리스트 입력'), still('/diary'),
    typed('밤하늘 보기'), holds('버킷리스트 입력', '밤하늘 보기'), press('Control+n'), text('밤하늘 보기'), holds('버킷리스트 입력', '')] },
  { ...base, name: 'keys-add-note', path: '/diary?section=note', steps: [text('아직 쓴 글이 없어요.'), press('Control+n'), at('/note'),
    fill('글 본문', '두 번째 글을 쓰기 전에'), tap('뒤로'), text('두 번째 글을 쓰기 전에'), notebook('note'),
    press('Control+n'), at('/note'), holds('글 본문', '')] },
  { ...base, name: 'keys-add-mistake', path: '/diary?section=mistake', steps: [{ measure: async page => {
    const chip = page.getByText('실수 추가', { exact: true });
    if (await chip.count()) await page.keyboard.press('Control+n');
  } }, press('Control+n'), cursorIn('실수 입력'), still('/diary'), typed('우산을 두고 왔다'), holds('실수 입력', '우산을 두고 왔다'), press('Control+n'), text('1. 우산을 두고 왔다'), holds('실수 입력', '')] },
  { ...base, name: 'keys-add-rewrite', path: '/diary?section=rewrite', steps: [fill('솔직한 마음', '버스를 놓쳤다.'), press('Control+n'), still('/diary'),
    holds('솔직한 마음', '버스를 놓쳤다.'), tap('내용 가리기'), text('다르게 보면'), fill('다시 쓴 글', '노을을 봤다.'), tap('한 줄 남기기'), text('노을을 봤다.'),
    text('하나 더 쓰기'), press('Control+n'), { measure: page => page.getByLabel('솔직한 마음', { exact: true }).waitFor({ timeout: 3000 }) }, { snap: 'another' }] },
  { ...base, name: 'keys-add-skin', path: '/habits?section=skin', steps: [text('아직 피부 루틴이 없어요'), press('Control+n'),
    { rejectText: '아직 피부 루틴이 없어요' }, at('/habits')] },
  // Leaving for 새 습관 would cover the half-typed item, so nothing happens; over 할 일 the item waits under quick add.
  { ...base, name: 'keys-add-typing', path: '/habit/' + ids.detailHabit, steps: [{ click: { text: '+ 항목 추가' } }, fill('항목 이름', '컵 씻기'),
    press('Control+n'), still('/habit/' + ids.detailHabit), holds('항목 이름', '컵 씻기'), { snap: 'draft' }] },
  { ...base, name: 'keys-detail', path: '/habit/' + ids.weeklyHabit, steps: [{ wait: 500 }, press('Control+n'), press('Tab'), still('/habit/' + ids.weeklyHabit)] },
  { ...base, name: 'keys-add-routines', path: '/routines', steps: [
    press('['), press('j'), galleryCursor('관계', '가족에게 연락하기'), press(']'), press('ArrowDown'), galleryCursor('추천', '기상 후 물 한 잔'),
    press('Control+n'), at('/habit/new'), holds('습관 이름', '')] },
  { ...base, name: 'keys-routines-wrap', path: '/routines', initScript: base.initScript + largeText, steps: [
    fontScale(2), press('ArrowRight'), press('ArrowRight'), press('ArrowUp'), galleryCursor('건강', '양치 후 치실'),
    press('k'), press('k'), galleryCursor('건강', '눈 쉬게 하기 (20분마다 먼 곳 보기)'), { snap: 'wrapped' },
    press('Enter'), at('/habit/new'), holds('습관 이름', '눈 쉬게 하기 (20분마다 먼 곳 보기)'), tap('닫기'), at('/routines'),
    press('ArrowLeft'), press('j'), galleryCursor('아침', '기상 후 물 한 잔')] },
  { ...base, name: 'keys-add-reading', path: '/reading', steps: [{ wait: 500 }, press('Control+n'), { measure: async page => {
    if (await quickAdd(page).count()) throw Error('Quick add opened');
  } }, { snap: 'book' }] },
];
