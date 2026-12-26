import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import { buildDiaryFile, diaryAttachment, selectDays, unreadableIn } from './handoff.ts';

const at = '2026-12-20T00:00:00.000Z';
const rows = {
  'dayframe-mistake-notes-v1': JSON.stringify({ entries: [], reviews: { '2026-12-26': { weeklyCommitment: '한 번 더 보기' } } }),
  'dayframe-diary-entries-v1': JSON.stringify({ '2026-12-20': { content: '관찰한 글', createdAt: at, updatedAt: at } }),
  'dayframe-diary-rewrites-v1': JSON.stringify({ '2026-12-20': {
    date: '2026-12-20', original: '우정잉 원문', rewrite: '우정잉 글', createdAt: at, updatedAt: at, happiness: { text: '우정잉 한 줄', updatedAt: at } } }),
};

test('handing over the diary waits for writes, reports a damaged one, writes nothing and never sees 우정잉 일기', async t => {
  const mocks = new Map([
    ['@/lib/toast', 'export const warnLocalWrite = () => {}; export const showToast = () => {};'],
    ['@/lib/ids', 'export const uuid = () => "id";'],
    ['@/data/client', 'export const claimedAccountId = () => "A";'],
    ['@/features/sync/storage', `
      export const disk = new Map(Object.entries(${JSON.stringify(rows)}));
      export const state = { writes: 0, fail: false, failWrite: false };
      let queue = Promise.resolve();
      const ordered = job => { const result = queue.then(() => new Promise(r => setTimeout(r, 1))).then(job); queue = result.catch(() => {}); return result; };
      export const recordStorage = {
        getItem: key => ordered(() => { if (state.fail) throw new Error('disk'); return disk.get(key) ?? null; }),
        getWhole: key => recordStorage.getItem(key),
        setItem: (key, value) => ordered(() => { state.writes++; if (state.failWrite || state.writes > state.limit) throw new Error('full'); disk.set(key, value); }),
      };
      export const onRecordChange = () => {};
    `],
  ]);
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const mock = mocks.get(specifier);
    if (mock) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(mock) };
    if (specifier.startsWith('@/')) return next(new URL('../../' + specifier.slice(2) + '.ts', import.meta.url).href, context);
    if (/^\.\.?\//.test(specifier) && !specifier.endsWith('.ts') && context.parentURL?.includes('/src/')) return next(specifier + '.ts', context);
    return next(specifier, context);
  } });
  t.after(() => hooks.deregister());
  const { readyDiary, removeDiaryEntry, saveDiaryContent, getDiaryMap, getMistakeStore, loadDiaryStores } = await import('./store.ts');
  const { DamagedRecord } = await import('../sync/records.ts');
  const { disk, state } = await import('@/features/sync/storage' as string);

  // Cold: the synchronous read is still empty, the ready one is not.
  assert.deepEqual(getDiaryMap(), {});
  const { map: cold, unreadable } = await readyDiary();
  assert.deepEqual(unreadable, []);
  assert.deepEqual(Object.keys(cold), ['2026-12-20']);
  assert.equal(state.writes, 0);
  assert.deepEqual(getMistakeStore().reviews, {});
  await loadDiaryStores();
  assert.equal(getMistakeStore().reviews['2026-12-26'].weeklyCommitment, '한 번 더 보기');

  const text = buildDiaryFile(selectDays(cold, '2026-12-20', {}), '2026-12-20', 0).text;
  assert.match(text, /관찰한 글/);
  assert.doesNotMatch(text, /읽지 못/);
  assert.doesNotMatch(text + JSON.stringify(diaryAttachment(cold, '2026-12-20', 0)), /우정잉/);

  saveDiaryContent('2026-12-21', '방금 쓴 글');
  assert.equal((await readyDiary()).map['2026-12-21'].content, '방금 쓴 글');
  assert.equal(state.writes, 1);

  state.failWrite = true;
  saveDiaryContent('2026-12-22', '저장 실패한 글');
  assert.equal((await readyDiary()).map['2026-12-22'].content, '저장 실패한 글');
  state.failWrite = false;

  // A day deleted while the disk refuses writes stays deleted.
  removeDiaryEntry('2026-12-21');
  state.failWrite = true;
  removeDiaryEntry('2026-12-20');
  assert.deepEqual(Object.keys((await readyDiary()).map), ['2026-12-22']);
  state.failWrite = false;

  const before = state.writes;
  for (const broken of ['{"2026-12-20":', '[]', '"글"']) {
    disk.set('dayframe-diary-entries-v1', broken);
    await assert.rejects(readyDiary(), DamagedRecord);
    assert.equal(disk.get('dayframe-diary-entries-v1'), broken);
  }
  // One broken day beside whole ones is named, and a blank one is not. Never as a day without writing.
  disk.set('dayframe-diary-entries-v1', JSON.stringify({
    '2026-12-19': { content: 7 }, '2026-12-20': { content: '관찰한 글', createdAt: at, updatedAt: at }, '2026-12-28': { text: '?' }, '2026-12-29': { content: ' ' } }));
  const broken = await readyDiary();
  assert.deepEqual(broken.unreadable, ['2026-12-19', '2026-12-28']);
  const range = { from: '2026-12-20', to: '2026-12-31' };
  const missing = unreadableIn(broken.unreadable, range);
  assert.match(buildDiaryFile(selectDays(broken.map, '2026-12-20', range), '2026-12-20', 0, missing).text, /안 쓴 날이 아니라 .*읽지 못해서 .*: 2026-12-28\n/);
  assert.match(diaryAttachment(broken.map, '2026-12-20', 0, broken.unreadable).rules, /읽지 못해서 .*: 2026-12-28$/m);
  state.fail = true;
  await assert.rejects(readyDiary(), /disk/);
  assert.equal(state.writes, before);

  await t.test('moving another text survives a stop after the first diary write', async () => {
    state.fail = false;
    const { restoreDeletedDiary, moveOtherTextIntoDiary, DIARY_STORAGE_KEY } = await import('./store.ts');
    const { parseDiaryMap } = await import('./model.ts');
    const date = '2026-12-18';
    restoreDeletedDiary({ date, content: 'first', otherTexts: ['second', 'third'], promptUsed: null, createdAt: at, updatedAt: at });
    await readyDiary();
    state.limit = state.writes + 1;
    assert.equal(moveOtherTextIntoDiary(date, 'second'), true);
    await readyDiary();
    delete state.limit;
    const saved = parseDiaryMap(disk.get(DIARY_STORAGE_KEY))[date];
    assert.equal(saved.content, 'first\n\nsecond');
    assert.deepEqual(saved.otherTexts, ['third']);
  });
});

