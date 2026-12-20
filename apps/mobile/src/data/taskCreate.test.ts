import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ApiFailure, shouldRetryWrite } from '../lib/apiErrors.ts';
import type { Task } from '../lib/shared.ts';
import { createOnce, finishTags, initialKind, resolveNamedList, type TagProgress } from './taskCreate.ts';

const input = { id: 't', title: 'test', kind: 'check' as const };

test('409 reads the newer kind and resumes only unacknowledged ordinary links after restart', async () => {
  let saved = '';
  const links: string[] = [];
  const names = ['__df_checkonly', 'first', 'office'];
  const progress: TagProgress = {};
  await assert.rejects(finishTags(progress, names, async name => {
    if (name === 'office') throw Error('offline');
    links.push(name);
  }, async () => { saved = JSON.stringify(progress); }), /offline/);
  const api = {
    createTask: async () => { throw new ApiFailure(409, 'CONFLICT', ''); },
    task: async (id: string) => ({ id, kind: 'focus' } as Task),
  };
  const replay = await createOnce(api, input);
  assert.equal(replay.task.kind, 'focus');
  assert.equal(replay.repair, false);
  await finishTags(JSON.parse(saved), names, async name => { links.push(name); }, async () => {});
  assert.deepEqual(links, ['first', 'office']);
});

test('old strict servers leave the create queued and never receive an unclassified fallback', async () => {
  let calls = 0;
  await assert.rejects(createOnce({
    createTask: async () => { calls++; throw new ApiFailure(400, 'INVALID_INPUT', '', ['Unrecognized key: kind']); },
    task: async () => assert.fail(),
  }, input), shouldRetryWrite);
  assert.equal(calls, 1);
});

test('Quick Add defers an unresolved list, persists the first default and preserves explicit focus', async () => {
  for (const override of [undefined, 'focus'] as const) {
    const draft = { input: { title: 'errand' }, projectName: 'shop', taskKind: override };
    assert.equal(initialKind(draft, false), override);
    let disk = '';
    await resolveNamedList(draft, async () => ({ id: 'shop-id' }), async () => true,
      async () => { disk = JSON.stringify(draft); });
    const saved = JSON.parse(disk);
    assert.equal(saved.input.project_id, 'shop-id');
    assert.equal(saved.taskKind, override ?? 'check');
    await resolveNamedList(saved, async () => assert.fail(), async () => assert.fail(), async () => {});
    const result = await createOnce({ task: async () => assert.fail(), createTask: async post => {
      assert.equal(post.kind, override ?? 'check');
      return post as Task;
    } }, { ...saved.input, id: 't', kind: saved.taskKind });
    assert.equal(result.repair, false);
  }
});
