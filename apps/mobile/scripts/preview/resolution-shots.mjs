// 하루의 다짐: its card on 할 일, 오늘의 한 줄, 이번 주의 말, 깨달음 적기 and the optional fields beside a 깨달음.
//   node scripts/preview/run.mjs --shots scripts/preview/resolution-shots.mjs --out scripts/preview/out/resolution/light [--dark]
import assert from 'node:assert/strict';

import { Temporal } from '@js-temporal/polyfill';

import { TIME_ZONE, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

const own = 'account-sync/local/' + USER_ID + '/';
const insights = 'dayframe-insights-v1', drafts = 'dayframe-edit-drafts-v1';
const lines = own + 'dayframe-resolution-lines-v1', marker = own + 'dayframe-active-resolution-v1';
const at = (day, time) => Temporal.ZonedDateTime.from(`${day}T${time}[${TIME_ZONE}]`).epochMilliseconds;
const SUNDAY = '2026-12-27', TUESDAY = '2026-12-29', chosen = '2026-12-21T02:00:00.000Z';
const saying = '천천히 가도 괜찮다. 멈추지만 않으면 된다.';
const rows = [
  { id: 'r1', kind: 'resolve', text: saying, createdAt: chosen, moment: '퇴근길 버스에서 조급해하다가 들었다.', meaning: '속도보다 방향을 보자는 말.', link: 'https://youtu.be/preview' },
  { id: 'r2', kind: 'resolve', text: '먼저 듣고 나중에 말하기', createdAt: chosen },
  { id: 'i1', kind: 'insight', text: '걸으면 생각이 정리된다.', createdAt: chosen },
];
const line = (situation, action, kept = true) => ({ resolutionId: 'r1', situation, action, kept, at: chosen });
const week = {
  '2026-12-22': line('일이 한꺼번에 몰렸을', '하나씩 적고 시작했다.'), '2026-12-25': line('비교하는 마음이 들었을', '물 한 잔 마시고 쉬기', false),
  '2026-12-28': line('답장이 늦게 왔을', '하던 일을 계속했다.'),
};
const storage = { 'account-sync/mirror-owner': USER_ID, [insights]: JSON.stringify(rows), [lines]: JSON.stringify(week),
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
const lineOf = async (page, day) => (await read(page, lines))[day];

const scenes = [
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
    await value(page, WHEN, '');
    assert.equal((await lineOf(page, '2026-12-27')).situation, '말이 빨라졌을');
    assert.equal(await page.getByText(/적던 한 줄이 남아 있어요/).filter({ visible: true }).count(), 0);
  }, { storage: { ...storage, [drafts]: JSON.stringify({ 'evening:2026-12-27:situation': { from: '', text: '말이 빨라졌을' } }) } }],
  ['evening-past', '/resolution/evening?day=2026-12-25', TUESDAY, async (page) => {
    await seen(page, '그날, 이 말이 필요했던 순간은?').waitFor({ timeout: 4000 });
    await value(page, NEXT, '물 한 잔 마시고 쉬기');
  }],
  // Emptied and brought back.
  ['evening-clear', '/resolution/evening?day=2026-12-28', TUESDAY, async (page) => {
    await value(page, DID, '하던 일을 계속했다.');
    await box(page, WHEN).fill('');
    await box(page, DID).fill('');
    await button(page, '적어 두기').click();
    await seen(page, '한 줄을 지웠어요.').waitFor({ timeout: 4000 });
    assert.equal((await lineOf(page, '2026-12-28')).action, '');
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
  ['capture-over', '/resolution/capture?text=' + encodeURIComponent('작은 것부터'), TUESDAY, async (page) => {
    await page.waitForTimeout(1500);
    await page.goto(new URL('/resolution/capture?text=' + encodeURIComponent('두 번째 글'), page.url()).href, { waitUntil: 'load' });
    await page.waitForTimeout(1500);
    await button(page, '새로 적기').click();
    await value(page, WORDS, '두 번째 글');
    await seen(page, '실행 취소').click();
    await value(page, WORDS, '작은 것부터\n\n두 번째 글');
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
  // The usual box: nothing new until something is typed, and what was unfolded comes back.
  ['box', '/diary?section=insight', TUESDAY, async (page) => {
    assert.equal(await page.getByText('그때의 나도 적기').count(), 0);
    await box(page, '깨달음 입력').fill('비 오는 날은 천천히');
    await button(page, '그때의 나도 적기').click();
    await box(page, MOMENT).fill('창가에서');
    await page.waitForTimeout(1200);
    await restart(page);
    await value(page, MOMENT, '창가에서');
    await button(page, '남기기').click();
    await page.waitForTimeout(400);
    assert.equal((await read(page, insights)).at(-1).moment, '창가에서');
    assert.equal(await box(page, MOMENT).count(), 0);
    assert.deepEqual(await read(page, drafts), {});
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
const larger = largeText.replaceAll('2 * ', '1.3 * ');
const shot = ([name, path, day, measure, rest = {}], suffix = '', view = {}) => ({
  name: 'resolution-' + name + suffix, path, viewport: { width: 360, height: 780 }, initScript: rpc + releases, storage, now: at(day, '21:10'),
  steps: [{ wait: 800 }, { measure }], ...rest, ...view,
});
const small = new Set(['card', 'evening-empty', 'evening-missed', 'evening-none', 'sunday-hidden', 'sunday-shown', 'capture-share', 'sheet']);
export default [
  ...scenes.map((scene) => shot(scene)),
  ...scenes.filter(([name]) => small.has(name)).map((scene) => shot(scene, '-320-large', { viewport: { width: 320, height: 640 }, initScript: rpc + releases + larger })),
];
