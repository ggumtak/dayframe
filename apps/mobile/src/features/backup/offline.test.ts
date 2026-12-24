import { restoreHistory, serializePersistedClient } from '../../data/persistTrim.ts';
import { dehydrate, hydrate, QueryClient } from '@tanstack/react-query';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { availableHistory, trackHabitHistory } from '../../data/habitHistory.ts';
import { keys } from '../../data/keys.ts';
import type { HabitLog, Task, TaskCompletion } from '../../lib/shared.ts';
import { decodeBackup, encodeBackup } from './streamFormat.ts';
import { insertMissing } from './serverRestore.ts';
import { buildBackup, parseBackup, planRestore, type BackupServerData } from './format.ts';
import { additions, applyKindMetadata, cachedData, countRows, emptyData, mergeSnapshots } from './offlineData.ts';
import { type CompletionArchive, historyKey, transferKey, withArchivedDay } from './offlineHistory.ts';
import { createOfflineStore } from './offlineStore.ts';

const owner = 'synthetic-a';
const stamp = '2026-12-12T01:00:00.000Z';
const base = { user_id: owner, created_at: stamp };
const task = (id: string, fields: Partial<Task> = {}): Task => ({
  ...base, id, title: '합성 일정 ' + id, project_id: 'p', section_id: 's', parent_task_id: null, notes: null,
  priority: 3, position: 0, due_at: null, all_day: false, timezone: 'Asia/Seoul', recurrence_rule: null,
  recurrence_mode: 'schedule', recurrence_anchor_at: null, recurrence_local_time: null, occurrence_at: null,
  duration_minutes: null, completed_at: null, updated_at: stamp, ...fields,
});
const finished = task('done', { completed_at: stamp });
const repeat = task('repeat', { recurrence_rule: 'FREQ=DAILY', due_at: '2026-12-13T00:00:00Z' });
const recurrence: TaskCompletion = { task: repeat, completed_at: stamp, occurrence_due_at: '2026-12-12T00:00:00Z' };
const rows: BackupServerData = {
  profile: { id: owner, timezone: 'UTC', new_task_date: 'today', display_name: null, created_at: stamp },
  projects: [{ ...base, id: 'p', name: '첫 목록', position: 0 }],
  sections: [{ ...base, id: 's', name: '첫 섹션', project_id: 'p', position: 0 }],
  tags: [{ ...base, id: 'tag', name: '건강' }],
  tasks: [task('t'), repeat, finished],
  task_tags: [{ user_id: owner, task_id: 't', tag_id: 'tag' }],
  task_completions: [{ task: finished, completed_at: stamp, occurrence_due_at: null }, recurrence],
  habits: [{ ...base, id: 'h', name: '걷기', cadence: 'daily', target_count: 2, timezone: 'Asia/Seoul',
    start_date: '2025-01-01', archived_at: null }],
  habit_logs: [{ ...base, habit_id: 'h', log_date: '2025-01-03', status: 'completed', count: 2 }],
  focus_sessions: [{ ...base, id: 'f', habit_id: 'h', task_id: null, planned_seconds: 300, status: 'completed',
    started_at: '2025-01-03T15:00:00Z', ended_at: '2025-01-03T15:05:00Z' }],
};

function memory() {
  const storage = new Map<string, string>();
  return {
    storage, afterWrite: (_key: string) => {},
    async getItem(k: string) { return storage.get(k) ?? null; },
    async setItem(k: string, raw: string) { storage.set(k, raw); this.afterWrite(k); },
    async multiRemove(keys: readonly string[]) { for (const k of keys) storage.delete(k); },
  };
}

function device(disk = memory(), claimed: () => string | null = () => owner) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  return { ...createOfflineStore(disk, client, claimed), client, disk };
}