test('본문에 붙이기 lets the other text go only when all of it fits the entry', async () => {
  const { getDiaryMap, moveOtherTextIntoDiary, restoreDeletedDiary } = await import('./store.ts');
  const long = '가'.repeat(49_990), other = '다른 기기에서 쓴 긴 글의 끝';
  restoreDeletedDiary({ date: '2026-12-23', content: long, promptUsed: null, createdAt: at, updatedAt: at, otherTexts: ['짧은 글', other] });
  assert.equal(moveOtherTextIntoDiary('2026-12-23', other), false);
  assert.equal(getDiaryMap()['2026-12-23'].content, long);
  assert.deepEqual(getDiaryMap()['2026-12-23'].otherTexts, ['짧은 글', other]);
  // An open editor that has no room says so, and the text stays too.
  assert.equal(moveOtherTextIntoDiary('2026-12-23', '짧은 글', () => false), false);
  assert.deepEqual(getDiaryMap()['2026-12-23'].otherTexts, ['짧은 글', other]);
  assert.equal(moveOtherTextIntoDiary('2026-12-23', '짧은 글'), true);
  assert.equal(getDiaryMap()['2026-12-23'].content, long + '\n\n짧은 글');
  assert.deepEqual(getDiaryMap()['2026-12-23'].otherTexts, [other]);
  // A second tap before the list is redrawn adds nothing.
  assert.equal(moveOtherTextIntoDiary('2026-12-23', '짧은 글', () => assert.fail('pasted twice')), true);
  assert.equal(moveOtherTextIntoDiary('2026-12-23', '짧은 글'), true);
  assert.equal(getDiaryMap()['2026-12-23'].content, long + '\n\n짧은 글');
});

