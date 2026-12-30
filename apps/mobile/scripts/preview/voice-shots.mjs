// 말로 쓰기: the microphone button and its line in every box that has them, with a stand-in for the phone's recogniser.
//   node scripts/preview/run.mjs --shots scripts/preview/voice-shots.mjs --out <dir> [--dark]
import assert from 'node:assert/strict';

import { Temporal } from '@js-temporal/polyfill';

import { saveKey } from './ai-shots.mjs';
import { TIME_ZONE, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

// On the web the box's own element stands for its Android tag.
const phone = `(() => {
  const heard = new Set();
  let id = 0, partial = '';
  const say = (type, text = '') => {
    partial = type === 'partial' ? text : '';
    heard.forEach(fn => fn({ id, type, text }));
  };
  // slow: the text events stay on their way until just after the dictation was called off.
  const voice = window.voice = { say, device: 'ready', phone: true, composing: false, calls: [], slow: false, late: [], arrive() { voice.late.splice(0).forEach(run => run()); } };
  window.ExpoDomWebView = { expoModulesProxy: { DayframeVoiceInput: {
    addListener(_, fn) { heard.add(fn); return { remove() { heard.delete(fn); } }; },
    async check() { return { device: voice.device, phone: voice.phone }; },
    async start(next, onDevice) { id = next; voice.off = false; voice.calls.push(onDevice ? 'device' : 'phone'); return true; },
    async stop() { voice.calls.push('stop'); },
    async finish() { voice.off = true; setTimeout(voice.arrive, 50); if (partial) say('final', partial); say('end', 'stopped'); },
    async download() { voice.calls.push('download'); return true; },
    async readField(box, settle) {
      if (settle) voice.composing = false;
      if (!box.isConnected) throw Error('gone');
      return { text: box.value, start: box.selectionStart, end: box.selectionEnd, focused: document.activeElement === box, composing: voice.composing };
    },
    async replaceInField(box, { expected, start, end, insert, from, to, force }) {
      if (box.value !== expected || (voice.composing && !force)) return false;
      if (from !== null && (box.selectionStart !== from || box.selectionEnd !== to)) return false;
      voice.composing = false;
      const type = box.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement;
      Object.getOwnPropertyDescriptor(type.prototype, 'value').set.call(box, expected.slice(0, start) + insert + expected.slice(end));
      box.setSelectionRange(start + insert.length, start + insert.length);
      // The box holds the text before the page is told of it.
      const tell = (text => () => {
        Object.getOwnPropertyDescriptor(type.prototype, 'value').set.call(box, text);
        box.dispatchEvent(new Event('input', { bubbles: true }));
      })(box.value);
      if (voice.slow) voice.late.push(tell);
      else tell();
      return true;
    },
  } } };
})();`;
const text13 = largeText.replaceAll('2 * px', '1.3 * px').replaceAll('2 * h', '1.3 * h').replaceAll('2 * size', '1.3 * size').replaceAll('2 * height', '1.3 * height');
const tap = label => ({ click: { label } });
const words = text => ({ click: { text } });
const fill = (label, value) => ({ fill: { label, value } });
const say = (type, text) => ({ measure: page => page.evaluate(([type, text]) => window.voice.say(type, text), [type, text]) });
const set = values => ({ measure: page => page.evaluate(next => Object.assign(window.voice, next), values) });
const snap = name => ({ snap: name });
/** What the copy button of the toast puts on the clipboard. */
const spy = { measure: page => page.evaluate(() => { navigator.clipboard.writeText = async text => { window.copied = text; }; }) };
const copied = (label, value) => [tap(label), { wait: 300 }, { measure: async page => assert.equal(await page.evaluate(() => window.copied), value) }];
/** The microphone is off, and what the phone still says goes nowhere. */
const over = [{ measure: async page => assert.equal(await page.evaluate(() => window.voice.off), true) }, say('final', '늦게 온 말'), { wait: 200 }];
const arrived = { measure: async page => assert.deepEqual(await page.evaluate(() => [window.voice.slow, window.voice.late.length]), [true, 0]) };
const LEFT = '음성 입력이 멈췄어요. 아직 안 들어간 말은 복사할 수 있어요.', UNSENT = '말한 내용이 아직 전송되지 않았어요. 복사할 수 있어요.';
const WAIT = '아직 듣는 중이에요. 말이 다 들어온 뒤 다시 눌러 주세요.';
const holds = (label, value) => ({ measure: async page => {
  const box = page.locator(`[aria-label="${label}"]`).filter({ visible: true }).first();
  assert.equal(await box.inputValue(), value);
} });
/** A button of at least 48 dp, whole on the screen. */
const button = label => ({ measure: async page => {
  const box = await page.locator(`[aria-label="${label}"]`).filter({ visible: true }).first().boundingBox();
  assert.ok(box.width >= 48 && box.height >= 48, JSON.stringify(box));
  assert.ok(box.x >= 0 && box.x + box.width <= page.viewportSize().width, JSON.stringify(box));
} });

const start = tap('말로 쓰기'), stop = tap('듣기 멈추기');
/** The whole way through one box: speaking, two parts, stopping, and taking it back. */
const speak = (label, before, digits = said => said) => [
  ...(before ? [fill(label, before)] : []), button('말로 쓰기'), snap('idle'), start, { expectText: '준비하고 있어요' }, say('ready'),
  { expectText: '듣고 있어요' }, say('partial', '내일 오후 세 시에 치과'), { wait: 200 }, button('듣기 멈추기'), snap('listening'), holds(label, before),
  say('final', '내일 오후 세 시에 치과 가고'), { wait: 100 }, say('partial', '끝나면 장도 봐야지'), stop, { expectText: '글로 옮기고 있어요' },
  say('final', '끝나면 장도 봐야지'), say('end', 'stopped'), { expectText: '말한 내용을 넣었어요.' }, snap('placed'),
  holds(label, (before ? before + ' ' : '') + digits('내일 오후 세 시에 치과 가고') + ' 끝나면 장도 봐야지'), words('되돌리기'), { wait: 200 }, holds(label, before),
];
const today = Temporal.Now.plainDateISO(TIME_ZONE).toString(), at = today + 'T00:00:00.000Z';
const own = 'account-sync/local/' + USER_ID + '/', WRITING = 'dayframe-writing-drafts-v1', LINES = own + 'dayframe-resolution-lines-v1';
const chosen = {
  'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID, [own + 'dayframe-active-resolution-v1']: JSON.stringify({ id: 'r1', at }),
  'dayframe-insights-v1': JSON.stringify([{ id: 'r1', kind: 'resolve', text: '천천히 가도 괜찮다. 멈추지만 않으면 된다.', createdAt: at }]),
};
const WHEN = '필요했던 순간', DID = '내가 한 일', NEXT = '다음에 할 일', WORDS = '마음에 남은 말', MOMENT = '그때 나는', MEANING = '내 말로 풀면';
const evening = { path: '/resolution/evening', storage: chosen }, capture = { path: '/resolution/capture', storage: chosen };
const stored = (key, check) => ({ measure: async page => check(await page.evaluate(k => JSON.parse(localStorage.getItem(k) ?? 'null'), key)) });
const go = path => ({ measure: page => page.evaluate(to => { history.pushState(null, '', to); dispatchEvent(new PopStateEvent('popstate', { state: null })); }, path) });
const ailey = [{ click: { label: 'AI 비서 에일리 열기' } }, ...saveKey()];
const boxes = {
  hub: { path: '/', steps: [...ailey, ...speak('무엇을 도와드릴까요?', '메모 하나')] },
  ask: { path: '/', steps: [...ailey, tap('자유 대화'), ...speak('자유 대화 메시지', '부탁 하나')] },
  organize: { path: '/', steps: [...ailey, tap('메모 정리'), ...speak('메모', '적던 메모')] },
  diary: { path: '/diary?section=thought', steps: speak('관찰일기 본문', '점심을 먹었다.') },
  mistake: { path: '/diary?section=mistake', steps: speak('실수 입력', '') },
  rewrite: { path: '/diary?section=rewrite', steps: speak('솔직한 마음', '속상했다.') },
  quick: { path: '/', steps: [tap('할 일 빠른 추가'), ...speak('할 일 입력', '우유', said => said.replace('세 시', '3시'))] },
  evening: { ...evening, steps: speak(WHEN, '') },
  capture: { ...capture, steps: speak(WORDS, '적던 말') },
};
const base = { initScript: phone + rpc + releases, viewport: { width: 360, height: 780 } };
// Quick add is the box to get to in one tap.
const quick = tap('할 일 빠른 추가');
const box = { ...base, path: '/' };
const note = (name, why, text, heard) => ({ ...box, name, steps: [quick, start, say('ready'), ...(heard ? [say('final', heard)] : []), say('end', why), { expectText: text }] });

const draft = (id, text) => ({ id, date: today, original: '', rewrite: '', draft: text, createdAt: at, updatedAt: at });
const drafts = {
  'account-sync/mirror-owner': USER_ID, 'dayframe-diary-rewrites-v1': JSON.stringify({ [today]: { ...draft('a', '하나'), more: [draft('b', '둘')] } }),
};

const RAW = '음 지금 세 시고 어 카페에 앉아 있어', TIDY = '지금 세 시고 카페에 앉아 있어.', DIARY = '관찰일기 본문';
const ask = 'AI에 보내서 다듬기';
const said = text => [start, say('ready'), { expectText: ask }, { wait: 200 }, snap('switch'), say('final', text), stop, say('end', 'stopped')];
/** The diary with a saved key: the spoken part is tidied. */
const toDiary = [...ailey, { click: { label: '뒤로' } }, { wait: 400 }];
const both = [...toDiary, fill(DIARY, '점심.'), ...said(RAW), { expectText: '다듬은 내용을 넣었어요.' }, holds(DIARY, '점심. ' + TIDY), snap('tidy'),
  words('말한 그대로'), { expectText: '말한 그대로 넣었어요.' }, holds(DIARY, '점심. ' + RAW), snap('raw'),
  words('다듬은 내용'), { expectText: '다듬은 내용을 넣었어요.' }, holds(DIARY, '점심. ' + TIDY), words('넣기 취소'), { wait: 200 }, holds(DIARY, '점심.')];

export default [
  ...Object.entries(boxes).map(([name, shot]) => ({ ...base, ...shot, name: 'voice-' + name })),
  ...Object.entries(boxes).map(([name, shot]) => ({ ...base, ...shot, name: `voice-${name}-320-large`, viewport: { width: 320, height: 720 }, initScript: base.initScript + text13 })),
  // The usual recogniser: told once, before the first recording.
  { ...box, name: 'voice-notice', steps: [quick, set({ device: 'downloadable' }), start, { expectText: '말로 쓰기 전에 알려 드려요' }, { wait: 300 }, snap('sheet'),
    words('하지 않기'), { wait: 400 }, { measure: async page => assert.deepEqual(await page.evaluate(() => window.voice.calls), []) },
    start, { wait: 300 }, words('확인하고 말하기'), { wait: 300 }, say('ready'), { expectText: '듣고 있어요' }, stop, say('end', 'stopped'), { expectText: '말소리가 들리지 않았어요.' },
    start, { wait: 200 }, { measure: async page => assert.deepEqual(await page.evaluate(() => window.voice.calls), ['phone', 'stop', 'phone']) }] },
  { ...box, name: 'voice-notice-320-large', viewport: { width: 320, height: 720 }, initScript: base.initScript + text13,
    steps: [quick, set({ device: 'downloadable' }), start, { wait: 500 }] },
  { ...box, name: 'voice-download', steps: [quick, set({ device: 'downloadable' }), start, { wait: 300 }, words('휴대폰 안에서만 쓰게 한국어 내려받기'), { wait: 400 },
    { expectText: '휴대폰에 한국어 내려받기를 요청했어요. 끝나면 마이크를 다시 눌러 보세요.' }] },
  { ...box, name: 'voice-none', steps: [quick, set({ device: 'none', phone: false }), start, { expectText: '이 휴대폰에는 말을 글로 바꾸는 기능이 없어요.' }] },
  { ...box, name: 'voice-later', steps: [quick, set({ device: 'downloadable', phone: false }), start, { expectText: '이 휴대폰에 한국어가 아직 없어요. 내려받으면 쓸 수 있어요.' }] },
  note('voice-network', 'network', '인터넷이 잘 안 돼서 못 적었어요. 연결이 나아지면 다시 해 보세요.', '내일'),
  note('voice-quiet', 'quiet', '잠시 조용해서 멈췄어요. 말한 내용은 넣었어요.', '내일'),
  note('voice-busy', 'busy', '마이크가 사용 중이에요. 잠시 뒤 다시 해 보세요.'),
  { ...base, path: '/diary?section=thought', name: 'voice-tidy', steps: both },
  { ...base, path: '/diary?section=thought', name: 'voice-tidy-320-large', viewport: { width: 320, height: 720 }, initScript: base.initScript + text13, steps: both },
  { ...base, path: '/diary?section=thought', name: 'voice-tidy-failed', steps: [...toDiary, fill(DIARY, ''), ...said('음 딴소리 말고 그러니까 오늘은 그냥 피곤했어'), { expectText: 'AI가 다듬지 못해서 말한 그대로 두었어요.' },
    holds(DIARY, '음 딴소리 말고 그러니까 오늘은 그냥 피곤했어')] },
  { ...base, path: '/diary?section=thought', name: 'voice-tidy-off', steps: [...toDiary, fill(DIARY, ''), start, say('ready'), tap(ask), { wait: 200 }, snap('off'), say('final', RAW), stop, say('end', 'stopped'),
    { expectText: '말한 내용을 넣었어요.' }, { wait: 1200 }, holds(DIARY, RAW)] },
  // Left in the middle of a word: the draft stays, and what is not in it can be copied.
  { ...base, name: 'voice-left', path: '/', steps: [spy, quick, start, say('ready'), say('final', '우유 사기'), { wait: 100 }, say('partial', '그리고 빵'),
    { press: 'Escape' }, { expectText: LEFT }, snap('toast'), ...copied('복사', '그리고 빵'), ...over, quick, holds('할 일 입력', '우유 사기')] },
  { ...base, name: 'voice-unsent', path: '/', steps: [spy, ...ailey, tap('메모 정리'), start, say('ready'), say('final', '우유 사기'), { wait: 100 }, say('partial', '그리고 빵'),
    tap('뒤로'), { expectText: UNSENT }, ...copied('복사', '우유 사기 그리고 빵')] },
  // Cleared: over at once, and nothing is offered.
  { ...box, name: 'voice-cleared', steps: [quick, start, say('ready'), say('final', '우유 사기'), { wait: 100 }, say('partial', '그리고 빵'), tap('입력 내용 지우기'), { wait: 200 },
    ...over, holds('할 일 입력', ''), { rejectText: LEFT }] },
  { ...box, name: 'voice-cleared-late', steps: [quick, start, say('ready'), say('final', '우유'), { wait: 100 }, set({ slow: true }), say('final', '사기'), { wait: 100 }, tap('입력 내용 지우기'), { wait: 200 },
    arrived, ...over, holds('할 일 입력', ''), { rejectText: LEFT }] },
  // Another page in front, and another week in the same box, whose last words are still on their way.
  { ...base, ...capture, name: 'voice-covered-page', steps: [spy, start, say('ready'), say('final', '하나'), { wait: 100 }, say('partial', '둘'), go('/bucket-list'), { expectText: LEFT },
    ...copied('복사', '둘'), ...over, stored(WRITING, all => assert.equal(all['note:capture'].text, '하나'))] },
  { ...base, path: '/diary?section=mistake', name: 'voice-other-week', steps: [spy, start, say('ready'), say('final', '하나'), { wait: 100 }, set({ slow: true }), say('final', '둘'), { wait: 100 },
    say('partial', '셋'), tap('이전 주 복습'), { expectText: LEFT }, ...copied('복사', '둘 셋'), arrived, ...over,
    { measure: async page => assert.equal(await page.locator('[aria-label="실수 입력"]').inputValue(), '하나') }] },
  // A sheet in front, or the page scrolled away from the button.
  { ...base, path: '/diary?section=rewrite', name: 'voice-covered', steps: [start, say('ready'), say('final', '속상했다.'), { wait: 100 }, say('partial', '그런데'),
    tap('더 보기'), tap('우정잉 일기 검색'), { expectText: LEFT }, ...over, snap('sheet'), { press: 'Escape' }, { wait: 500 }, holds('솔직한 마음', '속상했다.')] },
  ...['rewrite', 'mistake'].map(section => ({ ...base, path: '/diary?section=' + section, name: 'voice-scrolled-' + section, viewport: { width: 360, height: 480 },
    steps: [start, say('ready'), say('partial', '말하는 중'), { wait: 200 }, { measure: page => page.evaluate(() => {
      for (const node of document.querySelectorAll('div')) if (node.scrollHeight > node.clientHeight + 20 && getComputedStyle(node).overflowY !== 'hidden') node.scrollTop = 9999;
    }) }, { wait: 300 }, { measure: async page => {
      const inside = await page.locator('[aria-label="듣기 멈추기"]').evaluateAll(all => all.filter(node => { const { top, bottom } = node.getBoundingClientRect(); return top >= 0 && bottom <= innerHeight; }).length);
      assert.ok(inside >= 1);
      await page.locator('[aria-label="듣기 멈추기"]').last().click();
    } }, { expectText: '글로 옮기고 있어요' }] })),
  // Another day: the draft of the one left is as it was written, the other gets nothing.
  { ...base, path: '/diary?section=rewrite', name: 'voice-other-day', steps: [fill('솔직한 마음', '초안'), { wait: 500 }, start, say('ready'), say('final', '말한 것'), { wait: 100 },
    say('partial', '더'), tap('전날'), { expectText: LEFT }, ...over, holds('솔직한 마음', ''), tap('다음 날'), { wait: 400 }, holds('솔직한 마음', '초안 말한 것')] },
  // Emptying one draft brings another into the box. It gets none of the words.
  { ...base, path: '/diary?section=rewrite', name: 'voice-other-draft', storage: drafts, steps: [{ expectText: '초안 2' }, tap('초안 1'), { wait: 200 }, holds('솔직한 마음', '하나'),
    start, say('ready'), say('final', '말한 것'), { wait: 100 }, tap('초안 2'), { wait: 300 }, ...over, holds('솔직한 마음', '둘'),
    tap('초안 1'), { wait: 300 }, holds('솔직한 마음', '하나 말한 것'), start, say('ready'), say('final', '또'), { wait: 100 }, fill('솔직한 마음', ''), { wait: 600 }, ...over, holds('솔직한 마음', '둘')] },
  { ...box, name: 'voice-time', steps: [quick, start, say('ready'), say('final', '오후 세 시'), { wait: 200 }, holds('할 일 입력', '오후 3시'), say('final', '이십오 분에 회의'), { wait: 200 },
    holds('할 일 입력', '오후 3시 25분에 회의'), snap('read')] },
  // The shortcuts wait for the words too.
  { ...box, name: 'voice-shortcut', steps: [quick, start, say('ready'), say('final', '우유 사기'), { wait: 100 }, { press: 'Control+Enter' }, { wait: 300 },
    { expectText: WAIT }, snap('wait'), holds('할 일 입력', '우유 사기'), { press: 'Control+Shift+Enter' }, { wait: 300 }, holds('할 일 입력', '우유 사기'),
    { press: 'Alt+i' }, { wait: 300 }, holds('할 일 입력', '우유 사기')] },
  // The chat: nothing is sent while it listens, and another room does not get the words.
  { ...box, name: 'voice-chat', steps: [spy, ...ailey, tap('자유 대화'), start, say('ready'), say('final', '부탁 하나'), { wait: 100 }, { press: 'Control+Enter' }, { wait: 300 },
    holds('자유 대화 메시지', '부탁 하나'), say('partial', '더 있어'), tap('새 대화'), { expectText: UNSENT }, holds('자유 대화 메시지', ''),
    ...copied('복사', '부탁 하나 더 있어'), ...over, holds('자유 대화 메시지', '')] },
  // Both blanks by voice, one after the other: the first empty one, then the one tapped. Sent only once it is over, and kept as a draft before.
  { ...base, ...evening, name: 'voice-evening-missed', steps: [words('마음처럼 안 됐다면, 다음엔 어떻게 할지 적기'), start, say('ready'), say('final', '마음이 급했을'), stop, say('end', 'stopped'),
    holds(WHEN, '마음이 급했을'), tap(NEXT), start, say('ready'), say('final', '물 한 잔'), { wait: 1300 }, { press: 'Control+Enter' }, { wait: 300 },
    stored(WRITING, all => assert.deepEqual(Object.values(all).map(it => [it.situation, it.action, it.kept]), [['마음이 급했을', '물 한 잔', false]])), stored(LINES, all => assert.equal(all?.[today], undefined)),
    say('final', '마시기'), stop, say('end', 'stopped'), { wait: 200 }, holds(NEXT, '물 한 잔 마시기'), holds(WHEN, '마음이 급했을'), snap('both'), words('적어 두기'), { expectText: '오늘의 한 줄을 남겼어요.' },
    stored(LINES, all => assert.deepEqual([all[today].edits.at(-1).situation, all[today].edits.at(-1).action], ['마음이 급했을', '물 한 잔 마시기'])), stored(WRITING, all => assert.deepEqual(all, {}))] },
  { ...base, ...evening, path: '/', name: 'voice-evening-left', steps: [spy, go('/resolution/evening'), { wait: 1000 }, fill(DID, '숨을'), start, say('ready'), say('final', '골랐다'), { wait: 200 }, say('partial', '그리고 걸었다'), tap('닫기'),
    { expectText: LEFT }, { wait: 300 }, snap('toast'), ...copied('복사', '그리고 걸었다'), ...over, go('/resolution/evening'), { wait: 1000 }, holds(DID, '숨을 골랐다')] },
  { ...base, ...capture, name: 'voice-capture-notes', steps: [fill(WORDS, '걷는 동안은 괜찮다'), tap(MOMENT), start, say('ready'), say('final', '점심 먹고'), { wait: 100 }, fill(MEANING, '쉬어 가자'), { expectText: '글로 옮기고 있어요' },
    say('final', '걷다가'), say('end', 'stopped'), { wait: 1000 },
    { wait: 200 }, holds(MOMENT, '점심 먹고 걷다가'), holds(MEANING, '쉬어 가자'), holds(WORDS, '걷는 동안은 괜찮다'), snap('spoken'), words('되돌리기'), { wait: 200 }, holds(MOMENT, ''), holds(MEANING, '쉬어 가자')] },
  // 새로 적기 and a shared text end it: nothing said for the old text gets into the new one.
  { ...base, ...capture, name: 'voice-capture-fresh', storage: { ...chosen, [WRITING]: JSON.stringify({ 'note:capture': { text: '예전 글', moment: '', meaning: '', link: '' } }) },
    steps: [tap(WORDS), start, say('ready'), say('partial', '더 있어'), tap('새로 적기'), holds(WORDS, ''), words('실행 취소'), { wait: 300 }, holds(WORDS, '예전 글'), ...over, holds(WORDS, '예전 글'), { rejectText: LEFT }] },
  { ...base, ...capture, name: 'voice-capture-shared', steps: [spy, fill(WORDS, '적던 말'), start, say('ready'), say('final', '하나'), { wait: 100 }, say('partial', '둘'),
    go('/resolution/capture?text=' + encodeURIComponent('나눈 글')), { wait: 1000 }, { expectText: LEFT }, ...copied('복사', '둘'), ...over, holds(WORDS, '적던 말 하나\n\n나눈 글')] },
  { ...base, ...capture, name: 'voice-capture-shared-late', steps: [spy, fill(WORDS, '적던 말'), start, say('ready'), set({ slow: true }), say('final', '하나'), { wait: 100 },
    go('/resolution/capture?text=' + encodeURIComponent('나눈 글')), { wait: 800 }, { expectText: LEFT }, ...copied('복사', '하나'), arrived, ...over, holds(WORDS, '적던 말\n\n나눈 글'),
    { wait: 1200 }, stored(WRITING, all => assert.equal(all['note:capture'].text, '적던 말\n\n나눈 글'))] },
  ...[360, 320].map(width => ({ ...box, name: 'voice-holding' + (width === 320 ? '-320-large' : ''), viewport: { width, height: 740 },
    initScript: base.initScript + (width === 320 ? text13 : ''), steps: [quick, start, say('ready'), set({ composing: true }), say('final', '우유 사기'),
      { expectText: '글자를 다 쓰면 말한 내용을 넣을게요.' }, snap('waiting'), holds('할 일 입력', ''), words('지금 넣기'), { wait: 200 }, holds('할 일 입력', '우유 사기')] })),
  ...[360, 320].map(width => ({ ...base, path: '/diary?section=mistake', name: 'voice-full' + (width === 320 ? '-320-large' : ''), viewport: { width, height: 740 },
    initScript: base.initScript + (width === 320 ? text13 : ''), steps: [fill('실수 입력', '가'.repeat(1994)), start, say('ready'), say('final', '늦잠 자서 지각했다'),
      { expectText: '칸이 꽉 차서 남은 말은 못 넣었어요.' }, { expectText: '복사' }, snap('full'), words('되돌리기'), { wait: 200 }, holds('실수 입력', '가'.repeat(1994))] })),
  { ...base, path: '/diary?section=mistake', name: 'voice-no-undo', viewport: { width: 320, height: 740 }, initScript: base.initScript + text13,
    steps: [spy, fill('실수 입력', '원본'), start, say('ready'),
      { measure: page => page.evaluate(() => { const box = document.querySelector('[aria-label="실수 입력"]'); box.focus(); box.setSelectionRange(0, 2); }) }, say('final', '비'), stop, say('end', 'stopped'), { expectText: '말한 내용을 넣었어요.' }, fill('실수 입력', '비밀 비'), { wait: 200 },
      { rejectText: '되돌리기' }, words('원래 글 복사'), { wait: 300 }, { measure: async page => assert.equal(await page.evaluate(() => window.copied), '원본') }, holds('실수 입력', '비밀 비')] },
  // Without the module nothing about speaking is there.
  { ...box, name: 'voice-off', initScript: rpc + releases, steps: [quick, { measure: async page => assert.equal(await page.locator('[aria-label="말로 쓰기"]').count(), 0) }] },
];