test('offline cache → validated file → fresh authenticated cache → restart, without network reads or queued writes', async () => {
  const source = device();
  const c = source.client;
  c.setQueryData(keys.me, rows.profile);
  c.setQueryData(keys.projects, rows.projects);
  c.setQueryData(keys.sections, rows.sections);
  c.setQueryData(keys.tags, rows.tags);
  c.setQueryData(keys.tasks, [task('t', { user_id: '' }), repeat]); // An optimistic local edit.
  c.setQueryData(keys.taskTags, rows.task_tags);
  c.setQueryData(keys.completedTasks, [finished]);
  c.setQueryData(keys.completedSubtasks('some-parent'), [finished]);
  c.setQueryData(keys.doneOn('2026-12-12', 4), rows.task_completions);
  c.setQueryData(keys.doneOn('2026-12-11', 4), rows.task_completions);
  c.setQueryData(keys.habits, rows.habits);
  c.setQueryData(keys.habitLogs('h'), rows.habit_logs);
  c.setQueryData(keys.recentHabitLogs('h', 30), rows.habit_logs);
  c.setQueryData(keys.focus, [...rows.focus_sessions, { ...rows.focus_sessions[0], id: 'timer', status: 'running' }]);
  c.setQueryData(keys.connections, [{ id: 'private' }]);
  const snapshot = await source.offlineSnapshot(owner);
  assert.deepEqual(snapshot, rows);
  const file = buildBackup(snapshot, {}, { version: 'test', update: 'test' }, new Date(stamp));
  const parsed = parseBackup(JSON.stringify(file));
  assert.ok(parsed.ok);
  const target = device();
  assert.deepEqual(await target.stageOffline(owner, parsed.backup.server), { added: countRows(rows), skipped: 0 });
  assert.deepEqual(await target.stageOffline(owner, rows), { added: 0, skipped: countRows(rows) });
  const restarted = device(target.disk);
  await restarted.hydrateTransfer(owner);
  const restored = restarted.client;
  assert.deepEqual(restored.getQueryData(keys.tasks), [task('t'), repeat].map(t => ({ ...t, kind: 'focus' })));
  assert.deepEqual(restored.getQueryData(keys.completedTasks), [{ ...finished, kind: 'focus' }]);
  assert.deepEqual(restored.getQueryData<CompletionArchive>(historyKey)?.rows, rows.task_completions);
  assert.deepEqual(restored.getQueryData(keys.habitLogs('h')), rows.habit_logs);
  assert.deepEqual(restored.getQueryData(keys.focus), rows.focus_sessions);
  assert.deepEqual(restored.getQueryData(keys.projects), rows.projects);
  assert.deepEqual(restored.getQueryData(keys.sections), rows.sections);
  assert.deepEqual(restored.getQueryData(keys.taskTags), rows.task_tags);
  assert.equal(restored.getQueryData(keys.me), undefined);
  assert.equal(restored.isFetching(), 0);
  assert.equal(restored.getMutationCache().getAll().length, 0);
  assert.deepEqual(await restarted.offlineSnapshot(owner), rows);
});

test('existing rows win including completion state, same-name references, tag links, and habit-day conflicts', async () => {
  const current = {
    ...rows, projects: [{ ...rows.projects[0], id: 'other' }],
    sections: [{ ...rows.sections[0], id: 'section', project_id: 'other' }],
    tags: [{ ...rows.tags[0], id: 'tag2' }], task_tags: [],
    tasks: [task('done', { title: '다시 연 일' })],
    habit_logs: [{ ...rows.habit_logs[0], count: 1 }],
  };
  const merged = mergeSnapshots(current, rows);
  assert.equal(merged.projects.length, 1);
  assert.equal(merged.sections.length, 1);
  assert.equal(merged.tasks[1].project_id, 'other');
  assert.equal(merged.tasks[1].section_id, 'section');
  assert.equal(merged.task_tags[0].tag_id, 'tag2');
  assert.deepEqual(merged.tasks[0], current.tasks[0]);
  assert.equal(merged.habit_logs[0].count, 1);
  assert.equal(countRows(additions(merged, rows)), 0);
});

