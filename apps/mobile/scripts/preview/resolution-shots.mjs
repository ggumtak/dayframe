// 하루의 다짐: its card on 할 일, 오늘의 한 줄, 이번 주의 말, 깨달음 적기 and the optional fields beside a 깨달음.
//   node scripts/preview/run.mjs --shots scripts/preview/resolution-shots.mjs --out scripts/preview/out/resolution/light [--dark]
import assert from 'node:assert/strict';

import { Temporal } from '@js-temporal/polyfill';

import { TIME_ZONE, USER_ID } from './fixtures.mjs';
import { checkPair, tab } from './notebooks.mjs';
import { largeText, releases, rpc, scaleText } from './record-preview.mjs';

const own = 'account-sync/local/' + USER_ID + '/';
const insights = 'dayframe-insights-v1', drafts = 'dayframe-writing-drafts-v1';
const lines = own + 'dayframe-resolution-lines-v1', marker = own + 'dayframe-active-resolution-v1';
const at = (day, time) => Temporal.ZonedDateTime.from(`${day}T${time}[${TIME_ZONE}]`).epochMilliseconds;
const SUNDAY = '2026-12-27', TUESDAY = '2026-12-29', chosen = '2026-12-21T02:00:00.000Z';
const saying = '천천히 가도 괜찮다. 멈추지만 않으면 된다.';
const rows = [
  { id: 'r1', kind: 'resolve', text: saying, createdAt: chosen, moment: '퇴근길 버스에서 조급해하다가 들었다.', meaning: '속도보다 방향을 보자는 말.', link: 'https://youtu.be/preview' },
  { id: 'r2', kind: 'resolve', text: '먼저 듣고 나중에 말하기', createdAt: chosen },
  { id: 'i1', kind: 'insight', text: '걸으면 생각이 정리된다.', createdAt: chosen },
];
let edits = 0;
const line = (situation, action, kept = true, resolutionId = 'r1') => ({ edits: [{ id: 'e' + ++edits, resolutionId, situation, action, kept, at: chosen }] });
const week = {
  '2026-12-22': line('일이 한꺼번에 몰렸을', '하나씩 적고 시작했다.'), '2026-12-25': line('비교하는 마음이 들었을', '물 한 잔 마시고 쉬기', false),
  '2026-12-28': line('답장이 늦게 왔을', '하던 일을 계속했다.'),
};
// Signed in before, as on a phone: a first sign-in clears what an earlier account left.
const storage = { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID, [insights]: JSON.stringify(rows), [lines]: JSON.stringify(week),
  [marker]: JSON.stringify({ id: 'r1', at: chosen }) };
const read = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), key);
const seen = (page, text) => page.getByText(text, { exact: true }).filter({ visible: true }).last();
const box = (page, label) => page.getByLabel(label, { exact: true }).filter({ visible: true }).last();
const button = (page, label) => page.getByRole('button', { name: label, exact: true }).filter({ visible: true }).last();
const value = async (page, label, text) => {
  await box(page, label).waitFor({ timeout: 4000 });
  await page.waitForTimeout(300);
  assert.equal(await box(page, label).inputValue(), text);
};
const restart = async (page) => { await page.reload({ waitUntil: 'load' }); await page.waitForTimeout(1500); };
const WHEN = '필요했던 순간', DID = '내가 한 일', NEXT = '다음에 할 일', WORDS = '마음에 남은 말', MOMENT = '그때 나는', MEANING = '내 말로 풀면';
const lineOf = async (page, day) => (await read(page, lines))[day].edits.at(-1);
const both = { ...week, '2026-12-28': { edits: [...week['2026-12-28'].edits, ...line('회의가 길어졌을', '끝까지 들었다.', true, 'r2').edits] } };
/** 오늘의 한 줄 left unsaved, as the screen keeps it. */
const left = (day, more) => JSON.stringify({ [`evening:${day}:new`]: { day, before: null, resolutionId: 'r1', situation: '', action: '', kept: true, ...more } });
/** From now on what is written under such a key reaches the disk only after `ms`. */
const slowDisk = (page, part, ms = 1500) => page.evaluate(([name, wait]) => {
  const real = Storage.prototype.setItem;
  Storage.prototype.setItem = function set(key, text) {
    if (!key.includes(name)) return real.call(this, key, text);
    return new Promise((resolve) => { setTimeout(() => resolve(real.call(this, key, text)), wait); });
  };
}, [part, ms]);
/** The drafts can't be read until `window.peek`. */
const lateDrafts = `;(() => { const real = Storage.prototype.getItem;
  Storage.prototype.getItem = function get(key) {
    if (key === '${drafts}' && !window.peek) throw new Error('busy');
    return real.call(this, key); }; })();`;
const STUCK = '쓰다 둔 글을 아직 못 불러왔지만, 지워지지 않고 그대로 있어요.';
const stuck = { initScript: rpc + releases + lateDrafts };
const retry = async (page) => {
  await page.evaluate(() => { window.peek = true; });
  await button(page, '다시 시도').click();
};
const go = (page, path) => page.evaluate((to) => { history.pushState(null, '', to); dispatchEvent(new PopStateEvent('popstate', { state: null })); }, path);
/** 설정 opens over the page while that is being saved, and goes again. The page below stays and may not close 설정. */
const cover = async (page, below) => {
  await page.keyboard.press('Control+,');
  await page.waitForURL(/settings/, { timeout: 4000 });
  await page.waitForTimeout(4000);
  assert.match(page.url(), /settings/);
  assert.equal(await page.getByLabel(below, { exact: true }).count(), 1);
  await page.goBack();
  await page.waitForTimeout(600);
};
const boxes = (page) => page.getByRole('textbox').filter({ visible: true }).count();
const frozen = async (page, ...labels) => {
  await page.waitForTimeout(300);
  for (const label of labels) assert.equal(await box(page, label).isEditable(), false, label);
};
const LONG = '긴 글이에요. '.repeat(300).trim();

