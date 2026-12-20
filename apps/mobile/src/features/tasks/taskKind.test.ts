import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ApiFailure, MutationAbortedError } from '../../lib/apiErrors.ts';
import { rejectedLine } from '../../data/quickBatch.ts';
import { attachCheck, CHECK_ONLY_TAG, pendingKind, projectKinds, readKinds, resolveTag } from './taskKind.ts';

const tag = { id: 'server', name: CHECK_ONLY_TAG, user_id: 'me', created_at: 'now' };
const link = { user_id: 'me', task_id: 't', tag_id: tag.id };

test('persisted offline creation and the last pending kind win before any real link exists', () => {
  const queued = JSON.parse(JSON.stringify({ id: 't', taskKind: 'check', tagNames: [CHECK_ONLY_TAG, 'shop'] }));
  const pending = [pendingKind('create', queued)];
  assert.ok(projectKinds([], [], pending).checks.has('t'));
  assert.equal(pendingKind('create', { ...queued, created: true }), undefined);
  pending.push(pendingKind('kind', { taskId: 't', kind: 'focus' }));
  assert.ok(!projectKinds([tag], [link], pending).checks.has('t'));
  pending.push(pendingKind('kind', { taskId: 't', kind: 'check' }));
  assert.ok(projectKinds([], [], pending).checks.has('t'));
  assert.equal(projectKinds(undefined, [], pending).ready, false);
  assert.equal(projectKinds([], [link], []).ready, false);
  assert.ok(projectKinds([tag], [link], []).checks.has('t'));
  assert.equal(rejectedLine(new ApiFailure(400, 'INVALID_INPUT', ''), {
    id: 't', input: {}, batchLine: { text: 'errand', plainText: true, taskKind: 'check' },
  })?.taskKind, 'check');
});

test('a 409 race attaches only the winning ID and leaves visible tags untouched', async () => {
  const calls: string[][] = [];
  const current = () => true;
  const api = { createTag: async () => { throw new ApiFailure(409, 'CONFLICT', ''); },
    tags: async () => [{ ...tag, id: 'other', name: 'shop' }, tag] };
  await attachCheck('t', name => resolveTag(name, api, current), async (...args) => calls.push(args), current);
  assert.deepEqual(calls, [['t', 'server']]);
});

test('logout during resolution or attachment cannot publish an old link, repair uses the same task', async () => {
  let current = true;
  const check = () => current;
  const ensure = async () => tag;
  const attach = async () => { current = false; };
  await assert.rejects(attachCheck('t', ensure, attach, check), MutationAbortedError);
  await assert.rejects(attachCheck('t', ensure, async () => assert.fail(), check), MutationAbortedError);
  current = true;
  await assert.rejects(attachCheck('t', ensure, async () => { throw new ApiFailure(400, 'INVALID_INPUT', ''); }, check), ApiFailure);
  assert.equal(await attachCheck('t', ensure, async id => assert.equal(id, 't'), check), 'server');
});

test('joined check beats an older empty link snapshot and a missing kind blocks copying and starts', () => {
  const old = Array.from({ length: 5000 }, (_, i) => ({ ...link, task_id: 'old' + i }));
  const snapshot = projectKinds([tag], old, [], [{ id: 't', kind: 'check' }]);
  assert.equal(readKinds(snapshot)?.('t'), 'check');
  for (const unknown of [projectKinds([tag], old, [], [{ id: 't' }]), projectKinds(undefined, [link], []),
    projectKinds([tag], undefined, [])]) {
    assert.equal(unknown.ready, false);
    assert.equal(readKinds(unknown), null);
  }
});

test('one unknown child blocks the entire subtree even with a classified parent', () => {
  const parent = { id: 'parent', kind: 'focus' as const };
  const child = { id: 'child' };
  assert.equal(readKinds(projectKinds([], [], [], [parent, child])), null);
  const ready = readKinds(projectKinds([], [], [{ taskId: child.id, kind: 'check' }], [parent, child]));
  assert.equal(ready?.(child.id), 'check');
  assert.equal(ready?.(parent.id), 'focus');
});
