import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import { dayLines } from '../../../../../packages/shared/resolutionLines.ts';
import type { Commitment, Entry, Practice } from '../growth/model.ts';

// Invented text only. The stores are the real ones over a small in-memory disk.
const storage = `
  export const disk = new Map();
  export const books = { bucket: { revision: 0, base: { wishes: [], deletedIds: [] }, blocked: [], imported: [] }, growth: new Map(), skin: new Map(), fail: false };
  const access = name => async (owner, change) => {
    await null;
    if (books.fail) throw new Error('disk');
    if (change) books[name] = change(books[name]);
    return books[name];
  };
  export const accessBucket = access('bucket'), accessGrowth = access('growth'), accessSkin = access('skin');
  export const recordStorage = { getItem: async key => disk.get(key) ?? null, getWhole: async key => disk.get(key) ?? null, setItem: async (key, value) => { if (disk.full) throw new Error('full'); disk.set(key, value); } };
  export const onRecordChange = () => {};
`;
const mocks = new Map([
  ['@/lib/toast', 'export const warnLocalWrite = () => {}; export const showToast = () => {};'],
  ['@/lib/ids', 'export const uuid = () => "id-" + Math.random();'],
  ['@/data/client', 'export const account = { id: "A" }; export const claimedAccountId = () => account.id;'],
  ['@/features/sync/storage', storage],
]);
const url = (code: string) => 'data:text/javascript,' + encodeURIComponent(code);