// Counts how often the whole record of the evenings is parsed: once by the sync, and again when a screen reads it.
const counted = rpc + releases + `;(() => { const parse = JSON.parse; window.linesRead = 0;
  JSON.parse = (text, ...rest) => { if (typeof text === 'string' && text.startsWith('{"2026-12-22"')) window.linesRead += 1; return parse(text, ...rest); }; })();`;
const readsLines = (count) => async (page) => {
  await page.waitForTimeout(1500);
  assert.equal(await page.evaluate(() => window.linesRead), count);
};

const scenes = [
  // Without a 다짐 할 일 never reads them.
  ['card-none', '/', TUESDAY, readsLines(1), { initScript: counted, storage: { ...storage, [marker]: JSON.stringify({ id: null, at: chosen }) } }],
  ['card-read', '/', TUESDAY, readsLines(2), { initScript: counted }],
  ['card', '/', TUESDAY, async (page) => {
    await seen(page, '답장이 늦게 왔을 때, 나는 하던 일을 계속했다.').waitFor({ timeout: 4000 });
    await button(page, '오늘의 한 줄 적기').waitFor({ timeout: 4000 });
  }],
  ['card-morning', '/', TUESDAY, async (page) => {
    await seen(page, saying).waitFor({ timeout: 4000 });
    assert.equal(await page.getByText('오늘의 한 줄 적기').count(), 0);
  }, { now: at(TUESDAY, '09:10') }],
  ['card-menu', '/', TUESDAY, async (page) => {
    await box(page, '하루의 다짐: ' + saying).click();
    await seen(page, '이번 주의 말 돌아보기').waitFor({ timeout: 4000 });
  }],
  ['evening-empty', '/resolution/evening', TUESDAY, (page) => seen(page, '오늘, 이 말이 필요했던 순간은?').waitFor({ timeout: 4000 })],
  // Left without saving, twice, then saved with one press too many.
  ['evening-save', '/', TUESDAY, async (page) => {
    await button(page, '오늘의 한 줄 적기').click();
    await box(page, WHEN).fill('마음이 급했을');
    await button(page, '닫기').click();
    await button(page, '오늘의 한 줄 적기').click();
    await value(page, WHEN, '마음이 급했을');
    await box(page, DID).fill('숨을 한 번 골랐다.');
    await page.waitForTimeout(1200);
    await page.goto(new URL('/resolution/evening', page.url()).href, { waitUntil: 'load' });
    await page.waitForTimeout(1500);
    await value(page, WHEN, '마음이 급했을');
    await value(page, DID, '숨을 한 번 골랐다.');
    await button(page, '적어 두기').evaluate((el) => { el.click(); el.click(); });
    await seen(page, '오늘의 한 줄을 남겼어요.').waitFor({ timeout: 4000 });
    const saved = await lineOf(page, TUESDAY);
    assert.deepEqual([saved.resolutionId, saved.situation, saved.action, saved.kept], ['r1', '마음이 급했을', '숨을 한 번 골랐다.', true]);
    assert.deepEqual(await read(page, drafts), {});
    assert.equal(await page.getByText('오늘의 한 줄 적기').count(), 0);
  }],
  ['evening-missed', '/resolution/evening', TUESDAY, async (page) => {
    await seen(page, '마음처럼 안 됐다면, 다음엔 어떻게 할지 적기').click();
    await box(page, NEXT).fill('답하기 전에 물 마시기');
    await page.waitForTimeout(1200);
    await restart(page);
    await value(page, NEXT, '답하기 전에 물 마시기');
  }],
  // Begun two evenings ago and left: still reachable from today's.
  ['evening-left', '/resolution/evening', TUESDAY, async (page) => {
    await page.getByText(/적던 한 줄이 남아 있어요/).filter({ visible: true }).click();
    await value(page, WHEN, '말이 빨라졌을');
    await button(page, '적어 두기').click();
    await page.waitForTimeout(600);
    assert.equal((await lineOf(page, '2026-12-27')).situation, '말이 빨라졌을');
    assert.deepEqual(await read(page, drafts), {});
  }, { storage: { ...storage, [drafts]: left('2026-12-27', { situation: '말이 빨라졌을' }) } }],
  ['evening-past', '/resolution/evening?day=2026-12-25', TUESDAY, async (page) => {
    await seen(page, '그날, 이 말이 필요했던 순간은?').waitFor({ timeout: 4000 });
    await value(page, NEXT, '물 한 잔 마시고 쉬기');
  }],
  // The disk takes nothing: the text stays on the screen and in its draft, and the next press saves it.
  ['evening-full', '/resolution/evening', TUESDAY, async (page) => {
    await box(page, DID).fill('숨을 골랐다.');
    await page.waitForTimeout(1200);
    await page.evaluate(() => { window.realSet = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new Error('full'); }; });
    await button(page, '적어 두기').click();
    await page.getByText(/기기에 저장하지 못했어요/).filter({ visible: true }).first().waitFor({ timeout: 4000 });
    await value(page, DID, '숨을 골랐다.');
    assert.equal(Object.keys(await read(page, drafts)).length, 1);
    assert.equal((await read(page, lines))[TUESDAY], undefined);
    await page.evaluate(() => { Storage.prototype.setItem = window.realSet; });
    await button(page, '적어 두기').click();
    await page.waitForTimeout(800);
    assert.equal((await lineOf(page, TUESDAY)).action, '숨을 골랐다.');
    assert.deepEqual(await read(page, drafts), {});
  }],
  // Two lines of one day, for two 다짐: each opens as itself, and a change stays on its own.
  ['evening-two', '/resolution/evening?day=2026-12-28', TUESDAY, async (page) => {
    await value(page, DID, '하던 일을 계속했다.');
    await page.getByText('회의가 길어졌을 때, 나는 끝까지 들었다.').filter({ visible: true }).click();
    await value(page, DID, '끝까지 들었다.');
    await box(page, DID).fill('끝까지 듣고 적었다.');
    await button(page, '적어 두기').click();
    await page.waitForTimeout(600);
    const { edits: now } = (await read(page, lines))['2026-12-28'];
    assert.deepEqual(now.map((row) => [row.resolutionId, row.action]).sort(), [['r1', '하던 일을 계속했다.'], ['r2', '끝까지 듣고 적었다.']]);
  }, { storage: { ...storage, [lines]: JSON.stringify(both) } }],
  ['evening-two-shown', '/resolution/evening?day=2026-12-28', TUESDAY, (page) => seen(page, '이날 쓴 다른 한 줄').waitFor({ timeout: 4000 }),
    { storage: { ...storage, [lines]: JSON.stringify(both) } }],
  // There is one evening screen: back at the first line it still has what was typed there last.
  ['evening-one', '/resolution/evening?day=2026-12-28', TUESDAY, async (page) => {
    await value(page, DID, '하던 일을 계속했다.');
    await box(page, DID).fill('하던 일을 마쳤다.');
    await page.getByText('회의가 길어졌을 때, 나는 끝까지 들었다.').filter({ visible: true }).click();
    await value(page, DID, '끝까지 들었다.');
    await page.getByText('답장이 늦게 왔을 때, 나는 하던 일을 계속했다.').filter({ visible: true }).click();
    await value(page, DID, '하던 일을 마쳤다.');
    await box(page, DID).fill('하던 일을 마치고 쉬었다.');
    await button(page, '닫기').click();
    await page.waitForTimeout(500);
    const kept = Object.values(await read(page, drafts));
    assert.deepEqual(kept.map((draft) => draft.action), ['하던 일을 마치고 쉬었다.']);
    assert.equal(await page.getByLabel(DID, { exact: true }).filter({ visible: true }).count(), 0, 'no second one behind it');
  }, { storage: { ...storage, [lines]: JSON.stringify(both) } }],
  // Emptied, changed and left: the emptied blank does not come back.
  ['evening-emptied', '/resolution/evening?day=2026-12-28', TUESDAY, async (page) => {
    await value(page, WHEN, '답장이 늦게 왔을');
    await box(page, WHEN).fill('');
    await box(page, DID).fill('하던 일을 마쳤다.');
    await page.waitForTimeout(1200);
    await restart(page);
    await value(page, WHEN, '');
    await value(page, DID, '하던 일을 마쳤다.');
    await button(page, '적어 두기').click();
    await page.waitForTimeout(600);
    const saved = await lineOf(page, '2026-12-28');
    assert.deepEqual([saved.situation, saved.action], ['', '하던 일을 마쳤다.']);
  }],
  // On a slow disk the boxes stand still until the line is on it. Closed meanwhile, it is saved all the same.
  ['evening-saving', '/resolution/evening', TUESDAY, async (page) => {
    await box(page, DID).fill('숨을 골랐다.');
    await slowDisk(page, 'resolution-lines');
    await button(page, '적어 두기').click();
    await frozen(page, WHEN, DID);
    await button(page, '닫기').click();
    await page.waitForTimeout(3500);
    assert.equal((await lineOf(page, TUESDAY)).action, '숨을 골랐다.');
    assert.deepEqual(await read(page, drafts), {});
  }],
  // No box before the drafts are read, and then what was left.
  ['evening-late', '/resolution/evening', TUESDAY, async (page) => {
    await page.waitForTimeout(700);
    assert.equal(await page.getByRole('textbox').filter({ visible: true }).count(), 0);
    await page.evaluate(() => { window.peek = true; });
    await box(page, DID).waitFor({ timeout: 12_000 });
    await value(page, DID, '적던 말');
    assert.equal(Object.values(await read(page, drafts))[0].action, '적던 말');
  }, { initScript: rpc + releases + lateDrafts, storage: { ...storage, [drafts]: left(TUESDAY, { action: '적던 말' }) } }],
  // They stay unreadable: that is said, and 다시 시도 opens the boxes.
  ['evening-stuck', '/resolution/evening', TUESDAY, async (page) => {
    await seen(page, STUCK).waitFor({ timeout: 12_000 });
    assert.equal(await boxes(page), 0);
  }, { ...stuck, storage: { ...storage, [drafts]: left(TUESDAY, { action: '적던 말' }) } }],
  ['evening-retry', '/resolution/evening', TUESDAY, async (page) => {
    await seen(page, STUCK).waitFor({ timeout: 12_000 });
    await retry(page);
    await value(page, DID, '적던 말');
    assert.equal(await page.getByText(STUCK).count(), 0);
  }, { ...stuck, storage: { ...storage, [drafts]: left(TUESDAY, { action: '적던 말' }) } }],
  // Opened again while its save still runs: no box until that is settled, then the saved line.
  ['evening-reopened', '/', TUESDAY, async (page) => {
    await button(page, '오늘의 한 줄 적기').click();
    await box(page, DID).fill('숨을 골랐다.');
    await slowDisk(page, 'resolution-lines', 3000);
    await button(page, '적어 두기').click();
    await button(page, '닫기').click();
    await go(page, '/resolution/evening');
    await page.waitForTimeout(700);
    assert.equal(await boxes(page), 0);
    await box(page, DID).waitFor({ timeout: 6000 });
    await value(page, DID, '숨을 골랐다.');
    await box(page, DID).fill('숨을 고르고 걸었다.');
    await button(page, '적어 두기').click();
    await page.waitForTimeout(4000);
    assert.deepEqual((await read(page, lines))[TUESDAY].edits.map((edit) => edit.action), ['숨을 고르고 걸었다.']);
  }],
  // Its 다짐 was deleted since: to be read and copied, while the boxes are for the one shown.
  ['evening-gone', '/resolution/evening', TUESDAY, async (page) => {
    await seen(page, 'r0에 대해 쓴 글').waitFor({ timeout: 4000 });
    await seen(page, saying).waitFor({ timeout: 4000 });
    await value(page, DID, '');
    await box(page, DID).fill('숨을 골랐다.');
    await button(page, '적어 두기').click();
    await page.waitForTimeout(600);
    const saved = await lineOf(page, TUESDAY), kept = Object.values(await read(page, drafts));
    assert.deepEqual([saved.resolutionId, saved.action, kept.map((draft) => draft.action)], ['r1', '숨을 골랐다.', ['r0에 대해 쓴 글']]);
    await go(page, '/resolution/evening');
    await value(page, DID, '숨을 골랐다.');
    await seen(page, 'r0에 대해 쓴 글').waitFor({ timeout: 4000 });
  }, { storage: { ...storage, [drafts]: left(TUESDAY, { resolutionId: 'r0', action: 'r0에 대해 쓴 글' }) } }],
  // Its line was emptied without saving, and then it was deleted: the boxes are for today's, and that line opens with a tap.
  ['evening-gone-line', '/resolution/evening', TUESDAY, async (page) => {
    await seen(page, saying).waitFor({ timeout: 4000 });
    await value(page, DID, '');
    await box(page, DID).fill('숨을 골랐다.');
    await button(page, '적어 두기').click();
    await page.waitForTimeout(600);
    assert.deepEqual((await read(page, lines))[TUESDAY].edits.map((edit) => [edit.resolutionId, edit.action]).sort(), [['r0', '예전 한 줄'], ['r1', '숨을 골랐다.']]);
    await go(page, '/resolution/evening');
    await value(page, DID, '숨을 골랐다.');
    await page.getByRole('button', { name: /예전 한 줄/ }).filter({ visible: true }).click();
    await value(page, DID, '');
    assert.equal(await page.getByText(saying, { exact: true }).filter({ visible: true }).count(), 0);
  }, { storage: { ...storage, [lines]: JSON.stringify({ ...week, [TUESDAY]: { edits: [{ ...line('', '예전 한 줄', true, 'r0').edits[0], id: 'old' }] } }),
    [drafts]: JSON.stringify({ [`evening:${TUESDAY}:old`]: { day: TUESDAY, resolutionId: 'r0', situation: '', action: '', kept: true,
      before: { id: 'old', ids: ['old'], resolutionId: 'r0', situation: '', action: '예전 한 줄', kept: true, at: chosen } } }) } }],
  // Deleted while it is being written about.
  ['evening-deleted', '/resolution/evening', TUESDAY, async (page) => {
    await box(page, DID).fill('적던 말');
    await page.evaluate(([key, all]) => window.previewRecordChange(key, all), [insights, rows.slice(1)]);
    await seen(page, '적던 말').waitFor({ timeout: 4000 });
    assert.equal(await button(page, '적어 두기').count(), 0);
  }],
  // Only the mode was switched: the next one opens as new.
  ['evening-mode', '/', TUESDAY, async (page) => {
    await button(page, '오늘의 한 줄 적기').click();
    await seen(page, '마음처럼 안 됐다면, 다음엔 어떻게 할지 적기').click();
    await box(page, NEXT).waitFor({ timeout: 4000 });
    await button(page, '닫기').click();
    await page.waitForTimeout(500);
    assert.deepEqual(await read(page, drafts) ?? {}, {});
    await button(page, '오늘의 한 줄 적기').click();
    await value(page, DID, '');
  }],
  // Another page opens over it while it is saved: that one stays, and below it is the saved line.
  ['evening-covered', '/', TUESDAY, async (page) => {
    await button(page, '오늘의 한 줄 적기').click();
    await box(page, DID).fill('숨을 골랐다.');
    await slowDisk(page, 'resolution-lines', 2500);
    await button(page, '적어 두기').click();
    await cover(page, DID);
    await value(page, DID, '숨을 골랐다.');
    await button(page, '적어 두기').click();
    await page.waitForTimeout(4000);
    assert.equal((await read(page, lines))[TUESDAY].edits.length, 1);
    assert.deepEqual(await read(page, drafts), {});
  }],
  // Another 다짐 arrives before the first letter: what is shown is what the line is saved for. After it, nothing moves.
  ['evening-arrived', '/resolution/evening', TUESDAY, async (page) => {
    const choose = (id, time) => page.evaluate((to) => window.previewRecordChange('dayframe-active-resolution-v1', to), { id, at: `2026-12-29T${time}:00.000Z` });
    await box(page, DID).waitFor({ timeout: 4000 });
    await choose('r2', '03:00');
    await seen(page, rows[1].text).waitFor({ timeout: 6000 });
    await box(page, DID).fill('끝까지 들었다.');
    await choose('r1', '04:00');
    await page.waitForTimeout(2500);
    await seen(page, rows[1].text).waitFor({ timeout: 1000 });
    await button(page, '적어 두기').click();
    await page.waitForTimeout(600);
    assert.deepEqual([(await lineOf(page, TUESDAY)).resolutionId, (await read(page, marker)).id], ['r2', 'r1']);
  }],
  // A stored day that can't be read is never written over: the words wait as a draft.
  ['evening-damaged', '/resolution/evening', TUESDAY, async (page) => {
    await box(page, DID).fill('숨을 골랐다.');
    await button(page, '적어 두기').click();
    await page.getByText(/기기에 저장하지 못했어요/).filter({ visible: true }).first().waitFor({ timeout: 4000 });
    await value(page, DID, '숨을 골랐다.');
    assert.deepEqual((await read(page, lines))[TUESDAY], { edits: [{ id: 'x' }] });
    assert.equal(Object.values(await read(page, drafts))[0].action, '숨을 골랐다.');
  }, { storage: { ...storage, [lines]: JSON.stringify({ ...week, [TUESDAY]: { edits: [{ id: 'x' }] } }) } }],
  // A draft no box can take is there to be copied, and the box is free.
  ['evening-lost', '/resolution/evening', TUESDAY, async (page) => {
    await seen(page, '마음이 급했을\n숨을 골랐다.').waitFor({ timeout: 4000 });
    await value(page, DID, '');
    await button(page, '지우기').click();
    await page.waitForTimeout(300);
    assert.equal(await page.getByText('숨을 골랐다.').filter({ visible: true }).count(), 0);
    await seen(page, '실행 취소').click();
    await seen(page, '마음이 급했을\n숨을 골랐다.').waitFor({ timeout: 4000 });
  }, { storage: { ...storage, [drafts]: left(TUESDAY, { situation: '마음이 급했을', action: '숨을 골랐다.', before: { ids: ['e'] } }) } }],
  // Yesterday's line on the card opens itself, whatever else of that day was left.
  ['card-yesterday', '/', TUESDAY, async (page) => {
    await seen(page, '답장이 늦게 왔을 때, 나는 하던 일을 계속했다.').click();
    await value(page, DID, '하던 일을 계속했다.');
  }, { storage: { ...storage, [lines]: JSON.stringify(both), [drafts]: left('2026-12-28', { resolutionId: 'r2', action: '적던 다른 말' }) } }],
  // Begun for the 다짐 of that time: another one chosen since does not get it.
  ['evening-switched', '/resolution/evening', TUESDAY, async (page) => {
    await box(page, DID).fill('숨을 골랐다.');
    await page.waitForTimeout(1200);
    await page.evaluate(([key, other]) => localStorage.setItem(key, other), [marker, JSON.stringify({ id: 'r2', at: '2026-12-29T02:00:00.000Z' })]);
    await restart(page);
    await value(page, DID, '숨을 골랐다.');
    await seen(page, saying).waitFor({ timeout: 4000 });
    await button(page, '적어 두기').click();
    await page.waitForTimeout(600);
    assert.equal((await read(page, marker)).id, 'r2');
    assert.equal((await lineOf(page, TUESDAY)).resolutionId, 'r1');
  // Chosen once: `storage` is put back at every load.
  }, { storage: Object.fromEntries(Object.entries(storage).filter(([key]) => key !== marker)), initScript: rpc + releases + `;localStorage.getItem('${marker}') ?? localStorage.setItem('${marker}', '${storage[marker]}');` }],
  // A day that another day start put ahead of today still opens as itself.
  ['evening-ahead', '/resolution/evening?day=2026-12-30', TUESDAY, (page) => value(page, DID, '늦게까지 버텼다.'),
    { storage: { ...storage, [lines]: JSON.stringify({ ...week, '2026-12-30': line('', '늦게까지 버텼다.') }) } }],
  // Emptied and brought back.
  ['evening-clear', '/resolution/evening?day=2026-12-28', TUESDAY, async (page) => {
    await value(page, DID, '하던 일을 계속했다.');
    await box(page, WHEN).fill('');
    await box(page, DID).fill('');
    await button(page, '적어 두기').click();
    await seen(page, '한 줄을 지웠어요.').waitFor({ timeout: 4000 });
    assert.equal(await lineOf(page, '2026-12-28'), undefined);
    await seen(page, '실행 취소').click();
    await page.waitForTimeout(300);
    assert.equal((await lineOf(page, '2026-12-28')).action, '하던 일을 계속했다.');
  }],
  ['evening-none', '/resolution/evening', TUESDAY, async (page) => {
    await button(page, '다짐 정하기').waitFor({ timeout: 4000 });
  }, { storage: { ...storage, [marker]: JSON.stringify({ id: null, at: chosen }) } }],
  ['evening-suggestion', '/resolution/evening', TUESDAY, async (page) => {
    await seen(page, '친절하고 담백하게. 내 몫은 거기까지.').click();
    await box(page, WHEN).waitFor({ timeout: 4000 });
    assert.equal((await read(page, insights)).length, 4);
  }, { storage: { ...storage, [marker]: JSON.stringify({ id: null, at: chosen }) } }],
  ['sunday-card', '/', SUNDAY, (page) => button(page, '이번 주의 말 돌아보기').waitFor({ timeout: 4000 })],
  ['sunday-hidden', '/resolution/sunday', SUNDAY, async (page) => {
    await button(page, '떠올렸어요').waitFor({ timeout: 4000 });
    assert.equal(await page.getByText(saying).filter({ visible: true }).count(), 0);
  }],
  ['sunday-shown', '/resolution/sunday', SUNDAY, async (page) => {
    await button(page, '떠올렸어요').click();
    await seen(page, saying).waitFor({ timeout: 4000 });
    assert.equal(await page.getByText(/하던 일을 계속했다/).filter({ visible: true }).count(), 0, 'not the Monday after');
  }],
  ['sunday-keep', '/', SUNDAY, async (page) => {
    await button(page, '이번 주의 말 돌아보기').click();
    await button(page, '떠올렸어요').click();
    await button(page, '한 주 더').click();
    await seen(page, '이 문장으로 한 주 더 이어가요.').waitFor({ timeout: 4000 });
    assert.equal((await read(page, marker)).id, 'r1');
    assert.equal(await button(page, '이번 주의 말 돌아보기').count(), 0);
    await button(page, '오늘의 한 줄 적기').waitFor({ timeout: 4000 });
  }],
  ['sunday-change', '/', SUNDAY, async (page) => {
    await button(page, '이번 주의 말 돌아보기').click();
    await button(page, '떠올렸어요').click();
    await button(page, '다른 다짐으로').click();
    await button(page, '먼저 듣고 나중에 말하기').click();
    await box(page, '하루의 다짐: 먼저 듣고 나중에 말하기').waitFor({ timeout: 4000 });
    // The line of the other 다짐 is not this one's.
    assert.equal(await page.getByText('답장이 늦게 왔을').count(), 0);
  }],
  ['sunday-no-lines', '/resolution/sunday', SUNDAY, async (page) => {
    await button(page, '떠올렸어요').click();
    await seen(page, '이번 주는 적은 한 줄이 없어요. 그런 주도 있어요.').waitFor({ timeout: 4000 });
  }, { storage: { ...storage, [lines]: '{}' } }],
  ['capture-empty', '/resolution/capture', TUESDAY, (page) => box(page, WORDS).waitFor({ timeout: 4000 })],
  // Shared, left, shared again: both are there, and the fields too.
  ['capture-share', '/resolution/capture?text=' + encodeURIComponent('작은 것부터 하면 된다\nhttps://youtu.be/abc'), TUESDAY, async (page) => {
    await value(page, WORDS, '작은 것부터 하면 된다');
    await seen(page, '유튜브 영상 연결됨').waitFor({ timeout: 4000 });
    await box(page, MOMENT).fill('점심 먹고 걷다가');
    await page.waitForTimeout(1200);
    await page.goto(new URL('/resolution/capture?text=' + encodeURIComponent('두 번째 글'), page.url()).href, { waitUntil: 'load' });
    await page.waitForTimeout(1500);
    await value(page, WORDS, '작은 것부터 하면 된다\n\n두 번째 글');
    await value(page, MOMENT, '점심 먹고 걷다가');
    await seen(page, '적던 글을 다시 불러왔어요.').waitFor({ timeout: 4000 });
    assert.ok(!page.url().includes('text='));
  }],
  // Nothing is cut: the whole text stays, and saving waits.
  ['capture-long', '/resolution/capture', TUESDAY, async (page) => {
    await box(page, WORDS).fill(LONG);
    await page.getByText(LONG.length + '/2000자 · 줄이면 저장할 수 있어요').filter({ visible: true }).waitFor({ timeout: 4000 });
    assert.ok(await button(page, '저장').isDisabled());
    await page.waitForTimeout(1200);
    await restart(page);
    await value(page, WORDS, LONG);
  }],
  // Written after 새로 적기: 실행 취소 brings the old text back beside it.
  ['capture-undo-late', '/resolution/capture', TUESDAY, async (page) => {
    await box(page, WORDS).fill('예전 글');
    await page.waitForTimeout(1200);
    await restart(page);
    await button(page, '새로 적기').click();
    await box(page, WORDS).fill('방금 쓴 글');
    await seen(page, '실행 취소').click();
    await value(page, WORDS, '예전 글\n\n방금 쓴 글');
  }],
  ['capture-over', '/resolution/capture?text=' + encodeURIComponent('작은 것부터'), TUESDAY, async (page) => {
    await page.waitForTimeout(1500);
    await page.goto(new URL('/resolution/capture?text=' + encodeURIComponent('두 번째 글'), page.url()).href, { waitUntil: 'load' });
    await page.waitForTimeout(1500);
    await button(page, '새로 적기').click();
    await value(page, WORDS, '두 번째 글');
    await box(page, WORDS).fill('두 번째 글에 덧붙임');
    await seen(page, '실행 취소').click();
    await value(page, WORDS, '작은 것부터\n\n두 번째 글에 덧붙임');
  }],
  ['capture-covered', '/', TUESDAY, async (page) => {
    await go(page, '/resolution/capture');
    await box(page, WORDS).fill('걷는 동안은 괜찮다');
    await slowDisk(page, insights, 2500);
    await button(page, '저장').click();
    await cover(page, WORDS);
    await value(page, WORDS, '');
    assert.equal(await button(page, '저장').isEnabled(), false);
    assert.equal((await read(page, insights)).filter((row) => row.text === '걷는 동안은 괜찮다').length, 1);
    assert.deepEqual(await read(page, drafts), {});
  }],
  ['capture-save', '/resolution/capture?text=' + encodeURIComponent('작은 것부터 하면 된다\nhttps://youtu.be/abc'), TUESDAY, async (page) => {
    await box(page, MEANING).fill('하나만 하자');
    await button(page, '저장').evaluate((el) => { el.click(); el.click(); });
    await page.waitForTimeout(600);
    const all = await read(page, insights), item = all.at(-1);
    assert.equal(all.length, 4);
    assert.deepEqual([item.kind, item.text, item.meaning, item.link], ['insight', '작은 것부터 하면 된다', '하나만 하자', 'https://youtu.be/abc']);
    assert.deepEqual(await read(page, drafts), {});
  }],
  // The disk is slow: everything stands still, then all of it is saved and the next page is empty.
  ['capture-saving', '/resolution/capture', TUESDAY, async (page) => {
    await box(page, WORDS).fill('걷는 동안은 괜찮다');
    await box(page, MOMENT).fill('점심 산책');
    await slowDisk(page, insights);
    await button(page, '저장').click();
    await frozen(page, WORDS, MOMENT, MEANING);
    await button(page, '닫기').click();
    await page.waitForTimeout(3500);
    assert.deepEqual([(await read(page, insights)).at(-1).moment, await read(page, drafts)], ['점심 산책', {}]);
  }],
  // Broken as a whole.
  ['capture-lost', '/resolution/capture', TUESDAY, async (page) => {
    await seen(page, '{"note:capture":{"text":"적던 말').waitFor({ timeout: 4000 });
    await value(page, WORDS, '');
  }, { storage: { ...storage, [drafts]: '{"note:capture":{"text":"적던 말' } }],
  // The usual box: nothing new until something is typed, and what was unfolded comes back.
  ['box', '/diary?section=insight', TUESDAY, async (page) => {
    assert.equal(await page.getByText('그때의 나도 적기').count(), 0);
    await box(page, '깨달음 입력').fill('비 오는 날은 천천히');
    await checkPair(page, '그때의 나도 적기', '남기기');
    await button(page, '그때의 나도 적기').click();
    await box(page, MOMENT).fill('창가에서');
    await box(page, MEANING).fill('먼저 숨을 고르자.');
    await tab(page, 'bucket').click();
    await tab(page, 'insight').click();
    await value(page, '깨달음 입력', '비 오는 날은 천천히');
    await value(page, MOMENT, '창가에서');
    await value(page, MEANING, '먼저 숨을 고르자.');
    await page.waitForTimeout(1200);
    await restart(page);
    await value(page, MOMENT, '창가에서');
    await value(page, MEANING, '먼저 숨을 고르자.');
    await button(page, '남기기').click();
    await page.waitForTimeout(400);
    assert.equal((await read(page, insights)).at(-1).moment, '창가에서');
    assert.equal((await read(page, insights)).at(-1).meaning, '먼저 숨을 고르자.');
    assert.equal(await box(page, MOMENT).count(), 0);
    assert.deepEqual(await read(page, drafts), {});
  }],
  // Left in the box of an older version, with the words of a saved entry: it opens all the same, with its notes.
  ['box-old', '/diary?section=insight', TUESDAY, async (page) => {
    await value(page, '깨달음 입력', rows[2].text);
    await value(page, MOMENT, '창가에서');
    assert.deepEqual([(await read(page, drafts))['note:box'].text, await read(page, 'dayframe-box-drafts-v1')], [rows[2].text, {}]);
  }, { storage: { ...storage, 'dayframe-box-drafts-v1': JSON.stringify({ insight: rows[2].text }),
    [drafts]: JSON.stringify({ 'note:box': { text: '', moment: '창가에서', meaning: '', link: '' } }) } }],
  // The drafts can't be read: the entries can, and nothing is there to type into.
  ['box-stuck', '/diary?section=insight', TUESDAY, async (page) => {
    await seen(page, STUCK).waitFor({ timeout: 12_000 });
    assert.equal(await page.getByLabel('깨달음 입력', { exact: true }).count(), 0);
  }, stuck],
  ['sheet-stuck', '/diary?section=insight&item=r1', TUESDAY, async (page) => {
    await seen(page, STUCK).waitFor({ timeout: 12_000 });
    await seen(page, rows[0].moment).waitFor({ timeout: 4000 });
  }, stuck],
  ['sheet-retry', '/diary?section=insight&item=r1', TUESDAY, async (page) => {
    await seen(page, STUCK).waitFor({ timeout: 12_000 });
    await retry(page);
    await value(page, MOMENT, rows[0].moment);
  }, stuck],
  ['box-saving', '/diary?section=insight', TUESDAY, async (page) => {
    await box(page, '깨달음 입력').fill('비 오는 날은 천천히');
    await button(page, '그때의 나도 적기').click();
    await box(page, MOMENT).fill('창가에서');
    await slowDisk(page, insights);
    await button(page, '남기기').click();
    await frozen(page, '깨달음 입력', MOMENT);
    await page.waitForTimeout(3500);
    await value(page, '깨달음 입력', '');
    assert.equal((await read(page, insights)).at(-1).moment, '창가에서');
    assert.deepEqual([await read(page, drafts), await read(page, 'dayframe-box-drafts-v1')], [{}, null]);
  }],
  // One entry is still being saved while another is open: that one stays, with its own drafts.
  ['sheet-other', '/diary?section=insight&item=r1', TUESDAY, async (page) => {
    const other = page.getByLabel('깨달음: ' + rows[2].text, { exact: true });
    await box(page, MOMENT).fill('버스 안에서');
    await slowDisk(page, insights, 2500);
    await button(page, '저장').click();
    await page.waitForTimeout(100);
    await page.keyboard.press('Escape');
    await page.getByLabel(MOMENT, { exact: true }).waitFor({ state: 'detached', timeout: 4000 });
    await other.click();
    await box(page, '내용 수정').fill('걸으면 생각이 정리되고');
    await button(page, '그때의 나도 적기').click();
    await box(page, MOMENT).fill('공원에서');
    await page.waitForTimeout(5000);
    await value(page, '내용 수정', '걸으면 생각이 정리되고');
    await value(page, MOMENT, '공원에서');
    assert.equal((await read(page, insights)).find((row) => row.id === 'r1').moment, '버스 안에서');
    const kept = await read(page, drafts), texts = await read(page, 'dayframe-edit-drafts-v1');
    assert.deepEqual([Object.keys(kept), kept['note:i1'].moment, texts['insight:i1'].text], [['note:i1'], '공원에서', '걸으면 생각이 정리되고']);
  }],
  // A note emptied and left is still empty.
  ['sheet-emptied', '/diary?section=insight&item=r1', TUESDAY, async (page) => {
    await box(page, MOMENT).fill('');
    await page.waitForTimeout(1200);
    await restart(page);
    await value(page, MOMENT, '');
    await value(page, MEANING, rows[0].meaning);
    await button(page, '저장').click();
    await page.waitForTimeout(500);
    assert.equal((await read(page, insights)).find((row) => row.id === 'r1').moment, undefined);
  }],
  ['sheet', '/diary?section=insight&item=r1', TUESDAY, async (page) => {
    await value(page, MEANING, '속도보다 방향을 보자는 말.');
    await seen(page, '적어 둔 한 줄').waitFor({ timeout: 4000 });
  }],
  // Changed and left, pinned meanwhile: the draft waits. Then saved.
  ['sheet-edit', '/diary?section=insight&item=r1', TUESDAY, async (page) => {
    await box(page, MOMENT).fill('버스 안에서');
    await page.keyboard.press('Escape');
    await page.getByLabel(MOMENT, { exact: true }).waitFor({ state: 'detached', timeout: 4000 });
    await page.getByLabel('하루의 다짐: ' + saying, { exact: true }).first().click();
    await value(page, MOMENT, '버스 안에서');
    await button(page, '맨 위에 고정').click();
    await page.getByLabel(MOMENT, { exact: true }).waitFor({ state: 'detached', timeout: 4000 });
    let item = (await read(page, insights)).find((row) => row.id === 'r1');
    assert.deepEqual([item.pinned, item.moment], [true, rows[0].moment]);
    await page.getByLabel('하루의 다짐: ' + saying, { exact: true }).first().click();
    await value(page, MOMENT, '버스 안에서');
    await button(page, '저장').click();
    await page.waitForTimeout(400);
    item = (await read(page, insights)).find((row) => row.id === 'r1');
    assert.deepEqual([item.text, item.moment, item.meaning, item.link], [saying, '버스 안에서', rows[0].meaning, rows[0].link]);
    assert.deepEqual(await read(page, drafts), {});
  }],
];
const larger = scaleText(1.3);
const shot = ([name, path, day, measure, rest = {}], suffix = '', view = {}) => ({
  name: 'resolution-' + name + suffix, path, viewport: { width: 360, height: 780 }, initScript: rpc + releases, storage, now: at(day, '21:10'),
  steps: [{ wait: 800 }, { measure }], ...rest, ...view,
});
const small = new Set(['card', 'evening-lost', 'evening-two-shown', 'capture-long', 'evening-empty', 'evening-missed', 'evening-none', 'sunday-hidden', 'sunday-shown', 'capture-share', 'sheet', 'evening-stuck', 'sheet-stuck']);
export default [
  ...scenes.map((scene) => shot(scene)),
  shot(['box-pair', '/diary?section=insight', TUESDAY, async page => {
    await box(page, '깨달음 입력').fill('비 오는 날은 천천히');
    await checkPair(page, '그때의 나도 적기', '남기기', true);
  }], '-320-large', { viewport: { width: 320, height: 640 }, initScript: rpc + releases + largeText }),
  ...scenes.filter(([name]) => small.has(name)).map((scene) => shot(scene, '-320-large', { viewport: { width: 320, height: 640 }, initScript: (scene[4]?.initScript ?? rpc + releases) + larger })),
];
