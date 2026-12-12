import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ApiFailure } from '../../lib/apiErrors.ts';
import type { FocusSession, Habit, HabitLog, Project, Section, Tag, Task, User } from '../../lib/shared.ts';
import {
  type BackupServerData, backupFileName, buildBackup, completeTaskInputFor, habitLogInputFor, isAbortingRestoreError,
  isDeviceStoreKey, parseBackup, planRestore, planSize, plannedSecondsFor, profilePatchFor, type ServerSnapshot, taskInputFor,
} from './format.ts';

const base = { user_id: 'u', created_at: '2026-11-01T00:00:00Z' };
const project = (id: string, name: string): Project => ({ ...base, id, name, position: 0 });
const section = (id: string, name: string, project_id: string): Section => ({ ...base, id, name, position: 0, project_id });
const tag = (id: string, name: string): Tag => ({ ...base, id, name });
const task = (id: string, over: Partial<Task> = {}): Task => ({
  ...base, id, project_id: null, section_id: null, parent_task_id: null, title: 'T ' + id, notes: null, priority: 4, position: 0,
  due_at: null, all_day: false, timezone: 'Asia/Seoul', recurrence_rule: null, recurrence_mode: 'schedule', recurrence_anchor_at: null,
  recurrence_local_time: null, occurrence_at: null, duration_minutes: null, completed_at: null, updated_at: base.created_at, ...over,
});
const habit = (id: string): Habit => ({ ...base, id, name: 'H ' + id, cadence: 'daily', target_count: 1, timezone: 'Asia/Seoul', start_date: '2026-11-01', archived_at: null });
const log = (habit_id: string, log_date: string, over: Partial<HabitLog> = {}): HabitLog => ({
  user_id: 'u', habit_id, log_date, status: 'completed', count: 1, created_at: base.created_at, ...over,
});
const focus = (id: string, status: FocusSession['status'] = 'completed'): FocusSession => ({
  ...base, id, task_id: null, habit_id: null, started_at: '2026-11-02T00:00:00Z', ended_at: null, planned_seconds: 1500, status,
});

const empty: BackupServerData = {
  profile: null, projects: [], sections: [], tags: [], tasks: [], task_tags: [], task_completions: [], habits: [], habit_logs: [], focus_sessions: [],
};
const emptyServer: ServerSnapshot = { projects: [], sections: [], tags: [], tasks: [], task_tags: [], habits: [], habit_logs: [], focus_sessions: [] };

test('device rows exclude the sign-in, the query cache, transient queues and install-only rows', () => {
  assert.equal(isDeviceStoreKey('dayframe-personal-prefs-v1'), true);
  assert.equal(isDeviceStoreKey('dayframe-theme'), true);
  assert.equal(isDeviceStoreKey('dayframe-auth'), false);
  assert.equal(isDeviceStoreKey('dayframe-auth-code-verifier'), false);
  assert.equal(isDeviceStoreKey('dayframe-query-cache'), false);
  assert.equal(isDeviceStoreKey('dayframe-error-log'), false);
  // Transient local queues and runtime state must not leak across devices.
  assert.equal(isDeviceStoreKey('dayframe-routine-pending-v1'), false);
  assert.equal(isDeviceStoreKey('dayframe-widget-pending-adds'), false);
  assert.equal(isDeviceStoreKey('dayframe-pending-deletes-v1'), false);
  assert.equal(isDeviceStoreKey('dayframe-focus-session-mod'), false);
  assert.equal(isDeviceStoreKey('dayframe-focus-rest-v1'), false);
  assert.equal(isDeviceStoreKey('dayframe-notification-permission-asked'), false);
  assert.equal(isDeviceStoreKey('other-app'), false);
  // The retired quest rows: an old backup that still carries them restores everything else.
  assert.equal(isDeviceStoreKey('dayframe-rpg-state-v1'), false);
  assert.equal(isDeviceStoreKey('dayframe-rpg-state-v2'), false);
});

test('a built backup reads back the same', () => {
  const backup = buildBackup({ ...empty, tasks: [task('a')] }, { 'dayframe-theme': 'dark', 'dayframe-auth': 'secret' },
    { version: '1.0.0 · 10000', update: '기본 번들' }, new Date('2026-11-28T06:00:00Z'));
  assert.deepEqual(Object.keys(backup.device), ['dayframe-theme']);
  const parsed = parseBackup(JSON.stringify(backup));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.backup, backup);
});

test('files that are not a backup, or from a newer app, are refused', () => {
  assert.deepEqual(parseBackup('nope'), { ok: false, reason: 'not-json' });
  assert.deepEqual(parseBackup('{"format":"other","version":1,"server":{}}'), { ok: false, reason: 'not-backup' });
  assert.deepEqual(parseBackup('{"format":"dayframe-backup","version":3,"server":{}}'), { ok: false, reason: 'newer-version' });
  const sparse = parseBackup('{"format":"dayframe-backup","version":1,"server":{"tasks":[{"id":"a","title":"x"},{"title":"no id"}]}}');
  assert.ok(sparse.ok);
  assert.equal(sparse.backup.server.tasks.length, 1);
  assert.deepEqual(sparse.backup.server.habits, []);
});

