// 자유노트 with 500 invented notes on a CPU slowed six times: opening the list, searching and typing.
//   node scripts/preview/run.mjs --shots scripts/preview/notes-perf-shots.mjs --out <dir>
import { newNote, noteKey } from '../../../../packages/shared/notes.ts';
import { USER_ID } from './fixtures.mjs';
import { releases, rpc } from './record-preview.mjs';

const uid = n => '00000000-0000-4000-8090-' + String(n).padStart(12, '0');
const now = Date.now();
const words = '도서관 창가에 앉아 첫 장을 읽었다 주인공이 비 오는 날 우산 없이 걷는 장면이 오래 남았다 '.split(' ');
const text = (n, length) => Array.from({ length }, (_, i) => words[(n * 7 + i * 5) % words.length]).join(' ');
const notes = Array.from({ length: 500 }, (_, n) => newNote(uid(n), uid(5000 + n), now - n * 3_600_000,
  { title: n % 3 ? '예시 글 ' + n : '', text: text(n, n % 25 ? 300 : 1500) + (n === 499 ? ' 맨끝낱말' : '') }));
const storage = {
  'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID,
  ...Object.fromEntries(notes.map(page => ['local/notes-v1/' + USER_ID + '/' + noteKey(page.id), JSON.stringify({ version: 1, revision: 1, base: page })])),
};
const letters = notes.reduce((sum, page) => sum + page.text.value.length, 0);
const watch = `window.longest = 0; new PerformanceObserver(list => { for (const e of list.getEntries()) window.longest = Math.max(window.longest, e.duration); }).observe({ type: 'longtask', buffered: true });`;
const slow = async page => { const cdp = await page.context().newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 }); };
const timed = async (page, name, act, until) => {
  await page.evaluate(() => { window.longest = 0; });
  const from = Date.now();
  await act();
  await until();
  const took = Date.now() - from;
  await page.waitForTimeout(700);
  console.log('  ' + name + ': ' + took + ' ms, longest task ' + Math.round(await page.evaluate(() => window.longest)) + ' ms');
};
const type = async (page, name, field, value) => {
  await page.evaluate(() => {
    window.keys = [];
    document.activeElement?.blur();
    addEventListener('keydown', () => { const t = performance.now(); requestAnimationFrame(() => setTimeout(() => window.keys.push(performance.now() - t))); }, true);
  });
  await field.click();
  await timed(page, name, () => field.pressSequentially(value, { delay: 90 }), async () => {});
  const keys = (await page.evaluate(() => window.keys)).sort((a, b) => a - b);
  console.log('  ' + name + ', key to frame: median ' + Math.round(keys[keys.length >> 1]) + ' ms, worst ' + Math.round(keys.at(-1)) + ' ms');
};

export default [{
  name: 'notes-500', path: '/diary?section=thought', storage, initScript: rpc + releases + watch, viewport: { width: 360, height: 760 },
  steps: [{ click: { label: '모아보기' } }, { expectText: '자유노트' }, { wait: 600 }, { measure: async page => {
    console.log('\n  500 notes, ' + letters + ' letters, CPU x6');
    await slow(page);
    await timed(page, 'open the list', () => page.getByText('자유노트', { exact: true }).click(), () => page.getByText('예시 글 1', { exact: true }).waitFor());
    const search = page.getByLabel('제목, 내용, 책 이름 검색');
    await type(page, 'search', search, 'abcdefghij');
    await search.fill('');
    await timed(page, 'find the last note', () => search.fill('맨끝낱말'), () => page.getByText('예시 글 499', { exact: true }).waitFor());
    await search.fill('');
    await timed(page, 'open a note', () => page.getByText('예시 글 1', { exact: true }).click(), () => page.getByLabel('글 본문').waitFor());
    await type(page, 'type in the note', page.getByLabel('글 본문'), 'abcdefghij klmnopqrst uvwxyz abcdefghij');
    await timed(page, 'back to the list', () => page.getByLabel('뒤로').click(), () => page.getByText('예시 글 2', { exact: true }).waitFor());
  } }],
}];
