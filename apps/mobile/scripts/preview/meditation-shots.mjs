// Synthetic local Expo module. Neither this file nor the fixtures ship in the app.
function install() {
  window.ExpoDomWebView = { expoModulesProxy: {} };
  const list = new Set();
  const state = { version: 1, sequence: 0, notifications: true, pending: 0, tracks: {}, local: '' };
  window.shortSession = () => window.fixture({ live: { ...state.live, active: 10000, remaining: 590000 } });
  window.silence = () => window.fixture({ live: { ...state.live, active: 420000, remaining: 180000, silent: true, interval: 3 } });
  window.routeChange = () => window.fixture({ live: { ...state.live, reason: 'route' } });
  window.fixture = values => {
    Object.assign(state, values);
    state.sequence++;
    list.forEach(fn => fn());
  };
  window.ExpoDomWebView.expoModulesProxy.DayframeMeditationAudio = {
    addListener(_, fn) { list.add(fn); return { remove() { list.delete(fn); } }; },
    stopPreview() {},
    async call(op, raw) {
      const data = JSON.parse(raw);
      state.owner = data.owner;
      if (op === 'pending') return '[]';
      if (op === 'start') window.fixture({ live: {
        ...data, generation: 1, total: 600000, active: 78000, remaining: 522000, phase: 'playing', bed: .8, bell: .9,
      } });
      if (op === 'pause' || op === 'resume') window.fixture({ live: { ...state.live, phase: op === 'pause' ? 'paused' : 'playing' } });
      if (op === 'stop') window.fixture({ live: undefined });
      return JSON.stringify(state);
    },
  };
}
const click = text => ({ measure: async page => {
  await page.getByText(text, { exact: true }).filter({ visible: true }).first().click({ timeout: 6000 });
} });
const snap = name => ({ snap: name });
const label = name => ({ measure: page => page.getByLabel(name, { exact: true }).filter({ visible: true }).last().click({ timeout: 6000 }) });
const MORE = '새벽 바다 위로 번지는 햇살과 느린 피아노 연주곡 더 보기';
/** Back from a page of the sheet to the one before it, or out of the sheet. */
const close = { press: 'Escape' };
const size = { width: 360, height: 820 };
const fixture = { path: '/focus', viewport: size, initScript: install };
const large = { measure: page => page.evaluate(() => {
  const adjust = () => document.querySelectorAll('div[dir],input').forEach(el => {
    if (el.dataset.doubled || !el.textContent && el.tagName !== 'INPUT') return;
    el.dataset.doubled = '1';
    const style = getComputedStyle(el);
    const line = parseFloat(style.lineHeight);
    el.style.fontSize = parseFloat(style.fontSize) * 2 + 'px';
    el.style.lineHeight = isFinite(line) ? line * 2 + 'px' : '1.3';
  });
  new MutationObserver(adjust).observe(document.body, { subtree: true, childList: true });
  adjust();
}) };
const problems = rescued => ({ measure: page => page.evaluate(rescued => window.fixture({
  interrupted: true, rescued: rescued || undefined, notifications: false, pending: 1, local: 'missing' }), rescued) });
const imported = { measure: page => page.evaluate(() => window.fixture({
  tracks: { demo: '새벽 바다 위로 번지는 햇살과 느린 피아노 연주곡' }, local: 'demo',
})) };
const importing = percent => ({ measure: page => page.evaluate(n => window.fixture({ importing: n }), percent) });
const sheets = [click('명상'), snap('idle'), click('소리'), { expectText: '4분 뒤 작아짐' }, snap('hub'), click('소리 작아지는 때'), snap('fade'), click('끝까지 이어짐'),
  { expectText: '끝까지 이어짐' }, click('종소리'), snap('bells'), click('3분'), { expectText: '3분마다 · 마무리 종' }, click('배경 소리'), snap('sound'),
  click('음원 출처'), { expectText: 'CC BY 4.0' }, snap('credits'), close, { expectText: '파일 가져오기' }, click('파도 소리'), { expectText: '소리 작아지는 때' }, close,
  { expectText: '파도 소리 · 3분마다 종' }, click('할 일·습관'), snap('binding'), close, click('시간 설정'), { measure: page => page.getByPlaceholder('직접 입력 · 1~180분').focus({ timeout: 6000 }) }];
const session = [click('명상'), click('명상 시작'), { expectText: '명상 중' }, snap('playing'), { measure: page => page.evaluate(() => window.silence()) }, snap('silent'), click('소리'), snap('levels'), click('중간 종소리'), snap('interval'), close, close, click('일시정지'),
  snap('paused'), click('취소'), snap('cancel'), close, click('명상 마치기')];
export default [
  { ...fixture, name: 'modes', steps: [snap('pomodoro'), click('타이머'), snap('timer'), click('스톱워치')] },
  { ...fixture, name: 'settings', steps: sheets },
  { ...fixture, name: 'session', steps: session },
  { ...fixture, name: 'private', steps: [click('명상'), imported, snap('local'), click('소리'), click('배경 소리'), snap('library'), importing(45), snap('importing'), importing(undefined), label(MORE), snap('track'), click('이름 바꾸기')] },
  { ...fixture, name: 'delete', steps: [click('명상'), imported, click('소리'), click('배경 소리'), label(MORE), click('삭제')] },
  { ...fixture, name: 'route', steps: [click('명상'), click('명상 시작'), click('일시정지'), {
    measure: page => page.evaluate(() => window.routeChange()),
  }, click('이어하기')] },
  { ...fixture, name: 'short', steps: [click('명상'), click('명상 시작'), { expectText: '명상 중' }, {
    measure: page => page.evaluate(() => window.shortSession()),
  }, click('명상 마치기')] },
  { ...fixture, name: 'notice', steps: [click('명상'), problems(''), snap('lost'), problems('none'), snap('none'), problems('task'), snap('task'), problems('habit')] },
  { ...fixture, name: 'landscape', viewport: { width: 640, height: 320 }, steps: [click('명상')] },
  { ...fixture, name: 'pill', steps: [click('명상'), click('명상 시작'), { expectText: '명상 중' },
    { measure: page => page.mouse.click(22, 794) },
    { measure: page => page.getByText(/08:\d\d · 명상/).first().click({ trial: true, timeout: 6000 }) }] },
  { ...fixture, name: 'habit-offline', viewport: { width: 320, height: 760 }, steps: [click('명상'), click('할 일·습관'), { measure: async page => {
    await page.getByText('습관', { exact: true }).filter({ visible: true }).last().locator('xpath=following::*[@role="radio"][1]').click({ timeout: 6000 });
    await page.waitForTimeout(400);
    await page.context().setOffline(true);
  } }, click('명상 시작'), { measure: page => page.getByText(/ · 인터넷에 연결되지 않아/).filter({ visible: true }).waitFor({ timeout: 6000 }) }] },
  // Doubled text on the narrowest and the usual phone width.
  ...[320, 360].flatMap(width => [sheets, session, [click('명상'), problems(''), snap('lost'), problems('none'), snap('none'), problems('task'), snap('task'), problems('habit')]].map((steps, i) =>
    ({ ...fixture, name: 'large-' + width + '-' + i, viewport: { width, height: 760 }, steps: [large, ...steps] }))),
];