test('unauthenticated, changed, mismatched and mixed accounts cannot read or commit data', async () => {
  let loggedIn: string | null = null;
  const target = device(memory(), () => loggedIn);
  await assert.rejects(target.stageOffline(owner, rows));
  loggedIn = owner;
  await assert.rejects(target.stageOffline(owner, { ...rows, tasks: [task('x', { user_id: '' })] }));
  await assert.rejects(target.stageOffline(owner, { ...rows, task_completions: [
    { ...recurrence, task: task('foreign', { user_id: 'synthetic-b' }) },
  ] }));
  target.disk.afterWrite = () => { loggedIn = 'synthetic-b'; };
  await assert.rejects(target.stageOffline(owner, rows));
  assert.equal(await target.disk.getItem(transferKey(owner)), null);
  assert.equal(target.client.getQueryData(keys.tasks), undefined);
  await assert.rejects(target.hydrateTransfer(owner));
  assert.equal(await target.pendingRestore('synthetic-b'), null);
  target.disk.afterWrite = () => {};
  loggedIn = owner;
  await target.stageOffline(owner, rows);
  const other = device(target.disk, () => 'synthetic-b');
  await other.hydrateTransfer('synthetic-b');
  assert.equal(other.client.getQueryData(keys.tasks), undefined);
  await assert.rejects(other.pendingRestore(owner));
  await assert.rejects(other.offlineSnapshot(owner));
});

test('interrupted page writes never replace a prior import, and damaged pages cannot silently erase it', async () => {
  const target = device();
  await target.stageOffline(owner, rows);
  const first = await target.disk.getItem(transferKey(owner));
  let writes = 0;
  target.disk.afterWrite = () => { if (++writes === 3) throw new Error('storage full'); };
  const incoming = { ...emptyData(), tasks: Array.from({ length: 800 }, (_, i) => task('large-' + i, { notes: '🌊'.repeat(500) })) };
  await assert.rejects(target.stageOffline(owner, incoming), /storage full/);
  assert.equal(await target.disk.getItem(transferKey(owner)), first);
  const restarted = device(target.disk);
  await restarted.hydrateTransfer(owner);
  assert.deepEqual(await restarted.offlineSnapshot(owner), rows);
  assert.equal((await restarted.stageOffline(owner, incoming)).added, 800);
  assert.ok(Array.from(target.disk.storage.values()).every(str => str.length < 125_000));
  assert.equal((await device(target.disk).pendingRestore(owner))?.tasks.length, 803);
  const slot = JSON.parse((await target.disk.getItem(transferKey(owner)))!).slot;
  target.disk.storage.delete(transferKey(owner) + '/' + slot + '/1');
  await assert.rejects(restarted.stageOffline(owner, rows));
});

test('an import that does not fit gives its space back, so later saves still work and a retry continues', async () => {
  const target = device();
  await target.stageOffline(owner, rows);
  const { disk } = target;
  const before = [...disk.storage.keys()].sort();
  const setItem = disk.setItem.bind(disk);
  let room = 1_000_000;
  disk.setItem = async (key, raw) => {
    const used = [...disk.storage].reduce((sum, [k, value]) => k === key ? sum : sum + value.length, 0);
    if (used + raw.length > room) throw new Error('SQLITE_FULL');
    await setItem(key, raw);
  };
  const incoming = { ...emptyData(), tasks: Array.from({ length: 2000 }, (_, i) => task('large-' + i, { notes: 'x'.repeat(1000) })) };
  await assert.rejects(target.stageOffline(owner, incoming), /SQLITE_FULL/);
  await disk.setItem('unsent writes', 'y'.repeat(500_000));
  assert.deepEqual([...disk.storage.keys()].filter(key => key !== 'unsent writes').sort(), before);
  assert.deepEqual(await device(disk).offlineSnapshot(owner), rows);
  room = Infinity;
  assert.equal((await target.stageOffline(owner, incoming)).added, 2000);
});

test('an offline import never authorizes totals by itself or automatic writes over an overlaid history', async () => {
  const target = device();
  const c = target.client;
  c.getQueryCache().subscribe(trackHabitHistory);
  const queryKey = keys.habitLogs('h');
  const history = (auto = false) => availableHistory(c.getQueryState<HabitLog[]>(queryKey), '2025-01-03', auto);
  await target.stageOffline(owner, rows);
  assert.equal(history(), undefined);
  assert.equal(history(true), undefined);
  await c.fetchQuery({ queryKey, queryFn: async () => [] });
  assert.deepEqual(history(), rows.habit_logs);
  assert.equal(history(true), undefined);
  await c.fetchQuery({ queryKey, queryFn: async () => rows.habit_logs });
  assert.deepEqual(history(true), rows.habit_logs);
});

