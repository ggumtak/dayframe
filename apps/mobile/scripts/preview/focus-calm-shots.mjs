// 명상, the time sheet of 집중 and ⋯ of a running session as calm pages: how much there is to choose from, one line for what
// belongs together, and every setting that left the page found again in its place.
//   node scripts/preview/run.mjs --shots scripts/preview/focus-calm-shots.mjs --out <dir> [--dark]
import assert from 'node:assert/strict';

import { MORNING, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

const base = {
  now: MORNING, path: '/focus', viewport: { width: 360, height: 780 }, initScript: rpc + releases,
  storage: { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID },
  prepare(db) { db.focusSessions = []; },
};
const narrow = { ...base, viewport: { width: 320, height: 700 }, initScript: base.initScript + largeText };
const check = measure => ({ measure });
const snap = name => ({ snap: name });
const rest = ms => new Promise(done => setTimeout(done, ms));
const visible = (page, label) => page.getByLabel(label, { exact: true }).filter({ visible: true });
const press = async (page, label) => { await visible(page, label).last().click({ timeout: 5000 }); await rest(600); };
const tap = label => check(page => press(page, label));
const see = text => ({ expectText: text });
const tab = name => check(async page => { await page.getByRole('tab', { name, exact: true }).filter({ visible: true }).last().click({ timeout: 4000 }); await rest(500); });
const at = path => check(async page => { await page.waitForFunction(p => location.pathname === p, path, { timeout: 4000 }); });

/** What can be pressed (in the sheet, when one is open), and text that is cut. */
const look = page => page.evaluate(() => {
  const bar = el => (el.closest('[role=tablist]')?.querySelectorAll('[role=tab]').length ?? 0) >= 5;
  const shown = el => {
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6 || r.bottom < 0 || r.top > innerHeight || bar(el) || el.closest('[aria-hidden=true]')) return false;
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const hit = document.elementFromPoint(Math.min(Math.max(r.x + r.width / 2, 1), innerWidth - 1), Math.min(Math.max(r.y + r.height / 2, 1), innerHeight - 1));
    return !!hit && (el.contains(hit) || hit.contains(el));
  };
  const presses = [...document.querySelectorAll('a[href],button,[role=button],[role=radio],[role=switch],[role=tab],[tabindex="0"]')].filter(shown)
    .map(el => { const r = el.getBoundingClientRect(); return { name: el.getAttribute('aria-label') || el.innerText.trim(), x: r.x, y: r.y, w: r.width, h: r.height }; })
    .filter(p => p.name !== '닫기' || p.h < 200);
  const cut = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const el = n.parentElement;
    if (!n.nodeValue.trim() || /feather/i.test(getComputedStyle(el).fontFamily) || !shown(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.right > innerWidth + 1 || r.left < -1 || (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline')) cut.push(n.nodeValue.trim());
  }
  return { presses, cut };
});
/** `large`: the preview doubles the letters but not the font scale, so rows that put their value below on a phone do not here. */
const calm = (most, large) => check(async page => {
  const { presses, cut } = await look(page);
  console.log(presses.length + ' controls: ' + presses.map(p => p.name).join(' | '));
  assert.ok(presses.length <= most, presses.length + ' controls, ' + most + ' allowed');
  if (!large) assert.equal(cut.join(' | '), '', 'cut: ' + cut.join(' | '));
});
/** These stand beside each other: one line, one height, one width. */
const equal = (...names) => check(async page => {
  const boxes = await Promise.all(names.map(name => visible(page, name).last().boundingBox()));
  for (const key of ['y', 'height', 'width']) {
    const found = boxes.map(b => Math.round(b[key]));
    assert.ok(Math.max(...found) - Math.min(...found) <= 1, key + ' of ' + names.join(', ') + ': ' + found.join(', '));
  }
});
const dial = '타이머 25:00', MORE = '더 보기';
const LINK = '할 일·습관, 정하지 않음', SOUND = '소리, 빗소리 · 5분마다 종';

export default [
  // Header 2, four modes, the clock, three lengths, two lines, the start, today's line.
  { ...base, name: 'med-idle', steps: [tab('명상'), calm(14), check(async page => {
    for (const label of [LINK, SOUND, '5분', '10분', '20분']) await visible(page, label).last().waitFor({ timeout: 3000 });
  }), equal('5분', '10분', '20분')] },
  { ...narrow, name: 'med-idle-320-large', steps: [tab('명상'), calm(14)] },
  { ...base, name: 'med-lengths', steps: [tab('명상'), tap('20분'), see('20:00'), check(page => page.getByText('시간 설정', { exact: true }).filter({ visible: true }).last().click()), { wait: 500 }, snap('sheet'),
    { fill: { label: '직접 입력', value: '45' } }, tap2('저장'), see('45:00'), check(async page => { await visible(page, '45분').waitFor({ timeout: 3000 }); })] },
  { ...base, name: 'med-sound', steps: [tab('명상'), tap(SOUND), calm(5), snap('hub'), tap('배경 소리, 빗소리'), calm(14), snap('list'), tap('시냇물 소리'),
    tap('종소리, 5분마다 · 마무리 종'), snap('bells'), check(page => page.getByText('10분', { exact: true }).filter({ visible: true }).last().click()), { wait: 500 },
    tap('소리 작아지는 때, 4분 뒤 작아짐'), snap('fade'), check(page => page.getByText('끝까지 이어짐', { exact: true }).filter({ visible: true }).last().click()), { wait: 500 },
    see('끝까지 이어짐'), { press: 'Escape' }, { wait: 600 }, check(async page => { await visible(page, '소리, 시냇물 소리 · 마무리 종').or(visible(page, '소리, 시냇물 소리 · 10분마다 종')).waitFor({ timeout: 3000 }); })] },
  // Minutes that were typed in are offered again after 끝까지 이어짐 took their place.
  { ...base, name: 'med-fade-own', steps: [tab('명상'), tap(SOUND), tap('소리 작아지는 때, 4분 뒤 작아짐'), { fill: { label: '직접 입력', value: '17' } }, tap2('저장'),
    tap('소리 작아지는 때, 17분 뒤 작아짐'), tap2('끝까지 이어짐'), tap('소리 작아지는 때, 끝까지 이어짐'), snap('offered'), tap2('17분'),
    tap('소리 작아지는 때, 17분 뒤 작아짐')] },
  // A middle bell as long as the session never rings, so the page does not promise it.
  { ...base, name: 'med-bells-none', steps: [tab('명상'), tap('5분'), check(async page => { await visible(page, '소리, 빗소리 · 마무리 종').waitFor({ timeout: 3000 }); })] },
  { ...narrow, name: 'med-sound-320-large', steps: [tab('명상'), tap(SOUND), calm(5, true)] },
  { ...base, name: 'med-link', steps: [tab('명상'), tap(LINK), snap('list')] },
  // The time sheet: one length, four usual ones, two boxes.
  { ...base, name: 'time', steps: [tap(dial), calm(10), equal('15분', '25분', '30분', '50분'), equal('반복 횟수, 계속 반복', '휴식, 5분 · 긴 15분')] },
  { ...base, name: 'time-sets', steps: [tap(dial), tap('반복 횟수, 계속 반복'), snap('open'), radios('반복 횟수', 5, 1), tap('4세트'), check(async page => { await visible(page, '반복 횟수, 4세트').waitFor({ timeout: 3000 }); }), tap2('완료'), see('25분 · 4세트 · 휴식 5분')] },
  { ...base, name: 'time-rest', steps: [tap(dial), tap('휴식, 5분 · 긴 15분'), check(async page => {
    for (const label of ['짧은 휴식', '긴 휴식', '긴 휴식 주기', '휴식 후 자동 시작']) await page.getByText(label, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 3000 });
  }), equal('긴 휴식 주기 2세트', '긴 휴식 주기 3세트', '긴 휴식 주기 4세트', '긴 휴식 주기 6세트')] },
  { ...narrow, name: 'time-320-large', steps: [tap(dial), calm(10, true)] },
  { ...base, name: 'time-timer', steps: [tab('타이머'), check(page => page.locator('[aria-label^="타이머 "]').filter({ visible: true }).last().click()), { wait: 600 }, calm(8), equal('5분', '10분', '30분', '1시간')] },
  // ⋯ while it runs: what ends or shortens it, then four places.
  { ...base, name: 'run-menu', steps: [tap('집중 시작'), tap(MORE), calm(6), equal('집중 기록 보기', '집중 설정'), equal('에일리', '설정')] },
  { ...narrow, name: 'run-menu-320-large', steps: [tap('집중 시작'), tap(MORE), calm(6, true)] },
  { ...base, name: 'run-moved', steps: [tap('집중 시작'), tap(MORE), tap('집중 설정'), at('/settings/focus'), see('하루 집중 목표'), see('쉬는 시간에 할 것')] },
];

/** One choice of a few, with a name for all of them: radios of 48 dp on `lines` lines. */
function radios(name, many, lines) {
  return check(async page => {
    const boxes = await Promise.all((await page.getByRole('radiogroup', { name, exact: true }).getByRole('radio').all()).map(radio => radio.boundingBox()));
    assert.equal(boxes.length, many);
    assert.ok(boxes.every(b => b.height >= 48 && b.width >= 48), 'small choices');
    assert.equal(new Set(boxes.map(b => Math.round(b.y))).size, lines, 'on other lines');
  });
}

/** The last button of an open sheet, by the word on it. */
function tap2(name) {
  return check(async page => { await page.getByRole('button', { name, exact: true }).filter({ visible: true }).last().click({ timeout: 5000 }); await rest(700); });
}