test('the file name sorts by date', () => {
  assert.equal(backupFileName(new Date(2026, 10, 8, 9, 5)), 'dayframe-backup-2026-11-08-0905.json');
});

test('restore adds only what the server lacks, matching lists and tags by name', () => {
  const backup: BackupServerData = {
    ...empty,
    projects: [project('p1', '집'), project('p2', '회사')],
    sections: [section('s1', '이번 주', 'p1'), section('s2', '나중', 'p2')],
    tags: [tag('t1', '건강'), tag('t2', '외출')],
    tasks: [task('child', { parent_task_id: 'parent' }), task('parent', { project_id: 'p1', section_id: 's1' }), task('kept')],
    task_tags: [{ user_id: 'u', task_id: 'parent', tag_id: 't1' }, { user_id: 'u', task_id: 'kept', tag_id: 't2' }],
    habits: [habit('h1'), habit('h2')],
    habit_logs: [log('h1', '2026-11-27'), log('h1', '2026-11-26'), log('gone', '2026-11-26')],
    focus_sessions: [focus('f1'), focus('f2'), focus('live', 'running')],
  };
  const server: ServerSnapshot = {
    ...emptyServer,
    projects: [project('server-home', '집')],
    sections: [section('server-week', '이번 주', 'server-home')],
    tags: [tag('t2', '외출')],
    tasks: [task('kept')],
    task_tags: [{ user_id: 'u', task_id: 'kept', tag_id: 't2' }],
    habits: [habit('h1')],
    habit_logs: [log('h1', '2026-11-27')],
    focus_sessions: [focus('f1')],
  };
  const plan = planRestore(backup, server);
  assert.deepEqual([...plan.projectIds], [['p1', 'server-home']]);
  assert.deepEqual([...plan.sectionIds], [['s1', 'server-week']]);
  assert.deepEqual(plan.projects.map((row) => row.id), ['p2']);
  assert.deepEqual(plan.sections.map((row) => row.id), ['s2']);
  assert.deepEqual(plan.tags.map((row) => row.id), ['t1']);
  assert.deepEqual(plan.tasks.map((row) => row.id), ['parent', 'child']);
  assert.deepEqual(plan.taskTags.map((row) => row.task_id), ['parent']);
  assert.deepEqual(plan.habits.map((row) => row.id), ['h2']);
  assert.deepEqual(plan.habitLogs.map((row) => row.log_date), ['2026-11-26']);
  assert.deepEqual(plan.focusSessions.map((row) => row.id), ['f2']);
  assert.equal(planSize(plan), 9);
  assert.equal(planSize(planRestore(backup, { ...emptyServer, ...backup })), 0);
});

test('a restored task points at the server lists and drops links that no longer exist', () => {
  const plan = { projectIds: new Map([['p1', 'server-home']]), sectionIds: new Map<string, string>() };
  const input = taskInputFor(task('a', { project_id: 'p1', section_id: 's-gone' }), plan, new Set());
  assert.equal(input.project_id, 'server-home');
  assert.equal(input.section_id, null);
  const orphan = taskInputFor(task('b', { parent_task_id: 'missing' }), plan, new Set());
  assert.equal(orphan.parent_task_id, null);
  const child = taskInputFor(task('c', { parent_task_id: 'a', project_id: 'p1' }), plan, new Set(['a']));
  assert.equal(child.parent_task_id, 'a');
  assert.equal(child.project_id, null);
});

test('check-ins and focus lengths are kept inside what the API accepts', () => {
  assert.deepEqual(habitLogInputFor(log('h', '2026-11-01', { count: 0 })), { status: 'completed', count: 1 });
  assert.deepEqual(habitLogInputFor(log('h', '2026-11-01', { status: 'skipped', count: 3 })), { status: 'skipped', count: 0 });
  assert.equal(plannedSecondsFor({ ...focus('f'), planned_seconds: 10 }), 60);
  assert.equal(plannedSecondsFor({ ...focus('f'), planned_seconds: 99_999 }), 28_800);
});

test('401, 429, 5xx, and network errors abort restore instead of being swallowed', () => {
  assert.equal(isAbortingRestoreError(new ApiFailure(401, 'UNAUTHORIZED', 'expired')), true);
  assert.equal(isAbortingRestoreError(new ApiFailure(429, 'RATE_LIMITED', 'slow down')), true);
  assert.equal(isAbortingRestoreError(new ApiFailure(503, 'SERVER', 'down')), true);
  assert.equal(isAbortingRestoreError(new TypeError('network failed')), true);
  assert.equal(isAbortingRestoreError(new ApiFailure(400, 'INVALID_INPUT', 'bad row')), false);
  assert.equal(isAbortingRestoreError(new ApiFailure(404, 'NOT_FOUND', 'gone')), false);
  assert.equal(isAbortingRestoreError(new ApiFailure(409, 'CONFLICT', 'exists')), false);
});