test('network refresh retains missing offline rows, prefers server edits, and history survives manual acknowledgement', async () => {
  const target = device();
  await target.stageOffline(owner, rows);
  const c = target.client;
  const updated = task('t', { title: '서버에서 변경' });
  await c.fetchQuery({ queryKey: keys.tasks, queryFn: async () => [updated] });
  assert.deepEqual(c.getQueryData(keys.tasks), [updated, { ...repeat, kind: 'focus' }]);
  await c.fetchQuery({ queryKey: keys.completedTasks, queryFn: async () => [task('repeat', { completed_at: stamp })] });
  assert.deepEqual(c.getQueryData(keys.tasks), [updated]);
  await c.fetchQuery({ queryKey: keys.habitLogs('h'), queryFn: async () => [] });
  assert.deepEqual(c.getQueryData(keys.habitLogs('h')), rows.habit_logs);
  const sent = await target.pendingRestore(owner);
  assert.ok(sent);
  await target.stageOffline(owner, { ...emptyData(), tasks: [task('new')] });
  await assert.rejects(target.clearPendingRestore(owner, sent), /changed/);
  const next = await target.pendingRestore(owner);
  assert.ok(next);
  await target.clearPendingRestore(owner, next);
  await c.fetchQuery({ queryKey: keys.tasks, queryFn: async () => [updated] });
  assert.deepEqual(c.getQueryData(keys.tasks), [updated]);
  const restart = device(target.disk);
  await restart.hydrateTransfer(owner);
  assert.equal(await restart.pendingRestore(owner), null);
  assert.deepEqual(restart.client.getQueryData<CompletionArchive>(historyKey)?.rows, rows.task_completions);
  assert.equal(restart.client.getQueryData(keys.tasks), undefined);
});

test('the archive respects logical day boundaries and ignores duplicate timestamps with equivalent offsets', () => {
  const start = Date.parse(stamp);
  const end = start + 86_400_000;
  const history = [end, end - 1, start, start - 1].map(t => ({ ...recurrence, completed_at: new Date(t).toISOString() }));
  const current = { ...recurrence, completed_at: '2026-12-12T10:00:00+09:00' };
  assert.deepEqual(withArchivedDay([current], history, start, end), [history[1], current]);
  assert.deepEqual(withArchivedDay(undefined, history, end, Infinity), [history[0]]);
});

test('cold start loads only the newest completion page, older days share a single on-demand read', async () => {
  const source = device();
  const times = Array.from({ length: 700 }, (_, i) => ({
    ...recurrence, completed_at: new Date(Date.parse(stamp) - i * 86_400_000).toISOString(),
  }));
  await source.stageOffline(owner, { ...emptyData(), tasks: [repeat], task_completions: times });
  const pending = await source.pendingRestore(owner);
  assert.ok(pending);
  await source.clearPendingRestore(owner, pending);
  const restart = device(source.disk);
  await restart.hydrateTransfer(owner);
  const first = restart.client.getQueryData<CompletionArchive>(historyKey);
  assert.ok(first?.loadOlder);
  assert.ok(first.rows.length > 0 && first.rows.length < times.length);
  assert.equal(first.rows[0].completed_at, stamp);
  // A deliberate export reads every page even when no older day has ever been viewed.
  assert.deepEqual((await restart.offlineSnapshot(owner)).task_completions, times);
  const read = first.loadOlder();
  assert.equal(first.loadOlder(), read);
  await read;
  assert.deepEqual(restart.client.getQueryData<CompletionArchive>(historyKey)?.rows, times);
  assert.equal(await restart.pendingRestore(owner), null);
});

