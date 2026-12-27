import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DayError, type DayRow, readDayData } from '../../../../../packages/shared/dayChanges.ts';
import {
  applyCleanup, buildCleanupView, cleanupBlock, cleanupFailure, type CleanupDeps, committed, duplicateLabel, lastFrameSummary,
  loadCleanupPreview, loadUndoPreview, orphanLabel, previewCleanup, previewLines, replaceHabitDaysSource, undoRefusal, usageSummary,
} from './cleanup.ts';

const calendar = {
  kinds: { '2026-12-02': 'a', '2026-12-09': 'a' }, auto: [], week: { 6: 'a' },
  custom: [{ id: 'a', label: '주말' }, { id: 'b', label: '주말'.normalize('NFD') }, { id: 'c', label: '평일' }],
};
const meta = {
  live: { days: ['a', 'c'], priority: 2 },
  shelf: { days: 'a' },
  gone: { days: ['a'] },
  lost: { days: ['old', 'rest'] },
  hiddenLink: { days: 'work' },
};
const habits = [
  { id: 'live', name: '물 마시기' }, { id: 'shelf', name: '스트레칭', archived: true },
  { id: 'lost', name: '산책' }, { id: 'hiddenLink', name: '독서', archived: true },
];
const hiddenCalendar = { ...calendar, hiddenBuiltins: ['work'] };

test('duplicate labels: NFC, trimmed, collapsed whitespace and case, IDs stay distinct', () => {
  assert.equal(duplicateLabel('  Night   Shift '), 'night shift');
  assert.equal(duplicateLabel('주말'.normalize('NFD')), duplicateLabel('주말'));
  const view = buildCleanupView(readDayData(calendar, meta), habits);
  assert.deepEqual(view.duplicateGroups, [['a', 'b']]);
  const a = view.types.find((t) => t.id === 'a')!;
  assert.deepEqual(a.duplicates, ['b']);
  assert.deepEqual(view.types.find((t) => t.id === 'c')!.duplicates, []);
});

test('usage directory counts active, archived and missing links, dates and explicit vs implicit weekdays', () => {
  const view = buildCleanupView(readDayData(calendar, meta), habits);
  const a = view.types.find((t) => t.id === 'a')!;
  assert.deepEqual(a.active.map((h) => h.id), ['live']);
  assert.deepEqual(a.archived.map((h) => h.id), ['shelf']);
  assert.deepEqual(a.missing.map((h) => h.id), ['gone']);
  assert.deepEqual(a.dates, ['2026-12-02', '2026-12-09']);
  assert.deepEqual(a.explicitWeekdays, [6]);
  assert.deepEqual(a.implicitWeekdays, []);
  const work = view.types.find((t) => t.id === 'work')!;
  assert.deepEqual(work.implicitWeekdays, [1, 2, 3, 4, 5]);
  assert.equal(usageSummary(work), '보관 습관 1개 · 월·화·수·목·금 기본');
  assert.equal(usageSummary(a), '습관 1개 · 보관 습관 1개 · 삭제된 습관 연결 1개 · 지정 날짜 2개 · 토');
  const b = view.types.find((t) => t.id === 'b')!;
  assert.equal(b.inUse, false);
  assert.equal(usageSummary(b), '연결된 항목 없음');
});

test('orphan directory lists habits pointing at inactive IDs and never rewrites them', () => {
  const data = readDayData(hiddenCalendar, meta);
  const before = JSON.stringify(data);
  const view = buildCleanupView(data, habits);
  assert.deepEqual(view.orphans.map((h) => [h.id, h.status, h.orphaned]),
    [['lost', 'active', ['old']], ['hiddenLink', 'archived', ['work']]]);
  assert.deepEqual(view.orphanIds, ['old', 'work']);
  assert.equal(orphanLabel('work'), '출근하는 날(숨김)');
  assert.equal(orphanLabel('old'), '알 수 없는 유형');
  assert.deepEqual(view.hidden.map((h) => h.id), ['work']);
  // Opening management makes zero data changes.
  assert.equal(JSON.stringify(data), before);
});