test('profilePatchFor restores differing profile fields and skips unchanged ones', () => {
  const current: User = { id: 'u1', display_name: null, timezone: 'UTC', new_task_date: 'today', created_at: base.created_at };
  const backup: User = { id: 'u1', display_name: '민수', timezone: 'Asia/Seoul', new_task_date: 'none', created_at: base.created_at };
  assert.deepEqual(profilePatchFor(backup, current), {
    display_name: '민수', timezone: 'Asia/Seoul', new_task_date: 'none',
  });
  assert.equal(profilePatchFor(backup, backup), null);
  assert.equal(profilePatchFor(null, current), null);
});

test('completeTaskInputFor keeps valid completed_at and omits malformed timestamps', () => {
  assert.deepEqual(completeTaskInputFor('2026-11-20T10:00:00Z', '2026-11-28T00:00:00Z', 'req-1'), {
    request_id: 'req-1', expected_updated_at: '2026-11-28T00:00:00Z', completed_at: '2026-11-20T10:00:00Z',
  });
  assert.deepEqual(completeTaskInputFor('not-a-date', '2026-11-28T00:00:00Z', 'req-2'), {
    request_id: 'req-2', expected_updated_at: '2026-11-28T00:00:00Z',
  });
  assert.deepEqual(completeTaskInputFor('', '2026-11-28T00:00:00Z', 'req-3'), {
    request_id: 'req-3', expected_updated_at: '2026-11-28T00:00:00Z',
  });
});

test('v2 only carries public fields and refuses foreign nested owners, invalid dates and cyclic parents', () => {
  const row = { ...task('ok'), token: 'discard' };
  const backup = buildBackup({
    ...empty, tasks: [row], task_completions: [{ task: row, completed_at: row.updated_at, occurrence_due_at: null }],
  }, {}, { version: '3.4.1', update: 'test' }, new Date());
  assert.equal(JSON.stringify(backup).includes('discard'), false);
  for (const server of [
    { ...backup.server, tasks: [row, row] },
    { ...backup.server, tasks: [task('bad', { due_at: 'x' })] },
    { ...backup.server, tasks: [task('bad', { timezone: 'invalid' })] },
    { ...backup.server, tasks: [task('a', { parent_task_id: 'b' }), task('b', { parent_task_id: 'a' })] },
    { ...backup.server, task_completions: [{ ...backup.server.task_completions[0], task: { ...row, user_id: 'other' } }] },
  ]) assert.deepEqual(parseBackup(JSON.stringify({ ...backup, server })), { ok: false, reason: 'not-backup' });
});

test('manual account transfer skips conflicts, preserves IDs and safely resumes after a lost response', async () => {
  const { insertMissing } = await import('./serverRestore.ts');
  const current = { ...empty, tasks: [task('local')], tags: [tag('tag', '유지')], projects: [project('a', '여행')] };
  const child = task('child', { parent_task_id: 'parent', completed_at: base.created_at });
  const incoming = {
    ...empty, projects: [project('b', '여행')], tasks: [
      child, task('parent', { project_id: 'b' }), task('local', { title: 'from file' }),
    ],
    task_tags: [{ task_id: 'child', tag_id: 'tag', user_id: 'u' }],
    task_completions: [{ task: child, completed_at: base.created_at, occurrence_due_at: null }],
  };
  const calls: string[] = [];
  const api = {
    insert: async (key: string, rows: Task[]) => {
      calls.push(key);
      if (key === 'tasks') {
        current.tasks.push(...rows);
        throw new TypeError('response lost');
      }
      assert.deepEqual(rows, incoming.task_tags);
    },
  };
  await assert.rejects(insertMissing('u', incoming, current, api, () => {}), /lost/);
  assert.deepEqual(current.tasks.map(t => t.id), ['local', 'parent', 'child']);
  assert.equal(current.tasks[0].title, 'T local');
  assert.equal(current.tasks[1].project_id, 'a');
  assert.equal(current.tasks[2].completed_at, child.completed_at);
  assert.deepEqual(await insertMissing('u', incoming, current, api, () => {}), { added: 1, failed: 0 });
  assert.deepEqual(calls, ['tasks', 'task_tags']);
  await assert.rejects(insertMissing('other', incoming, current, api, () => {}));
  await assert.rejects(insertMissing('u', incoming, current, api, () => { throw new Error('signed out'); }), /signed out/);
  assert.equal(calls.length, 2);
});

test('a racing habit check-in cannot overwrite a stored value or discard independent rows', async () => {
  const { insertMissing } = await import('./serverRestore.ts');
  const current = { ...empty, habits: [habit('h')] };
  const added: string[] = [];
  const result = await insertMissing('u', {
    ...empty, habit_logs: [log('h', '2026-12-01'), log('h', '2026-12-02')],
  }, current, {
    insert: async (table: string, rows: HabitLog[]) => {
      assert.equal(table, 'habit_logs');
      if (rows.some(row => row.log_date === '2026-12-01')) throw new ApiFailure(409, 'CONFLICT', 'existing');
      added.push(...rows.map(row => row.log_date));
    },
  }, () => {});
  assert.deepEqual(result, { added: 1, failed: 1 });
  assert.deepEqual(added, ['2026-12-02']);
});