test('restore reuses the real check-only tag ID across devices', () => {
  const tags = [{ ...rows.tags[0], name: '__df_checkonly' }];
  const merged = mergeSnapshots({ ...emptyData(), tags: [{ ...tags[0], id: 'remote' }] }, { ...rows, tags });
  assert.equal(merged.tags.length, 1);
  assert.equal(merged.task_tags[0].tag_id, 'remote');
});

test('pending checks export only real IDs and a later focus edit keeps all ordinary tags', () => {
  const { client } = device();
  client.setQueryData(keys.tasks, rows.tasks);
  client.setQueryData(keys.tags, rows.tags);
  client.setQueryData(keys.taskTags, rows.task_tags);
  const queue = (kind: string) => client.getMutationCache().build(client,
    { mutationKey: ['write', 'task', 'tags'], gcTime: Infinity }, {
      status: 'pending', variables: { taskId: 't', kind }, submittedAt: 1, isPaused: true,
      data: undefined, context: undefined, error: null, failureCount: 0, failureReason: null,
    });
  queue('check');
  assert.deepEqual(cachedData(client, owner).task_tags, rows.task_tags);
  client.setQueryData(keys.tags, [...rows.tags, { ...base, name: '__df_checkonly', id: 'real' }]);
  assert.deepEqual(cachedData(client, owner).task_tags, [...rows.task_tags, { user_id: owner, task_id: 't', tag_id: 'real' }]);
  queue('focus');
  assert.deepEqual(cachedData(client, owner).task_tags, rows.task_tags);
  client.clear();
});

test('import preserves destination focus even after lost insert reply, and still merges ordinary links', async () => {
  const hidden = { ...base, name: '__df_checkonly', id: 'hidden' };
  const incoming = { ...emptyData(), tasks: [task('t')], tags: [...rows.tags, hidden],
    task_tags: [...rows.task_tags, { user_id: owner, task_id: 't', tag_id: hidden.id }] };
  const current = { ...emptyData(), tasks: [task('t')], tags: incoming.tags };
  assert.deepEqual(additions(current, incoming).task_tags, rows.task_tags);
  assert.deepEqual(planRestore(incoming, current).taskTags, rows.task_tags);
  const target = device();
  target.client.setQueryData(keys.tasks, current.tasks);
  await target.stageOffline(owner, incoming);
  assert.deepEqual(target.client.getQueryData(keys.taskTags), rows.task_tags);
  await assert.rejects(insertMissing(owner, incoming, { ...current, tasks: [] }, {
    insert: async (table: string, saved: Task[]) => {
      assert.equal(table, 'tasks');
      assert.equal(saved[0].kind, 'check');
      throw Error('lost');
    },
  }, () => {}), /lost/);
  const calls: unknown[] = [];
  await insertMissing(owner, incoming, current, { insert: async (key, batch) => { calls.push([key, batch]); } }, () => {});
  assert.deepEqual(calls, [['task_tags', rows.task_tags]]);
});

test('a link to something deleted everywhere goes, and never keeps the rest from being sent', async () => {
  const current: BackupServerData = { ...emptyData(), profile: rows.profile, projects: [{ ...base, id: 'q', name: '다른 목록', position: 0 }],
    sections: [{ ...base, id: 'elsewhere', name: '옮긴 섹션', project_id: 'q', position: 0 }] };
  const incoming: BackupServerData = { ...rows, task_tags: [], habit_logs: [], tasks: [
    task('kept'), task('child', { parent_task_id: 'kept', project_id: null, section_id: null }),
    task('noList', { project_id: 'gone' }), task('noSection', { section_id: 'gone' }), task('moved', { section_id: 'elsewhere' }),
    task('noParent', { parent_task_id: 'gone', project_id: null, section_id: null }),
  ], focus_sessions: [
    { ...rows.focus_sessions[0], id: 'linked' }, { ...rows.focus_sessions[0], id: 'noHabit', habit_id: 'gone' },
    { ...rows.focus_sessions[0], id: 'noTask', habit_id: null, task_id: 'gone' },
  ] };
  const sent: Record<string, Record<string, unknown>[]> = {};
  const result = await insertMissing(owner, incoming, current, { insert: async (table, batch) => {
    sent[table] = [...sent[table] ?? [], ...batch as never[]];
  } }, () => {});
  assert.equal(result.failed, 0);
  assert.deepEqual(sent.tasks.map(row => [row.id, row.project_id, row.section_id, row.parent_task_id]), [
    ['kept', 'p', 's', null], ['child', null, null, 'kept'], ['noList', null, null, null], ['noSection', 'p', null, null],
    ['moved', 'p', null, null], ['noParent', null, null, null],
  ]);
  assert.deepEqual(sent.focus_sessions.map(row => [row.id, row.habit_id, row.task_id]), [['linked', 'h', null], ['noHabit', null, null], ['noTask', null, null]]);
});