test('editor source replacement keeps untouched choices, deduplicates and keeps the stored shape', () => {
  assert.equal(replaceHabitDaysSource('a', 'a', 'c'), 'c');
  assert.deepEqual(replaceHabitDaysSource(['a', 'c', 'rest'], 'a', 'c'), ['c', 'rest']);
  assert.equal(replaceHabitDaysSource(['a', 'c'], 'a', 'c'), 'c');
  assert.deepEqual(replaceHabitDaysSource(['rest', 'a'], 'a', 'b'), ['rest', 'b']);
  const untouched = ['rest', 'c'];
  assert.equal(replaceHabitDaysSource(untouched, 'a', 'b'), untouched);
  assert.equal(replaceHabitDaysSource(undefined, 'a', 'b'), undefined);
  // A plain delete only drops the deleted ID from the open draft.
  assert.equal(replaceHabitDaysSource(['a', 'rest'], 'a'), 'rest');
  assert.equal(replaceHabitDaysSource('a', 'a'), undefined);
});

test('offline, unhydrated and missing inventory disable destructive actions', () => {
  const ok = { account: true, online: true, typesReady: true, metaReady: true, habitsReady: true };
  assert.equal(cleanupBlock(ok), null);
  assert.equal(cleanupBlock({ ...ok, online: false }), 'offline');
  assert.equal(cleanupBlock({ ...ok, account: false, online: false }), 'account');
  assert.equal(cleanupBlock({ ...ok, metaReady: false }), 'loading');
  assert.equal(cleanupBlock({ ...ok, typesReady: false }), 'loading');
  assert.equal(cleanupBlock({ ...ok, habitsReady: false }), 'habits');
});

const rowsOf = (revision = 1): DayRow[] => [{ revision, payload: calendar }, { revision, payload: meta }, undefined];

function fakeDeps(overrides: Partial<CleanupDeps> = {}) {
  const calls = { refresh: 0, save: 0 };
  const deps: CleanupDeps = {
    refresh: async () => { calls.refresh++; },
    rows: () => rowsOf(),
    habits: async () => habits,
    save: async () => { calls.save++; return true; },
    ...overrides,
  };
  return { deps, calls };
}

test('preview runs the shared transaction without saving and lists exact effects', async () => {
  const { deps, calls } = fakeDeps();
  const outcome = await loadCleanupPreview(deps, [{ source: 'a', target: 'c' }]);
  assert.ok(outcome.ok);
  assert.equal(calls.save, 0);
  assert.equal(calls.refresh, 1);
  assert.deepEqual(outcome.value.revisions, [1, 1, 0]);
  const lines = previewLines(outcome.value.results);
  assert.equal(lines[0], '‘주말’ → ‘평일’');
  assert.ok(lines.includes('습관 1개: 물 마시기'));
  assert.ok(lines.includes('보관한 습관 1개: 스트레칭'));
  assert.ok(lines.includes('삭제된 습관 연결 1개도 함께 옮겨요.'));
  assert.ok(lines.includes('지정 날짜 2개: 12월 2일, 12월 9일'));
  assert.ok(lines.includes('기본 요일: 토'));
  // Same rows → same preview: reproducible from the same revisions.
  assert.deepEqual(previewCleanup(rowsOf(), habits, [{ source: 'a', target: 'c' }]).results, outcome.value.results);
});

test('in-use deletion is refused and leads to merge selection', async () => {
  const { deps } = fakeDeps();
  const outcome = await loadCleanupPreview(deps, [{ source: 'a' }]);
  assert.deepEqual(outcome, { ok: false, failure: 'inUse' });
  assert.ok((await loadCleanupPreview(deps, [{ source: 'b' }])).ok);
});

test('offline refusal: a failed refresh never previews or saves', async () => {
  const { deps, calls } = fakeDeps({ refresh: async () => { throw new TypeError('Network request failed'); } });
  assert.deepEqual(await loadCleanupPreview(deps, [{ source: 'b' }]), { ok: false, failure: 'network' });
  assert.deepEqual(await loadUndoPreview(deps), { ok: false, failure: 'network' });
  assert.equal(calls.save, 0);
  const unsynced = fakeDeps({ rows: () => { throw new Error('Unsynced edit'); } });
  assert.deepEqual(await loadCleanupPreview(unsynced.deps, [{ source: 'b' }]), { ok: false, failure: 'unsynced' });
});

test('stale refusal refreshes once and requires a fresh preview; committed saves are never replayed', async () => {
  for (const message of ['Stale', 'Changed preview', 'Save failed']) {
    const { deps, calls } = fakeDeps({ save: async () => { calls.save++; throw new Error(message); } });
    const prepared = await loadCleanupPreview(deps, [{ source: 'a', target: 'c' }]);
    assert.ok(prepared.ok);
    assert.deepEqual(await applyCleanup(deps, prepared.value), { ok: false, failure: 'stale' });
    assert.equal(calls.save, 1);
    assert.equal(calls.refresh, 2);
  }
  // Saved on the server but the follow-up pull failed: report pending, do not save again.
  const pending = fakeDeps({ save: async () => { pending.calls.save++; return false; } });
  const prepared = await loadCleanupPreview(pending.deps, [{ source: 'a', target: 'c' }]);
  assert.ok(prepared.ok);
  assert.deepEqual(await applyCleanup(pending.deps, prepared.value), { ok: true, value: false });
  assert.equal(pending.calls.save, 1);
});

