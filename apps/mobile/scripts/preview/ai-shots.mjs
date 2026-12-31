// Shots of the AI 비서 screens: node scripts/preview/run.mjs --shots scripts/preview/ai-shots.mjs
//
// The web build keeps the key in memory only, so every shot that needs one saves it through the UI first
// (hub → key screen → 저장 → back) and then moves on by tapping, never by reloading. Requests to
// api.anthropic.com are answered by mock-anthropic.mjs; nothing reaches Anthropic.

import assert from 'node:assert/strict';

import { AI_ROUTES } from '../../src/features/ai/routes.ts';
import { ids, MORNING, USER_ID } from './fixtures.mjs';
import { notebook } from './notebooks.mjs';
import { phoneSizes, releases, rpc } from './record-preview.mjs';

export const KEY = 'sk-ant-api03-preview' + 'x'.repeat(60) + 'abcd';
const WRONG_KEY = 'sk-ant-api03-wrong' + 'x'.repeat(60) + 'zzzz';
const NO_FALLBACK_KEY = 'sk-ant-api03-nofallback' + 'x'.repeat(60) + 'abcd';
const connect = '먼저 AI 연결 키를 저장해 주세요';

export const saveKey = (key = KEY) => [
  { click: { label: connect } },
  { fill: { label: 'AI 연결 키', value: key } },
  { click: { label: '저장' } },
  { wait: 300 },
  { click: { label: '뒤로' } },
];

const MEMO = '내일 오전 10시에 치과 전화. 금요일까지 분기 보고서 초안 마무리해야 함 (매출 표 바꾸고 결론 요약). '
  + '주말에 장보기 우유 계란 사과. 오늘 저녁 7시 반에 운동 다시 시작! 엄마한테 안부 전화도 해야지';

const paper = { id: 'paper', name: '종이행성', start: 0, end: 0, blocks: [[['종이별 돌리기', [['', '4', 15, false]]]]] };
const log = { ...paper, id: 'moon', start: Date.now() - 1000, end: Date.now() };
const prefix = 'local/workout-v1/' + USER_ID + '/dayframe-workout-v1';
const page = row => JSON.stringify({ version: 1, revision: 1, base: { version: 1, rows: [row] } });
const workoutRequest = (message, text) => [
  { click: { label: '자료' } }, { click: { label: '운동' } },
  { fill: { label: '자유 대화 메시지', value: message + text } }, { click: { label: '보내기' } },
  { expectText: text }, { click: { label: '선택한 1개 적용' } },
];