test('one approved change lands on the item it was shown for, and 실행 취소 puts it back', async t => {
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const mock = mocks.get(specifier);
    if (mock) return { shortCircuit: true, url: url(mock) };
    if (specifier.startsWith('@/')) return next(new URL('../../' + specifier.slice(2) + '.ts', import.meta.url).href, context);
    if (/^\.\.?\//.test(specifier) && !specifier.endsWith('.ts') && context.parentURL?.includes('/src/')) return next(specifier + '.ts', context);
    return next(specifier, context);
  } });
  t.after(() => hooks.deregister());
  const { applyWriting } = await import('./writingRuntime.ts');
  const { books, disk } = await import('@/features/sync/storage' as string);
  const { account } = await import('@/data/client' as string);
  const { currentList } = await import('../bucket/state.ts');
  const { current } = await import('../growth/state.ts');
  const { checksOf } = await import('../skin/state.ts');
  const { undoBatch } = await import('../habitSteps/assistant.ts');
  const { createMistake, getMistakeStore } = await import('../diary/store.ts');
  const { addInsight, insights, removeInsight, resolutionLines, resolutionSelection, restoreInsight, saveLine, setResolution, updateInsights } = await import('../insights/store.ts');
  const today = '2026-12-23';
  type Op = Parameters<typeof applyWriting>[1];
  const apply = async (op: Op) => {
    const undo = await applyWriting('A', op, today);
    assert.ok(typeof undo === 'function', op.kind + ' ' + undo);
    return undo;
  };
  const wishes = () => currentList(books.bucket).wishes;
  const items = (key: string) => current(books.growth.get(key)).items;

  const w1 = { id: 'w1', title: '바다 보기', done: false, alternatives: ['동해 보기'] }, w2 = { id: 'w2', title: '별 보기', done: false };
  books.bucket = { ...books.bucket, base: { wishes: [w1, w2], deletedIds: [] } };
  let undo = await apply({ kind: 'update_wish', before: w1, after: { ...w1, title: '겨울 바다', done: true } });
  assert.deepEqual(wishes()[0], { ...w1, title: '겨울 바다', done: true });
  // The wish changed since the card was made.
  await assert.rejects(() => applyWriting('A', { kind: 'delete_wish', before: w1 }, today));
  await undo();
  assert.deepEqual(wishes(), [w1, w2]);
  undo = await apply({ kind: 'reorder_wishes', ids: ['w2', 'w1'] });
  assert.equal(wishes()[0].id, 'w2');
  await undo();
  assert.equal(wishes()[0].id, 'w1');
  const add: Op = { kind: 'add_wish', wish: { id: 'w3', title: '눈사람' } };
  await apply(add);
  await assert.rejects(() => applyWriting('A', add, today));
  assert.equal(await applyWriting('A', { kind: 'delete_wish', before: w1 }, today), 'permanent');
  assert.deepEqual([wishes().map(wish => wish.id), currentList(books.bucket).deletedIds], [['w3', 'w2'], ['w1']]);

  const practices = 'dayframe-practices-v1';
  const p: Practice = { id: 'p', kind: 'practice', name: '기타', pinned: true, createdAt: 1, updatedAt: 1 }, q: Practice = { ...p, id: 'q', name: '그림' };
  await apply({ kind: 'add_practice', after: p });
  undo = await apply({ kind: 'add_practice', after: q });
  assert.deepEqual(items(practices).map(item => item.kind === 'practice' && !!item.pinned), [false, true]);
  await undo();
  assert.deepEqual(items(practices).map(item => [item.id, item.kind === 'practice' && item.pinned]), [['p', true]]);
  const pledge: Commitment = { id: '00000000-0000-4000-8000-000000000001', kind: 'week', week: '2026-12-21', practiceId: 'p', text: '매일 십 분', createdAt: 1, updatedAt: 1 };
  await apply({ kind: 'set_practice_pledge', after: pledge });
  // Another first day of the week, the same days.
  await assert.rejects(() => applyWriting('A', { kind: 'set_practice_pledge', after: { ...pledge, id: pledge.id.replace('1', '2'), week: '2026-12-20' } }, today));
  assert.equal(await applyWriting('A', { kind: 'delete_practice_pledge', before: pledge, other: [] }, today), 'permanent');
  assert.equal(items('dayframe-practice-weeks-v1/2026-12-21').length, 0);

  // A version from another phone came after the card: it is not erased unseen.
  const log: Entry = { id: '00000000-0000-4000-8000-000000000003', kind: 'entry', day: today, practiceId: 'p', did: '코드 연습', createdAt: 1, updatedAt: 5 };
  const late: Entry = { ...log, did: '다른 폰에서 길게 쓴 글', updatedAt: 4 }, days = 'dayframe-practice-days-v1/' + today;
  books.growth = new Map(books.growth).set(days, { revision: 2, base: { version: 1, items: [log], deletedIds: [], copies: [late] } });
  await assert.rejects(() => applyWriting('A', { kind: 'delete_practice_log', before: log, other: [] }, today));
  assert.deepEqual(current(books.growth.get(days)).copies, [late]);
  assert.equal(await applyWriting('A', { kind: 'delete_practice_log', before: log, other: [late] }, today), 'permanent');

  // A habit feeds one 연습. The second cannot take it, whether new or by an edit, and 실행 취소 cannot take it back either.
  const link = { kind: 'habit' as const, id: 'h1', since: 1 }, linked = { ...p, id: 'l', pinned: undefined, name: '피아노', link };
  undo = await apply({ kind: 'add_practice', after: linked });
  await assert.rejects(() => applyWriting('A', { kind: 'add_practice', after: { ...linked, id: 'm', name: '그림' } }, today));
  const live = items(practices).find(item => item.id === 'p') as Practice;
  await assert.rejects(() => applyWriting('A', { kind: 'update_practice', before: live, after: { ...live, link, updatedAt: live.updatedAt + 1 } }, today));
  const freed = { ...linked, link: undefined, updatedAt: 2 }, held = items(practices).find(item => item.id === 'l') as Practice;
  const back = await apply({ kind: 'update_practice', before: held, after: freed });
  await apply({ kind: 'update_practice', before: live, after: { ...live, link, updatedAt: live.updatedAt + 1 } });
  await assert.rejects(async () => back());

  undo = await apply({ kind: 'check_skin', date: today, step: '0:am', checked: true });
  await apply({ kind: 'check_skin', date: today, step: '0:am', checked: true });
  assert.deepEqual(checksOf(books.skin, today).checked, ['0:am']);
  await undo();
  assert.deepEqual(checksOf(books.skin, today).checked, []);
  assert.equal(await applyWriting('A', { kind: 'check_skin', date: '2026-12-22', step: '0:am', checked: true }, today), null);

  const id = createMistake(today, '우산을 두고 옴')!;
  undo = await apply({ kind: 'set_week_commitment', week: '2026-12-26', before: '', text: '나가기 전에 확인' });
  assert.equal(await applyWriting('A', { kind: 'set_week_commitment', week: '2026-12-26', before: '', text: '다른 다짐' }, today), null);
  assert.equal(getMistakeStore().reviews['2026-12-26'].weeklyCommitment, '나가기 전에 확인');
  await undo();
  assert.equal(getMistakeStore().reviews['2026-12-26']?.weeklyCommitment, undefined);
  await apply({ kind: 'link_mistake_task', id, task: 't1' });
  assert.equal(await applyWriting('A', { kind: 'link_mistake_task', id, before: 't9', task: 't2' }, today), null);
  assert.equal(getMistakeStore().entries[0].taskId, 't1');

  // Another change came in between: 실행 취소 did nothing and says so.
  undo = await apply({ kind: 'set_week_commitment', week: '2026-12-26', before: '', text: '새 다짐' });
  createMistake(today, '방금 적은 실수');
  assert.equal(await undoBatch([undo]), false);
  assert.equal(getMistakeStore().reviews['2026-12-26'].weeklyCommitment, '새 다짐');
  assert.equal(getMistakeStore().entries.length, 2);

  const resolve = addInsight('resolve', '일찍 자기')!;
  undo = await apply({ kind: 'choose_resolution', id: resolve.id, expected: null });
  assert.equal(await applyWriting('A', { kind: 'clear_resolution', id: null, expected: null }, today), null);
  assert.equal(resolutionSelection.get()?.id, resolve.id);
  await undo();
  assert.equal(resolutionSelection.get()?.id, null);

  const item = { ...resolve, id: 'captured', text: '천천히 가도 된다', moment: '버스에서' };
  undo = await apply({ kind: 'capture_insight', item });
  assert.equal(insights.get().at(-1)?.moment, '버스에서');
  await undo();
  assert.equal(insights.get().some(row => row.id === 'captured'), false);
  undo = await apply({ kind: 'capture_insight', item });
  updateInsights([{ id: 'captured', meaning: '덧붙인 글' }]);
  assert.throws(() => undo());
  assert.equal(insights.get().at(-1)?.meaning, '덧붙인 글');

  const writing = { resolutionId: resolve.id, situation: '늦게 누웠을', action: '불부터 껐다', kept: true }, about = { id: resolve.id, kind: 'resolve' as const, text: '일찍 자기' };
  const now = () => dayLines(resolutionLines.get()[today]), actions = () => now().map(line => line.action).sort();
  // No 다짐 is chosen by now: nothing may be written under one that no screen would show.
  assert.equal(await applyWriting('A', { kind: 'set_resolution_line', date: today, about, writing }, today), null);
  setResolution(resolve.id, resolutionSelection.get());
  undo = await apply({ kind: 'set_resolution_line', date: today, about, writing });
  assert.deepEqual(actions(), ['불부터 껐다']);
  // Shown for a day that was empty then.
  assert.equal(await applyWriting('A', { kind: 'set_resolution_line', date: today, about, writing }, today), null);
  await undo();
  assert.deepEqual(actions(), []);
  // Another one was chosen while the card waited, or this one was deleted.
  const other = addInsight('resolve', '물 마시기')!;
  setResolution(other.id, resolutionSelection.get());
  assert.equal(await applyWriting('A', { kind: 'set_resolution_line', date: today, about, writing }, today), null);
  setResolution(resolve.id, resolutionSelection.get());
  removeInsight(resolve.id);
  assert.equal(await applyWriting('A', { kind: 'set_resolution_line', date: today, about, writing }, today), null);
  assert.deepEqual(actions(), []);
  restoreInsight(resolve);

  await saveLine(today, null, writing);
  const shown = now()[0], edit: Op = { kind: 'set_resolution_line', date: today, before: shown, about, writing: { ...writing, action: '카드의 글' } };
  // The same ID says something else by now, became a 깨달음 or is gone: no new line under it, and no change either.
  for (const change of [() => updateInsights([{ id: resolve.id, text: '늦게 자기' }]), () => updateInsights([{ id: resolve.id, kind: 'insight' }]), () => removeInsight(resolve.id)]) {
    change();
    assert.equal(await applyWriting('A', edit, today), null);
    // Nor by a card that named none: missing on both sides is no match.
    assert.equal(await applyWriting('A', { ...edit, about: null }, today), null);
    assert.equal(await applyWriting('A', { ...edit, date: '2026-12-22', before: undefined }, today), null);
    removeInsight(resolve.id);
    restoreInsight(resolve);
  }
  // A full disk is no stale card: it rejects, nothing shows as written, and the same card works afterwards.
  disk.full = true;
  await assert.rejects(() => applyWriting('A', edit, today), /full/);
  await assert.rejects(() => applyWriting('A', { kind: 'capture_insight', item: { ...item, id: 'unkept' } }, today), /full/);
  disk.full = false;
  assert.deepEqual([actions(), insights.get().some(row => row.id === 'unkept')], [['불부터 껐다'], false]);
  await (await apply(edit))();
  assert.deepEqual(actions(), ['불부터 껐다']);
  await saveLine(today, now()[0], { ...writing, action: '고친 글' });
  assert.equal(await applyWriting('A', { kind: 'set_resolution_line', date: today, before: shown, about, writing: { ...writing, action: '' } }, today), null);
  undo = await apply({ kind: 'delete_resolution_line', date: today, before: now()[0], about, writing: { ...writing, situation: '', action: '' } });
  assert.deepEqual(actions(), []);
  // 실행 취소 puts it back beside what was written since, and works once.
  await saveLine(today, null, { ...writing, action: '새로 적은 글' });
  await undo();
  assert.deepEqual(actions(), ['고친 글', '새로 적은 글']);
  await assert.rejects(async () => undo());
  assert.equal(await applyWriting('A', { kind: 'set_resolution_line', date: '2026-12-24', about, writing }, today), null);

  // A failed disk is reported, and another account gets nothing, neither the change nor its 실행 취소.
  books.fail = true;
  await assert.rejects(() => applyWriting('A', { kind: 'add_wish', wish: { id: 'w4', title: '연날리기' } }, today));
  books.fail = false;
  undo = await apply({ kind: 'update_wish', before: w2, after: { ...w2, done: true } });
  account.id = 'B';
  assert.equal(await applyWriting('A', { kind: 'delete_wish', before: w2 }, today), null);
  assert.throws(() => undo());
  assert.equal(wishes().find(wish => wish.id === 'w2')?.done, true);
});
