import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import { ApiFailure } from '../../lib/apiErrors.ts';
import type { Project, Tag, Task, TaskInput } from '../../lib/shared.ts';
import { type Capture, captureTask, checkpointCapture, drainCaptures, type Repair, repairCheck, repairNotice } from './capture.ts';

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
  assert.ok(task);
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
  assert.ok(task);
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

test('a tag the server refuses for good is left out once, and the rest of the queue goes on', async () => {
  const at = '2026-12-20';
  let queue: (Capture & { owner: string; at: string })[] = [{ owner: 'A', id: 'first', at }, { owner: 'A', id: 'second', at }];
  const calls: string[] = [];
  let refused = 0;
  const drain = () => drainCaptures(async () => 'A', async () => structuredClone(queue), async work => {
    await captureTask(work, { title: work.id }, null, work.id === 'first' ? ['too long', 'home'] : [], { ...api,
      createTask: async input => { calls.push(input.title); return input as Task; },
      createTag: async name => {
        if (name === 'too long') throw new ApiFailure(400, 'INVALID_INPUT', '');
        return { id: name, name } as Tag;
      },
      attachTag: async (_id, tag) => { calls.push(tag); },
    }, defaults, ready, async () => { checkpointCapture(queue, structuredClone(work)); }, noop, () => { refused++; });
    return 'done';
  }, async (_owner, ids) => { queue = queue.filter(item => !ids.has(item.id)); });
  await drain();
  await drain();
  assert.deepEqual(calls, ['first', 'home', 'second']);
  assert.equal(refused, 1);
  assert.deepEqual(queue, []);
});

test('list settings that cannot be parsed mean no default, while a failed read is tried again', async () => {
  const add = (metadata: () => Promise<string | null>) => captureTask({ id: 't' }, item, 'shop', [], api, metadata, ready, noop, noop);
  assert.equal((await add(async () => '{broken'))?.kind, 'focus');
  assert.equal((await add(defaults))?.kind, 'check');
  await assert.rejects(add(async () => { throw Error('SQLITE_BUSY'); }), /SQLITE_BUSY/);
});

test('switch and queue clear during the first attachment stop the entire owner-bound drain', async () => {
  let owner = 'A';
  const first = { owner, id: 'first', at: '2026-12-20' };
  let queue = [first, { ...first, id: 'second' }];
  const sent: string[] = [];
  await drainCaptures(async () => owner, async () => structuredClone(queue), async work => {
    await captureTask(work, { title: work.id }, null, ['office'], {
      ...api, createTask: async input => { sent.push(owner + input.title); return input as Task; },
      attachTag: async () => { queue = []; owner = 'B'; },
    }, defaults, async () => owner === work.owner, async () => { checkpointCapture(queue, work); }, noop);
    return 'done';
  }, async () => assert.fail('stale batch must not rewrite storage'));
  assert.deepEqual(sent, ['Afirst']);
  assert.throws(() => checkpointCapture(queue, first));
  assert.throws(() => checkpointCapture([{ ...first, owner }], first));
  await drainCaptures(async () => owner, async () => [first], async () => assert.fail(), noop);
});

test('a failed first tag read persists the acknowledgement and a deleted task ends replay', async () => {
  for (const conflict of [false, true]) {
    const draft: Capture = { id: item.id };
    let saved: Capture = draft;
    await assert.rejects(captureTask(draft, item, null, ['office'], {
      ...api, createTask: async input => {
        if (conflict) throw new ApiFailure(409, 'CONFLICT', '');
        return input as Task;
      },
      tags: async () => {
        assert.equal(saved.created, true);
        assert.deepEqual(saved.remainingTags, ['office']);
        throw Error('offline');
      },
    }, defaults, ready, async () => { saved = structuredClone(draft); }, noop), /offline/);
    assert.equal(await captureTask(saved, item, null, ['office'], { ...api,
      createTask: async () => assert.fail(), task: async () => { throw new ApiFailure(404, 'NOT_FOUND', ''); },
    }, defaults, ready, noop, noop), null);
  }
});

test('all widget HTTP operations bind initial and refreshed tokens to the captured owner', async t => {
  const mocks = new Map([
    ['./auth', `
      export const accessToken = async owner => owner === 'A' ? 'first' : 'wrong';
      export const refreshedToken = async owner => owner === 'A' ? null : 'wrong';
    `],
    ['./env', "export const apiBase = 'https://test.invalid', env = { supabaseKey: 'test' };"],
    ['../data/habitHistory', 'export const readHabitHistory = () => {}, addHistory = () => {};'],
  ]);
  const hooks = registerHooks({ resolve(name, context, next) {
    const source = mocks.get(name);
    if (source) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) };
    if (context.parentURL?.endsWith('/lib/api.ts') && name.startsWith('.')) return next(name + '.ts', context);
    return next(name, context);
  } });
  t.after(() => hooks.deregister());
  const { accountApi } = await import('../../lib/api.ts');
  const tokens: (string | null)[] = [];
  t.mock.method(globalThis, 'fetch', async (_path: string, init: RequestInit) => {
    tokens.push(new Headers(init.headers).get('Authorization'));
    return new Response('', { status: 401 });
  });
  const bound = accountApi('A');
  for (const send of [bound.projects, bound.tags, () => bound.createTask(item), () => bound.task('t'),
    () => bound.createHabit({ name: 'read', cadence: 'daily', timezone: 'UTC' }),
    () => bound.createTag('office'), () => bound.attachTag('t', 'tag')]) {
    await assert.rejects(async () => send(), { status: 401 });
  }
  assert.deepEqual(tokens, Array(7).fill('Bearer first'));
});