test('first offline check survives streamed backup, staging and restart without a fabricated tag', async () => {
  const { client } = device();
  client.setQueryData(keys.tasks, [task('t')]);
  client.getMutationCache().build(client, { mutationKey: ['write', 'task', 'create'], gcTime: Infinity }, {
    status: 'pending', variables: { id: 't', taskKind: 'check' }, submittedAt: 1, isPaused: true,
    data: undefined, context: undefined, error: null, failureCount: 0, failureReason: null,
  });
  const online = mergeSnapshots({ ...emptyData(), tasks: [task('t', { kind: 'focus' })] }, cachedData(client, owner));
  applyKindMetadata(client, owner, online);
  assert.equal(online.tasks[0].kind, undefined);
  assert.deepEqual(online.task_tags, []);
  const file = buildBackup(cachedData(client, owner), {}, { version: 'test', update: 'test' }, new Date(stamp));
  const chunks = [...encodeBackup(file)];
  const { server } = await decodeBackup(async () => chunks.shift() ?? new Uint8Array());
  assert.deepEqual(server.task_tags, []);
  assert.deepEqual(server.tags, []);
  const target = device();
  await target.stageOffline(owner, server);
  const next = device(target.disk);
  await next.hydrateTransfer(owner);
  assert.equal(next.client.getQueryData<Task[]>(keys.tasks)?.[0].kind, 'check');
  assert.equal(planRestore((await next.pendingRestore(owner))!, emptyData()).tasks[0].kind, 'check');
  client.clear();
});

test('a trimmed, rehydrated outbox cannot produce an empty backup for a pending check', () => {
  const { client } = device();
  client.setQueryData(keys.tasks, [task('t', { kind: 'check' })]);
  client.getMutationCache().build(client, { mutationKey: ['write', 'task', 'create'], gcTime: Infinity }, {
    status: 'pending', variables: { id: 't', taskKind: 'check', input: { title: 'offline', due_at: stamp } },
    submittedAt: 1, isPaused: true, data: undefined, context: undefined, error: null, failureCount: 0, failureReason: null,
  });
  const disk = serializePersistedClient({ timestamp: 1, buster: 'v1', clientState: dehydrate(client) }, '2026-12-20', 450);
  const restored = device().client;
  hydrate(restored, restoreHistory(JSON.parse(disk)).clientState);
  assert.equal(restored.getQueryData(keys.tasks), undefined);
  assert.equal(restored.getMutationCache().getAll().length, 1);
  assert.throws(() => cachedData(restored, owner), /pending-task/);
  client.clear();
  restored.clear();
});

test('a lost focus create reply cannot remove a joined check link from online export', () => {
  const { client } = device();
  const hidden = { ...base, name: '__df_checkonly', id: 'hidden' };
  const link = { user_id: owner, task_id: 't', tag_id: hidden.id };
  const data = { ...emptyData(), tasks: [task('t', { kind: 'check' })], tags: [hidden], task_tags: [link] };
  client.getMutationCache().build(client, { mutationKey: ['write', 'task', 'create'], gcTime: Infinity }, {
    status: 'pending', variables: { id: 't', taskKind: 'focus' }, submittedAt: 1, isPaused: true,
    data: undefined, context: undefined, error: null, failureCount: 0, failureReason: null,
  });
  applyKindMetadata(client, owner, data);
  assert.deepEqual(data.task_tags, [link]);
  client.clear();
});
