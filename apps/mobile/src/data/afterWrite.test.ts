import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MutationObserver, QueryClient } from '@tanstack/react-query';

import { afterWrite } from './afterWrite.ts';

const later = () => new Promise(done => setTimeout(done, 20));

/** A create asked for by a bar that is gone before the answer comes. */
async function create(answer: 'made' | 'refused', account = () => 'A') {
  const client = new QueryClient(), done: string[] = [];
  let land!: () => void;
  const observer = new MutationObserver<string, Error, string>(client, {
    mutationFn: (name) => new Promise((made, refused) => { land = () => answer === 'made' ? made(name) : refused(new Error(name)); }),
  });
  const leave = observer.subscribe(() => {});
  afterWrite(observer.mutate('새벽'), account, (name) => done.push(name));
  await later();
  leave();
  return { done, land: async () => { land(); await later(); client.clear(); } };
}

test('what follows a create runs once, also when the bar that asked is gone', async () => {
  const { done, land } = await create('made');
  assert.deepEqual(done, []);
  await land();
  assert.deepEqual(done, ['새벽']);
});

test('a refused create is followed by nothing, and nothing is left unhandled', async () => {
  const { done, land } = await create('refused');
  await land();
  assert.deepEqual(done, []);
});

test('under another account nothing follows', async () => {
  let owner = 'A';
  const { done, land } = await create('made', () => owner);
  owner = 'B';
  await land();
  assert.deepEqual(done, []);
});