// 보내기 twice in one go, and something new in the box while the attachment is read.
let asked = 0;
const twice = page => {
  page.on('request', request => { if (request.url().includes('api.anthropic.com')) asked++; });
  return page.evaluate(() => {
    const send = document.querySelector('[aria-label="보내기"]'), box = document.querySelector('[aria-label="자유 대화 메시지"]');
    send.click();
    send.click();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, '그사이에 쓴 글');
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const sentOnce = async page => {
  const left = await page.locator('[aria-label="자유 대화 메시지"]').inputValue();
  if (asked !== 1 || left !== '그사이에 쓴 글') throw Error(JSON.stringify({ asked, left }));
};

// What reached 에일리: `on` holds the requests or lets them fail until it is changed.
const net = { on: 'fail', sent: [] };
const network = on => ({ measure: async page => {
  net.on = on;
  net.sent = [];
  await page.unroute('**/v1/messages');
  await page.route('**/v1/messages', (route, request) => {
    if (request.method() === 'POST') net.sent.push(request.postData());
    return net.on === 'fail' ? route.abort('internetdisconnected') : net.on === 'hold' ? undefined : route.fallback();
  });
} });
const box = (text, chosen) => ({ measure: async page => {
  const now = [await page.locator('[aria-label="자유 대화 메시지"]').inputValue(),
    await page.getByLabel('이번 요청에만 일기와 일정 돌아보기 포함').getAttribute('aria-checked'),
    await page.getByText('이번 요청에만 버킷리스트 자료를', { exact: false }).count()].join();
  if (now !== [text, chosen === '일기', chosen === '버킷리스트' ? 1 : 0].join()) throw Error(now);
} });
const sent = (yes, no) => ({ measure: () => {
  if (!net.sent.length || net.sent.some(body => !body.includes(yes) || body.includes(no))) throw Error(net.sent.length + ' sent, not only ' + yes);
} });
/** Whether every request that went out had the diary and an attachment with it, or none had either. */
const wentWith = (text, both) => ({ measure: () => {
  if (!net.sent.length || net.sent.some(body => !body.includes(text) || /writingAttached\\*":true/.test(body) !== both || /"attachment\\*":/.test(body) !== both)) {
    throw Error(net.sent.length + ' sent, not all ' + (both ? 'with' : 'without') + ' both: ' + text);
  }
} });
const go = path => ({ measure: page => page.evaluate(to => { history.pushState(null, '', to); dispatchEvent(new PopStateEvent('popstate', { state: null })); }, path) });
const write = value => ({ fill: { label: '자유 대화 메시지', value } });
const tap = label => ({ click: { label } });
const diaryToo = tap('이번 요청에만 일기와 일정 돌아보기 포함');
const FIRST = '내일 오후 3시 치과 예약 추가해줘';
/** A second message waits for its answer in a conversation that is no longer open when another screen comes in front. */
const leftBehind = [
  ...saveKey(), tap('자유 대화'), write(FIRST), tap('보내기'), { wait: 1500 },
  network('hold'), write('기다리는 말'), diaryToo, { wait: 200 }, tap('보내기'), { expectText: '답장을 쓰고 있어요' }, tap('새 대화'), { wait: 300 },
];
const both = [diaryToo, tap('자료'), { wait: 300 }, tap('버킷리스트'), { wait: 300 }];
const failed = [network('fail'), write('처음 부탁'), ...both, tap('보내기'), { wait: 6000 }, wentWith('처음 부탁', true), box('처음 부탁', '')];
const toRoom = name => [tap('대화 관리'), { wait: 400 }, tap(name + ' 열기'), { wait: 500 }];
/** After a message with both choices failed: whichever way it or another one goes out, only 보내기 with the choices on takes them along. */
const privatePaths = [
  ['retry', [], '다시 시도', '처음 부탁'],
  ['restored', [], '보내기', '처음 부탁'],
  ['retry-chosen', both, '다시 시도', '처음 부탁'],
  ['withdrawn', [...both, diaryToo, tap('버킷리스트'), { wait: 300 }, tap('자료 제외'), { wait: 300 }, write('처음 부탁!')], '다시 시도', '처음 부탁'],
  ['edited', [write('둘째 부탁'), ...both], '다시 시도', '처음 부탁'],
  ['room', [write('둘째 부탁'), ...both, ...toRoom('새 대화'), ...toRoom(FIRST)], '다시 시도', '처음 부탁'],
  ['new', [...both, tap('새 대화'), { wait: 500 }, write('둘째 부탁')], '보내기', '둘째 부탁'],
  ['example', [...both, write(''), tap('25분 집중'), { wait: 300 }], '보내기', '25분'],
  ['left', [...both, tap('뒤로'), { wait: 800 }, tap('자유 대화'), { wait: 800 }], '보내기', '처음 부탁'],
];
const inFront = [go('/bucket-list'), { wait: 800 }, { measure: page => page.goBack() }, { wait: 800 }];
const leaveAndOpen = [tap('뒤로'), { wait: 800 }, tap('자유 대화'), { wait: 800 }];
const reopen = [tap('대화 관리'), { wait: 400 }, tap(FIRST + ' 열기'), { wait: 500 }];

const tools = [
  ['메모 정리', '메모 → 할 일', AI_ROUTES.organize], ['AI 하루 계획', '빈 시간에 넣기', AI_ROUTES.plan],
  ['큰 일 쪼개기', '단계 나누기', AI_ROUTES.breakdown], ['주간 돌아보기', '7일 요약', AI_ROUTES.review],
];
const hubLayout = (connected, scale = 1) => ({ measure: async page => {
  const buttons = page.getByRole('button').filter({ visible: true });
  const explanation = '대화와 AI 도구에는 AI 연결 키가 필요해요.';
  assert.equal(await page.getByText(explanation, { exact: true }).filter({ visible: true }).count(), connected ? 0 : 1);
  assert.equal(await page.getByText('AI 연결 키 필요').filter({ visible: true }).count(), 0);
  if (!connected) {
    const labels = await buttons.evaluateAll(els => els.map(el => el.getAttribute('aria-label')));
    assert.deepEqual(labels.sort(), ['뒤로', '에일리 설정', '화면 찾기', connect, ...tools.map(t => t[0])].sort());
    const primary = await page.getByLabel(connect).evaluate(el => getComputedStyle(el).backgroundColor);
    assert.equal(await buttons.evaluateAll((els, fill) => els.filter(el => getComputedStyle(el).backgroundColor === fill).length, primary), 1);
    for (const label of ['화면 찾기', connect]) {
      const box = await page.getByLabel(label, { exact: true }).boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= page.viewportSize().width, label);
    }
  }
  const cards = [];
  for (const [name, tag] of tools) {
    const card = page.getByRole('button', { name, exact: true });
    for (const [text, size] of [[name, 16], [tag, 13]]) {
      const fits = await card.getByText(text, { exact: true }).evaluate((el, px) =>
        Math.abs(parseFloat(getComputedStyle(el).fontSize) - px) < 0.1 && el.scrollWidth <= el.clientWidth + 1
          && el.scrollHeight <= el.clientHeight + 1, size * scale);
      assert.ok(fits, text);
    }
    cards.push(await card.boundingBox());
  }
  const gap = connected ? 8 : 10;
  for (const [a, b] of [[cards[0], cards[1]], [cards[2], cards[3]]]) {
    assert.deepEqual([a.y, a.width, a.height], [b.y, b.width, b.height]);
    assert.ok(a.x >= 0 && b.x + b.width <= page.viewportSize().width && b.x - a.x - a.width === gap);
  }
  assert.equal(cards[2].y - cards[0].y - cards[0].height, gap);
} });
const hubRoutes = connected => ({ measure: async page => {
  const destinations = [[connected ? '자유 대화' : connect, '', AI_ROUTES.ask], ...tools];
  const visit = async (action, path) => {
    await action;
    await page.waitForURL(url => url.pathname === path, { timeout: 5000 });
    await page.goBack();
    await page.waitForURL(url => url.pathname === AI_ROUTES.hub, { timeout: 5000 });
    await page.getByLabel('메모 정리', { exact: true }).waitFor({ timeout: 5000 });
    await page.waitForTimeout(400);
  };
  await visit(page.getByLabel('에일리 설정').click(), AI_ROUTES.key);
  for (const [i, [name, , route]] of destinations.entries()) {
    const path = connected ? route : AI_ROUTES.key;
    await visit(page.getByLabel(name, { exact: true }).click(), path);
    await visit(page.keyboard.press(String(i + 1)), path);
  }
} });

export default [
  ...privatePaths.map(([name, path, send, text]) => ({ name: 'ai-private-' + name, path: '/assistant', steps: [
    ...saveKey(), tap('자유 대화'), ...(name === 'room' ? [write(FIRST), tap('보내기'), { wait: 1500 }, tap('새 대화'), { wait: 300 }, ...toRoom(FIRST)] : []),
    ...failed, ...path, network('pass'), tap(send), { wait: 1500 }, wentWith(text, false),
  ] })),
  { name: 'ai-private-once', path: '/assistant', steps: [
    ...saveKey(), tap('자유 대화'), ...failed, ...both, network('pass'), tap('보내기'), { wait: 1500 }, wentWith('처음 부탁', true), box('', ''),
    network('pass'), write('둘째 부탁'), tap('보내기'), { wait: 1500 }, wentWith('둘째 부탁', false),
  ] },
  { name: 'ai-unanswered-room', path: '/assistant', steps: [...leftBehind, ...inFront, ...reopen, box('기다리는 말', '')] },
  { name: 'ai-unanswered-room-full', path: '/assistant', steps: [
    ...leftBehind, ...inFront, write('다른 말'), ...reopen, box('다른 말', ''), { expectText: '기다리는 말' }, { expectText: '요청을 취소했어요.' },
    network('pass'), tap('다시 시도'), { wait: 1500 }, sent('기다리는 말', '다른 말'), box('다른 말', ''),
  ] },
  { name: 'ai-unanswered-left', path: '/assistant', steps: [
    ...saveKey(), tap('자유 대화'), network('hold'), write('기다리는 말'), diaryToo, { wait: 200 }, tap('보내기'), { expectText: '답장을 쓰고 있어요' },
    ...leaveAndOpen, box('기다리는 말', ''),
    // Again and again, and sent as it is it does not come back after its answer.
    ...leaveAndOpen, box('기다리는 말', ''), network('pass'), tap('보내기'), { wait: 1500 }, box('', ''), ...leaveAndOpen, box('', ''), { rejectText: '요청을 취소했어요.' },
  ] },
  { name: 'ai-unanswered-new', path: '/assistant', steps: [
    ...saveKey(), tap('자유 대화'), network('hold'), write('기다리는 말'), diaryToo, { wait: 200 }, tap('보내기'), { expectText: '답장을 쓰고 있어요' },
    tap('뒤로'), { wait: 800 }, tap('새 대화'), { wait: 800 }, box('', ''), { rejectText: '기다리는 말' },
    tap('대화 관리'), { wait: 400 }, tap('기다리는 말 열기'), { wait: 500 }, box('기다리는 말', ''),
    tap('새 대화'), { wait: 500 }, box('', ''), tap('대화 관리'), { wait: 400 }, { expectText: '기다리는 말' },
  ] },
  { name: 'ai-unanswered-clear', path: '/assistant', steps: [
    ...saveKey(), tap('자유 대화'), network('hold'), write('기다리는 말'), tap('보내기'), { expectText: '답장을 쓰고 있어요' }, ...leaveAndOpen, box('기다리는 말', ''),
    tap('대화 관리'), { wait: 400 }, tap('현재 대화 비우기'), { wait: 400 }, tap('비우기'), { wait: 600 }, box('', ''), ...leaveAndOpen, box('', ''), { rejectText: '기다리는 말' },
  ] },
  { name: 'ai-unanswered-choice', path: '/assistant', steps: [
    // Nothing chosen comes back with it, and it is answered once.
    ...saveKey(), tap('자유 대화'), network('fail'), write('처음 부탁'), diaryToo, { wait: 200 }, tap('보내기'), { wait: 6000 }, box('처음 부탁', ''),
    diaryToo, { wait: 200 }, tap('다시 시도'), { wait: 6000 }, box('처음 부탁', ''), diaryToo, { wait: 200 },
    network('pass'), tap('보내기'), { wait: 1500 }, box('', ''), { rejectText: '인터넷에 연결되어 있지 않아요.' }, ...leaveAndOpen, box('', ''),
  ] },
  { name: 'ai-unanswered-hub', path: '/assistant', steps: [
    ...saveKey(), network('hold'), { fill: { label: '무엇을 도와드릴까요?', value: '빨래 널기 추가해 줘' } }, tap('자유 대화'), { expectText: '답장을 쓰고 있어요' },
    ...leaveAndOpen, box('빨래 널기 추가해 줘', ''), network('pass'), tap('보내기'), { wait: 1500 }, { expectText: '선택한 1개 적용' },
  ] },
  { name: 'ai-unanswered-back', path: '/assistant', steps: [
    ...saveKey(), tap('자유 대화'), write(FIRST), tap('보내기'), { wait: 1500 }, tap('새 대화'), { wait: 300 }, ...toRoom(FIRST),
    network('fail'), write('처음 부탁'), tap('보내기'), { wait: 6000 }, ...toRoom('새 대화'), box('', ''), ...toRoom(FIRST), box('처음 부탁', ''),
    network('pass'), tap('보내기'), { wait: 1500 }, sent('처음 부탁', '둘째 부탁'), box('', ''),
  ] },
  { name: 'ai-unanswered-hub-again', path: '/assistant', steps: [
    ...saveKey(), tap('자유 대화'), network('fail'), write('빨래 널기 추가해 줘'), tap('보내기'), { wait: 6000 }, tap('뒤로'), { wait: 800 },
    { fill: { label: '무엇을 도와드릴까요?', value: '빨래 널기 추가해 줘' } }, tap('자유 대화'), { wait: 7000 },
    network('pass'), tap('다시 시도'), { wait: 1500 }, { expectText: '선택한 1개 적용' }, box('', ''),
  ] },
  { name: 'ai-unanswered-two', path: '/assistant', steps: [
    ...saveKey(), tap('자유 대화'), network('fail'), write('처음 부탁'), tap('보내기'), { wait: 6000 }, tap('뒤로'), { wait: 800 },
    network('hold'), { fill: { label: '무엇을 도와드릴까요?', value: '둘째 부탁' } }, tap('자유 대화'), { expectText: '답장을 쓰고 있어요' }, tap('취소'), { wait: 500 },
    box('처음 부탁', ''), { expectText: '둘째 부탁' }, { expectText: '요청을 취소했어요.' },
    network('pass'), tap('다시 시도'), { wait: 1500 }, sent('둘째 부탁', '처음 부탁'), box('처음 부탁', ''),
  ] },
  { name: 'ai-retry-same', path: '/assistant', steps: [
    ...saveKey(), tap('자유 대화'), network('fail'), write('처음 부탁'), tap('보내기'), { wait: 6000 }, { expectText: '인터넷에 연결되어 있지 않아요.' }, box('처음 부탁', ''),
    write('아직 안 보낸 글'), tap('자료'), tap('버킷리스트'), { wait: 300 }, tap('다시 시도'), { wait: 6000 }, box('아직 안 보낸 글', '버킷리스트'),
    network('pass'), tap('다시 시도'), { wait: 1500 }, sent('처음 부탁', '아직 안 보낸 글'), box('아직 안 보낸 글', '버킷리스트'), { rejectText: '인터넷에 연결되어 있지 않아요.' },
  ] },
  { name: 'ai-send-once', path: '/assistant', steps: [
    ...saveKey(), { click: { label: '자유 대화' } }, { click: { label: '자료' } }, { click: { label: '버킷리스트' } },
    { fill: { label: '자유 대화 메시지', value: '버킷리스트 읽어 줘' } }, { wait: 300 }, { measure: twice }, { wait: 1500 }, { measure: sentOnce },
  ] },
  { name: 'ai-workout-writing', path: '/workout', initScript: rpc + releases, storage: {
    'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID,
    [prefix]: page(paper), [prefix + '-' + new Date(log.start).toISOString().slice(0, 7)]: page(log),
  }, steps: [
    { click: { label: 'AI 비서 에일리 열기' } }, ...saveKey(), { click: { label: '자유 대화' } },
    ...workoutRequest('오늘 종이별 돌리기 메모: ', '별빛이 고르게 번졌다.'),
    ...workoutRequest('종이별 돌리기 팁: ', '별을 천천히 돌리기'),
    { click: { label: '뒤로' } }, { click: { label: '뒤로' } }, { click: { label: '종이행성 시작' } },
    { expectText: '지난번: 별빛이 고르게 번졌다.' }, { expectText: '팁: 별을 천천히 돌리기' },
  ] },
  { name: 'ai-hub-no-key', path: '/assistant', steps: [hubLayout(false), { snap: 'top' }, hubRoutes(false)] },
  ...phoneSizes.map(({ suffix, viewport, scale, text, steps }) => {
    // Coming from Today adds a date and the long guide to the first card.
    const fromToday = viewport.width === 360;
    return { name: 'ai-hub-no-key-' + suffix, path: fromToday ? '/' : '/assistant', viewport, initScript: rpc + releases + text,
      steps: [...steps, ...(fromToday ? [tap('AI 비서 에일리 열기')] : []), hubLayout(false, scale), { snap: 'top' },
        { measure: page => page.getByLabel('주간 돌아보기', { exact: true }).scrollIntoViewIfNeeded() }] };
  }),
  { name: 'ai-from-focus', path: '/focus', steps: [{ click: { label: 'AI 비서 에일리 열기' } }, ...saveKey()] },
  { name: 'ai-find-screen', path: '/assistant', steps: [
    tap('화면 찾기'), { fill: { label: '기능 또는 설정 검색', value: '노트함' } }, { expectText: '일치하는 기능이 없어요.' },
    network('fail'), { fill: { label: '기능 또는 설정 검색', value: '추천 습관' } }, tap('추천 습관 화면 열기'),
    { measure: page => page.waitForURL(/\/routines$/, { timeout: 5000 }) }, { expectText: '물 2리터 마시기' }, tap('뒤로'),
    { click: { label: '화면 찾기' } }, { fill: { label: '기능 또는 설정 검색', value: '알림' } },
    { measure: async page => {
      assert.ok(await page.getByLabel('새 습관 화면 열기', { exact: true }).isVisible());
      assert.deepEqual(net.sent, []);
    } },
  ] },
  ...[
    ['insight', '깨달음'], ['bucket', '버킷리스트'], ['note', '자유노트'],
    ['search', '모든 기록 검색', '/records-search'], ['capture', '깨달음 적기', '/resolution/capture'],
  ].map(([id, title, path]) => ({
    name: 'ai-find-' + id, path: '/assistant', steps: [
      tap('화면 찾기'), { fill: { label: '기능 또는 설정 검색', value: title } },
      { measure: async page => {
        const row = page.getByRole('button', { name: title + ' 화면 열기', exact: true });
        await row.getByText('기록 → ' + (id === 'capture' ? '깨달음' : title), { exact: true }).waitFor({ timeout: 3000 });
        await row.click();
      } },
      path ? { measure: page => page.waitForFunction(to => location.pathname === to, path, { timeout: 4000 }) } : notebook(id),
    ],
  })),
  { name: 'ai-change-tabs', path: '/', steps: [
    { click: { label: 'AI 비서 에일리 열기' } }, ...saveKey(),
    { fill: { label: '무엇을 도와드릴까요?', value: '집중 탭을 두 번째로 옮기고 설정 열어 줘' } },
    { click: { label: '자유 대화' } }, { wait: 600 },
  ] },
  { name: 'ai-tabs-applied', path: '/assistant', steps: [
    ...saveKey(), { fill: { label: '무엇을 도와드릴까요?', value: '집중 탭을 두 번째로 옮기고 설정 열어 줘' } },
    { click: { label: '자유 대화' } }, { wait: 600 }, { click: { label: '선택한 2개 적용' } }, { wait: 500 },
  ] },
  { name: 'ai-focus-preview', path: '/focus', viewport: { width: 320, height: 700 }, steps: [
    { click: { label: 'AI 비서 에일리 열기' } }, ...saveKey(), { click: { text: '집중 시작' } },
    { click: { label: '자유 대화' } }, { wait: 600 },
  ] },
  { name: 'ai-view-settings', path: '/assistant', viewport: { width: 320, height: 900 }, steps: [
    ...saveKey(), { fill: { label: '무엇을 도와드릴까요?', value: '화면 보기 설정을 정리해 줘' } },
    { click: { label: '자유 대화' } }, { wait: 600 }, { expectText: '→ 오전 8:30 ~ 자정' },
  ] },
  { name: 'ai-view-settings-applied', path: '/', steps: [
    { click: { label: 'AI 비서 에일리 열기' } }, ...saveKey(),
    { fill: { label: '무엇을 도와드릴까요?', value: '화면 보기 설정을 정리해 줘' } },
    { click: { label: '자유 대화' } }, { wait: 600 }, { click: { label: '선택한 7개 적용' } }, { wait: 700 },
    { click: { label: '뒤로' } }, { click: { label: '뒤로' } }, { wait: 400 }, { expectText: '이번 주' },
  ] },
  { name: 'ai-key-empty', path: '/ai-key' },
  { name: 'ai-key-saved', path: '/ai-key', steps: [{ fill: { label: 'AI 연결 키', value: KEY } }, { click: { label: '저장' } }, { wait: 300 }] },
  { name: 'ai-key-checked', path: '/ai-key', steps: [
    { fill: { label: 'AI 연결 키', value: KEY } }, { click: { label: '저장' } }, { wait: 300 }, { click: { label: '연결 확인' } }, { wait: 400 },
  ] },
  { name: 'ai-hub', path: '/assistant', steps: [...saveKey(), { expectText: '최근 대화' }, hubLayout(true), { snap: 'top' }, hubRoutes(true)] },
  { name: 'ai-ask-long', path: '/assistant', viewport: { width: 320, height: 800 }, steps: [
    ...saveKey(), { fill: { label: '무엇을 도와드릴까요?', value: '아침 루틴을 지키는 다짐을 제안해 줘' } },
    { click: { label: '자유 대화' } }, { wait: 600 }, { scroll: 600 },
  ] },
  { name: 'ai-ask-preview', path: '/assistant', steps: [
    ...saveKey(), { fill: { label: '무엇을 도와드릴까요?', value: '내일 오후 3시 치과 예약 추가해줘' } },
    { click: { label: '자유 대화' } }, { wait: 600 },
  ] },
  { name: 'ai-ask-delete-habit', path: '/assistant', steps: [
    ...saveKey(), { fill: { label: '무엇을 도와드릴까요?', value: '이불 빨래 습관 삭제해줘' } },
    { click: { label: '자유 대화' } }, { wait: 600 },
  ] },
  { name: 'ai-ask-delete-list-confirm', path: '/assistant', steps: [
    ...saveKey(), { fill: { label: '무엇을 도와드릴까요?', value: '업무 목록 삭제해줘' } },
    { click: { label: '자유 대화' } }, { wait: 600 },
    { click: { label: '선택한 1개 삭제 확인' } }, { wait: 400 },
  ] },
  { name: 'ai-ask-pomodoro-chain', path: '/assistant', steps: [
    ...saveKey(), { fill: { label: '무엇을 도와드릴까요?', value: '아침 발성연습 뽀모도로 25/5 2세트 넣고 다음 루틴으로 독서 연결해줘' } },
    { click: { label: '자유 대화' } }, { wait: 600 },
  ] },
  { name: 'ai-ask-manage-sheet', path: '/assistant', steps: [
    ...saveKey(), { fill: { label: '무엇을 도와드릴까요?', value: '내일 오후 3시 치과 예약 추가해줘' } },
    { click: { label: '자유 대화' } }, { wait: 600 },
    { click: { label: '대화 관리' } }, { wait: 400 },
  ] },
  { name: 'ai-hub-with-chat', path: '/assistant', steps: [
    ...saveKey(), { fill: { label: '무엇을 도와드릴까요?', value: '내일 오후 3시 치과 예약 추가해줘' } },
    { click: { label: '자유 대화' } }, { wait: 600 },
    { click: { label: '뒤로' } }, { wait: 400 },
    { expectText: '최근 대화' }, hubLayout(true),
    { measure: page => page.getByLabel(FIRST + ' 열기', { exact: true }).waitFor({ timeout: 5000 }) },
  ] },
  { name: 'ai-organize-need-key', path: '/assistant/organize' },
  { name: 'ai-organize-input', path: '/assistant', steps: [...saveKey(), { click: { label: '메모 정리' } }, { fill: { label: '메모', value: MEMO } }] },
  { name: 'ai-organize-preview', path: '/assistant', steps: [
    ...saveKey(), { click: { label: '메모 정리' } }, { fill: { label: '메모', value: MEMO } }, { click: { label: '정리' } }, { wait: 400 },
  ] },
  { name: 'ai-organize-edit', path: '/assistant', steps: [
    ...saveKey(), { click: { label: '메모 정리' } }, { fill: { label: '메모', value: MEMO } }, { click: { label: '정리' } }, { wait: 400 },
    { click: { label: '치과 예약 전화하기 수정' } }, { wait: 500 },
  ] },
  { name: 'ai-plan-input', path: '/assistant', steps: [...saveKey(), { click: { label: 'AI 하루 계획' } }] },
  { name: 'ai-plan-preview', now: MORNING, path: '/assistant', steps: [...saveKey(), { click: { label: 'AI 하루 계획' } }, { click: { label: '계획 세우기' } }, { wait: 400 }] },
  { name: 'ai-breakdown-pick', path: '/assistant', steps: [...saveKey(), { click: { label: '큰 일 쪼개기' } }] },
  { name: 'ai-breakdown-preview', path: '/assistant', steps: [
    ...saveKey(), { click: { label: '큰 일 쪼개기' } }, { click: { label: '분기 보고서 초안 제출 쪼개기' } }, { wait: 600 },
  ] },
  { name: 'ai-review-start', path: '/assistant', steps: [...saveKey(), { click: { label: '주간 돌아보기' } }] },
  { name: 'ai-review-result', path: '/assistant', steps: [...saveKey(), { click: { label: '주간 돌아보기' } }, { click: { label: '돌아보기 만들기' } }, { wait: 400 }] },
  { name: 'ai-review-result-bottom', path: '/assistant', steps: [
    ...saveKey(), { click: { label: '주간 돌아보기' } }, { click: { label: '돌아보기 만들기' } }, { wait: 400 }, { scroll: 900 },
  ] },
  // Reopening shows the saved review without a new request (the mock log for this shot lists one request).
  { name: 'ai-review-reopen', path: '/assistant', steps: [
    ...saveKey(), { click: { label: '주간 돌아보기' } }, { click: { label: '돌아보기 만들기' } }, { wait: 400 }, { click: { label: '뒤로' } },
    { click: { label: '주간 돌아보기' } }, { wait: 400 },
  ] },
  { name: 'ai-error-wrong-key', path: '/assistant', steps: [
    ...saveKey(WRONG_KEY), { click: { label: '메모 정리' } }, { fill: { label: '메모', value: MEMO } }, { click: { label: '정리' } }, { wait: 400 },
  ] },
  { name: 'ai-error-wrong-key-detail', path: '/assistant', steps: [
    ...saveKey(WRONG_KEY), { click: { label: '메모 정리' } }, { fill: { label: '메모', value: MEMO } }, { click: { label: '정리' } }, { wait: 400 },
    { click: { label: '자세히' } }, { wait: 200 },
  ] },
  // The API refuses `fallbacks` here: the client retries once without it (two requests in the log) and succeeds.
  { name: 'ai-fallback-refused-retry', path: '/assistant', steps: [
    ...saveKey(NO_FALLBACK_KEY), { click: { label: '큰 일 쪼개기' } }, { click: { label: '분기 보고서 초안 제출 쪼개기' } }, { wait: 600 },
  ] },

  // Entry points elsewhere in the app.
  { name: 'entry-settings', path: '/settings', steps: [{ scroll: 500 }] },
  { name: 'entry-today-options', path: '/', steps: [{ click: { label: '더 보기' } }, { wait: 500 }] },
  { name: 'entry-plan-day-sheet', path: '/', steps: [{ click: { text: '하루 한눈에' } }, { wait: 400 }, { click: { label: '오늘 정리' } }, { wait: 500 }] },
  { name: 'entry-task-menu', path: '/', steps: [{ hold: { text: '메일함 정리하고 답장하기' } }, { wait: 500 }, { scroll: 300 }] },
  { name: 'entry-task-menu-breakdown', path: '/assistant', steps: [
    // A long press on 오늘 selects the row (DESIGN.md law 2); the BatchBar's 자세히 보기 leads to the task, whose ⋯ holds AI로 쪼개기.
    ...saveKey(), { click: { label: '뒤로' } }, { hold: { text: '메일함 정리하고 답장하기' } }, { wait: 500 },
    { click: { label: '더 많은 기능' } }, { wait: 400 }, { click: { label: '자세히 보기' } }, { wait: 800 },
    { click: { label: '더 보기' } }, { wait: 400 }, { click: { label: 'AI로 쪼개기' } }, { wait: 800 },
  ] },
  { name: 'entry-task-detail-more', path: '/task/' + ids.detailTask, steps: [{ click: { label: '더 보기' } }, { wait: 500 }] },
  { name: 'entry-task-detail-breakdown', path: '/task/' + ids.detailTask, steps: [
    { click: { label: '더 보기' } }, { wait: 400 }, { click: { label: 'AI로 쪼개기' } }, { wait: 600 },
  ] },
  { name: 'entry-quick-add', path: '/', steps: [
    { click: { label: '할 일 빠른 추가' } }, { fill: { label: '할 일 입력', value: '내일 치과 전화, 금요일까지 보고서' } }, { wait: 300 },
  ] },
  { name: 'entry-quick-add-organize', path: '/assistant', steps: [
    ...saveKey(), { click: { label: '뒤로' } }, { click: { label: '할 일 빠른 추가' } },
    { fill: { label: '할 일 입력', value: '내일 치과 전화, 금요일까지 보고서 초안 마무리' } }, { click: { label: '더 많은 설정' } },
    { click: { label: '다른 방식으로 추가, 체크리스트 · 템플릿 · AI로 정리' } }, { click: { label: 'AI로 정리' } }, { wait: 500 },
  ] },
];