test('the save request carries the previewed revisions, data and results', async () => {
  let seen: unknown;
  const { deps } = fakeDeps({ save: async (_habits, request) => { seen = request; return true; } });
  const prepared = await loadCleanupPreview(deps, [{ source: 'a', target: 'c' }]);
  assert.ok(prepared.ok);
  await applyCleanup(deps, prepared.value);
  assert.deepEqual(seen, {
    changes: [{ source: 'a', target: 'c' }], preview: prepared.value.preview,
    revisions: [1, 1, 0], results: prepared.value.results,
  });
});

test('undo previews the latest frame and pins all three revisions', async () => {
  const { deps: first } = fakeDeps();
  const merged = await loadCleanupPreview(first, [{ source: 'b', target: 'c' }]);
  assert.ok(merged.ok);
  // Commit as the server would, then undo from those rows.
  const { dayTransaction } = await import('../../../../../packages/shared/dayChanges.ts');
  const saved = dayTransaction(rowsOf(), habits, [{ source: 'b', target: 'c' }]).updates
    .map((u) => ({ revision: u.revision + 1, payload: JSON.parse(JSON.stringify(u.value)) }));
  assert.equal(lastFrameSummary(saved[2].payload), `‘${'주말'.normalize('NFD')}’ → ‘평일’`);
  let seen: unknown;
  const { deps } = fakeDeps({ rows: () => saved, save: async (_h, request) => { seen = request; return true; } });
  const undo = await loadUndoPreview(deps);
  assert.ok(undo.ok);
  assert.equal(undo.value.results[0].source, 'b');
  await applyCleanup(deps, undo.value);
  assert.deepEqual(seen, { undoRevision: 1, revisions: [2, 2, 1] });
  assert.equal(lastFrameSummary(null), null);
  assert.equal(lastFrameSummary({ version: 1, frames: [{ before: null, changes: [] }] }), null);
});

test('refusal messages map to fixed reasons', () => {
  assert.equal(cleanupFailure(new Error('Sync required')), 'sync');
  assert.equal(cleanupFailure(new DayError('Habit removed.')), 'replay');
  assert.equal(cleanupFailure(new DayError('Assignments changed. Do not overwrite.')), 'replay');
  assert.equal(cleanupFailure(new DayError('No previous day types.')), 'empty');
  assert.equal(cleanupFailure(new DayError('Unsupported day or habit record. Do not overwrite.')), 'invalid');
  assert.equal(cleanupFailure('boom'), 'network');
});

test('a habit deleted after the preview changes the results, so the save is refused for a fresh preview', async () => {
  const { dayTransaction, equalData } = await import('../../../../../packages/shared/dayChanges.ts');
  let inventory = habits;
  let commits = 0;
  // Mirrors saveDays(): recompute from the same rows with the inventory it is given, compare to the preview.
  const save: CleanupDeps['save'] = async (list, request) => {
    if (!('changes' in request)) throw new Error('unexpected undo');
    const { results } = dayTransaction(rowsOf(), list, request.changes);
    if (!equalData(results, request.results)) throw new Error('Changed preview');
    commits++;
    return true;
  };
  const { deps, calls } = fakeDeps({ habits: async () => inventory, save });
  const prepared = await loadCleanupPreview(deps, [{ source: 'a', target: 'c' }]);
  assert.ok(prepared.ok);
  inventory = habits.filter((h) => h.id !== 'live');
  assert.deepEqual(await applyCleanup(deps, prepared.value), { ok: false, failure: 'stale' });
  assert.equal(commits, 0);
  assert.equal(calls.refresh, 2);
  const again = await loadCleanupPreview(deps, [{ source: 'a', target: 'c' }]);
  assert.ok(again.ok);
  assert.deepEqual(await applyCleanup(deps, again.value), { ok: true, value: true });
  assert.equal(commits, 1);
});

