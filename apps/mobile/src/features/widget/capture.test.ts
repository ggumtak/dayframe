import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ApiFailure } from '../../lib/apiErrors.ts';
import type { Project, Tag, Task, TaskInput } from '../../lib/shared.ts';
import { type Capture, captureTask, type Repair, repairCheck, repairNotice } from './capture.ts';

const project = { id: 'p', name: 'shop' } as Project;
const item = { id: 't', title: 'test' };
const ready = async () => true;
const noop = async () => {};
const defaults = async () => JSON.stringify({ p: { checkOnlyDefault: true } });
const api = {
  projects: async () => [project],
  createTask: async (input: TaskInput) => input as Task,
  task: async () => ({ ...item, kind: 'focus' } as Task),
  tags: async () => [{ id: 'tag', name: 'office' } as Tag],
  createTag: async (name: string) => ({ name, id: 'real' } as Tag),
  attachTag: async (_task: string, _tag: string) => {},
};

test('offline project capture remains unresolved until the list default is saved before POST', async () => {
  const queued: Capture = { id: item.id };
  await assert.rejects(captureTask(queued, item, 'shop', [], {
    ...api, projects: async () => { throw Error('offline'); }, createTask: async () => assert.fail(),
  }, defaults, ready, noop, noop), /offline/);
  assert.equal(queued.taskKind, undefined);
  let saved: Capture | undefined;
  const task = await captureTask(queued, item, 'shop', [], { ...api, createTask: async input => {
    assert.equal(saved?.taskKind, 'check');
    return input as Task;
  } }, defaults, ready, async () => { saved = structuredClone(queued); }, noop);
  assert.equal(task.kind, 'check');
  assert.equal(task.project_id, 'p');
});

test('legacy create warning survives snapshot refresh and a failed kind-only repair, without another create', async () => {
  const repairs: Repair[] = [];
  const calls: string[] = [];
  await captureTask({ id: item.id, taskKind: 'check' }, item, null, [], {
    ...api, createTask: async () => { calls.push('post'); return item as Task; },
  }, defaults, ready, noop, async repair => { repairs.push(repair); });
  assert.deepEqual(repairs, [item]);
  const snapshot = repairNotice({ repairs, notice: null });
  await assert.rejects(repairCheck({ ...api, attachTag: async () => { throw Error('failed'); } }, item.id, noop));
  assert.ok(snapshot.notice);
  assert.equal(repairNotice({ ...snapshot, notice: null }).notice, snapshot.notice);
  await repairCheck({ ...api, attachTag: async (id, tag) => { calls.push(id + tag); } }, repairs[0].id, noop);
  assert.deepEqual(calls, ['post', 'treal']);
});

test('widget replay after a lost response links office on the existing task and leaves its newer focus choice alone', async () => {
  const calls: string[][] = [];
  const task = await captureTask({ id: item.id, taskKind: 'check' }, item, null, ['office'], {
    ...api, createTask: async () => { throw new ApiFailure(409, 'CONFLICT', ''); },
    attachTag: async (...args) => { calls.push(args); },
  }, defaults, ready, noop, async () => assert.fail());
  assert.equal(task.kind, 'focus');
  assert.deepEqual(calls, [['t', 'tag']]);
});

test('widget attachment failure preserves only unfinished tags across a second replay', async () => {
  const work: Capture = { id: 't' };
  const saved: Capture[] = [];
  const calls: string[] = [];
  const backend = { ...api,
    tags: async () => ['first', 'second'].map(name => ({ id: name, name } as Tag)),
    attachTag: async (_id: string, tag: string) => {
      calls.push(tag);
      if (calls.length === 2) throw Error('offline');
    },
  };
  const save = async () => { saved.push(structuredClone(work)); };
  const names = ['first', 'second'];
  await assert.rejects(captureTask(work, item, null, names, backend, defaults, ready, save, noop), /offline/);
  assert.deepEqual(saved.at(-1)?.remainingTags, ['second']);
  await captureTask(saved.at(-1)!, item, null, names, { ...backend,
    createTask: async () => assert.fail('already acknowledged'),
  }, defaults, ready, noop, noop);
  assert.deepEqual(calls, ['first', 'second', 'second']);
});