const other = { promptUsed: null, createdAt: at, updatedAt: at };

test('undoing an 에일리 diary write keeps the other device\'s text and anything typed since', async () => {
  const { getDiaryMap, restoreDeletedDiary, saveDiaryContent, writeDiary } = await import('./store.ts');
  restoreDeletedDiary({ ...other, date: '2026-12-24', content: '', otherTexts: ['다른 기기 글'] });
  const write = writeDiary('2026-12-24', '에일리 글', 'append')!;
  assert.equal(getDiaryMap()['2026-12-24'].content, '에일리 글');
  write.undo();
  assert.deepEqual([getDiaryMap()['2026-12-24']?.content, getDiaryMap()['2026-12-24']?.otherTexts], ['', ['다른 기기 글']]);
  // A day that did not exist is gone again.
  writeDiary('2026-12-25', '에일리 글', 'append')!.undo();
  assert.equal(getDiaryMap()['2026-12-25'], undefined);
  // Words typed after the write are never overwritten.
  saveDiaryContent('2026-12-26', '원래 글');
  const later = writeDiary('2026-12-26', '에일리 글', 'append')!;
  saveDiaryContent('2026-12-26', '원래 글\n\n에일리 글\n이어 쓴 글');
  later.undo();
  assert.equal(getDiaryMap()['2026-12-26'].content, '원래 글');
  assert.deepEqual(getDiaryMap()['2026-12-26'].otherTexts, ['원래 글\n\n에일리 글\n이어 쓴 글']);
});

test('에일리 덮어쓰기 keeps the earlier text as another text of that day, and undo leaves no copy', async () => {
  const { getDiaryMap, restoreDeletedDiary, writeDiary } = await import('./store.ts');
  const day = () => { const { content, otherTexts } = getDiaryMap()['2026-12-27']; return { content, otherTexts }; };
  restoreDeletedDiary({ ...other, date: '2026-12-27', content: '내가 쓴 긴 글', otherTexts: ['다른 기기 글'] });
  const write = writeDiary('2026-12-27', '새 글', 'replace')!;
  assert.deepEqual(day(), { content: '새 글', otherTexts: ['다른 기기 글', '내가 쓴 긴 글'] });
  assert.equal(write.kept, true);
  write.undo();
  assert.deepEqual(day(), { content: '내가 쓴 긴 글', otherTexts: ['다른 기기 글'] });
  // Nothing was there to keep, or nothing changed.
  assert.equal(writeDiary('2026-12-28', '새 글', 'replace')?.kept, false);
  assert.equal(writeDiary('2026-12-28', '새 글', 'replace')?.kept, false);
  assert.equal(getDiaryMap()['2026-12-28'].otherTexts, undefined);
  assert.equal(writeDiary('2026-12-28', '더', 'append')?.kept, false);
});

test('an 에일리 write that no longer fits when it is written changes nothing', async () => {
  const { getDiaryMap, restoreDeletedDiary, writeDiary } = await import('./store.ts');
  // A sync made the day longer after the proposal was checked.
  restoreDeletedDiary({ ...other, date: '2026-12-29', content: '가'.repeat(49_990) });
  const before = getDiaryMap();
  assert.equal(writeDiary('2026-12-29', '열 글자가 넘는 에일리 글', 'append'), null);
  assert.equal(getDiaryMap(), before);
});