test('before the habit list loads, unmatched links count as unknown habits, not missing ones', () => {
  const view = buildCleanupView(readDayData(calendar, meta), [], false);
  const a = view.types.find((t) => t.id === 'a')!;
  assert.deepEqual(a.missing, []);
  assert.deepEqual(a.active.map((h) => [h.id, h.name]), [['live', null], ['shelf', null], ['gone', null]]);
});

test('the RPC conflict (HTTP 409) and a vanished source or target are stale, not network failures', async () => {
  assert.equal(cleanupFailure(new Error('Account save failed (409)')), 'stale');
  assert.equal(cleanupFailure(new Error('Account save failed (500)')), 'network');
  assert.equal(cleanupFailure(new DayError('Use active IDs and a surviving target.')), 'stale');
  const { deps } = fakeDeps({ save: async () => { throw new Error('Account save failed (409)'); } });
  const prepared = await loadCleanupPreview(deps, [{ source: 'a', target: 'c' }]);
  assert.ok(prepared.ok);
  assert.deepEqual(await applyCleanup(deps, prepared.value), { ok: false, failure: 'stale' });
  // Another device already merged the source away: the preview itself is stale.
  const { dayTransaction } = await import('../../../../../packages/shared/dayChanges.ts');
  const merged = dayTransaction(rowsOf(), habits, [{ source: 'a', target: 'c' }]).updates
    .map((u) => ({ revision: u.revision + 1, payload: JSON.parse(JSON.stringify(u.value)) }));
  const gone = fakeDeps({ rows: () => merged });
  assert.deepEqual(await loadCleanupPreview(gone.deps, [{ source: 'a', target: 'b' }]), { ok: false, failure: 'stale' });
});

test('a lost response after the server committed is reported as success, never resent', async () => {
  const { dayTransaction } = await import('../../../../../packages/shared/dayChanges.ts');
  let rows = rowsOf();
  let saves = 0;
  const server = (changes: Parameters<typeof dayTransaction>[2]) => {
    rows = dayTransaction(rows, habits, changes).updates
      .map((u) => ({ revision: u.revision + 1, payload: JSON.parse(JSON.stringify(u.value)) }));
  };
  const { deps, calls } = fakeDeps({
    rows: () => rows,
    // The server commits, then the response is dropped.
    save: async (_h, request) => {
      saves++;
      server('changes' in request ? request.changes : 'undo');
      throw new TypeError('Network request failed');
    },
  });
  const prepared = await loadCleanupPreview(deps, [{ source: 'a', target: 'c' }]);
  assert.ok(prepared.ok);
  assert.deepEqual(await applyCleanup(deps, prepared.value), { ok: true, value: true });
  assert.equal(saves, 1);
  assert.equal(calls.refresh, 2);
  const undo = await loadUndoPreview(deps);
  assert.ok(undo.ok);
  assert.deepEqual(await applyCleanup(deps, undo.value), { ok: true, value: true });
  assert.equal(saves, 2);
  // Nothing committed: the drop stays a network failure. Someone else's transaction is not mistaken for ours.
  const before = rowsOf();
  const other = dayTransaction(before, habits, [{ source: 'b', target: 'c' }]).updates
    .map((u) => ({ revision: u.revision + 1, payload: JSON.parse(JSON.stringify(u.value)) }));
  const mine = previewCleanup(before, habits, [{ source: 'a', target: 'c' }]);
  assert.equal(committed(mine, other), false);
  assert.equal(committed(mine, before), false);
  const lost = fakeDeps({ save: async () => { throw new TypeError('Network request failed'); } });
  const again = await loadCleanupPreview(lost.deps, [{ source: 'a', target: 'c' }]);
  assert.ok(again.ok);
  assert.deepEqual(await applyCleanup(lost.deps, again.value), { ok: false, failure: 'network' });
});

test('an undo refused for good is detected locally; undecidable states stay enabled', async () => {
  const { dayTransaction } = await import('../../../../../packages/shared/dayChanges.ts');
  const saved = dayTransaction(rowsOf(), habits, [{ source: 'a', target: 'c' }]).updates
    .map((u) => ({ revision: u.revision + 1, payload: JSON.parse(JSON.stringify(u.value)) }));
  assert.equal(undoRefusal(() => saved), null);
  const removed = saved.map((row, i) => (i === 1 ? { ...row, payload: { ...(row.payload as object), live: undefined } } : row));
  delete (removed[1].payload as Record<string, unknown>).live;
  assert.equal(undoRefusal(() => removed), 'replay');
  assert.equal(undoRefusal(() => { throw new Error('Unsynced edit'); }), null);
  assert.equal(undoRefusal(() => rowsOf()), null);
});
