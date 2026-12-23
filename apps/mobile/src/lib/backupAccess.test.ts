import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backupPages, prepareInsert } from './backupAccess.ts';

test('manual backups read past the ordinary 5,000-row cache limit', async () => {
  const data = Array.from({ length: 5123 }, (_, index) => index);
  const rows = await backupPages(async (offset, limit) => ({
    items: data.slice(offset, offset + limit),
    nextOffset: offset + limit < data.length ? offset + limit : null,
  }));
  assert.deepEqual(rows, data);
});

test('manual backups reject skipped or repeating pages and do not emit an incomplete result', async () => {
  for (const nextOffset of [0, 2, -1]) {
    await assert.rejects(backupPages(async () => ({ items: [42], nextOffset })), /Invalid backup page/);
  }
  await assert.rejects(backupPages(async () => ({ items: [], nextOffset: 1 })), /Invalid backup page/);
  await assert.rejects(backupPages(async () => null as never), { status: 502 });
  await assert.rejects(backupPages(async (offset) => {
    if (offset > 0) throw new Error('Session changed');
    return { items: [42], nextOffset: 1 };
  }), /Session changed/);
});

test('insert-only transfers preserve original IDs and use a strict column and table allowlist', () => {
  const row = { id: 'project-a', user_id: 'account', created_at: '2026-12-12T00:00:00Z', name: 'Books', position: 1 };
  const extra = { ...row, access_token: 'excluded', metadata: { session: 'excluded' } };
  assert.deepEqual(prepareInsert('account', 'projects', extra), [row]);
  for (const name of ['task_completions', 'users', 'projects?on_conflict=id', '__proto__']) {
    assert.throws(() => prepareInsert('account', name as 'projects', row), /Invalid batch/);
  }
  assert.throws(() => prepareInsert('other-account', 'projects', row), /Wrong owner/);
  assert.throws(() => prepareInsert('account', 'projects', [row, { ...row, user_id: 'other' }]), /Wrong owner/);
  assert.throws(() => prepareInsert('account', 'projects', []), /Invalid batch/);
  const batch = Array.from({ length: 50 }, (_, i) => ({ ...row, id: 'p-' + i }));
  assert.deepEqual(prepareInsert('account', 'projects', batch), batch);
  assert.throws(() => prepareInsert('account', 'projects', [...batch, row]), /Invalid batch/);
});

test('a completed row uses one insert with the original timestamp and a live timer cannot be imported', () => {
  const session = {
    id: 'session', user_id: 'account', created_at: '2026-12-12T00:00:00Z', task_id: null, habit_id: null,
    started_at: '2026-12-12T00:00:00Z', ended_at: '2026-12-12T00:25:00Z', planned_seconds: 1500, status: 'completed' as const,
  };
  assert.deepEqual(prepareInsert('account', 'focus_sessions', session), [session]);
  assert.throws(() => prepareInsert('account', 'focus_sessions', { ...session, status: 'running', ended_at: null }), /Invalid row/);
});

test('raw backup inserts canonicalize only the reserved name', () => {
  const row = { id: 'tag', user_id: 'account', created_at: '2026-12-12T00:00:00Z', name: '\t__DF_CHECKONLY\u00a0' };
  assert.equal(prepareInsert('account', 'tags', row)[0].name, '__df_checkonly');
  assert.equal(prepareInsert('account', 'tags', { ...row, name: 'Books' })[0].name, 'Books');
});
