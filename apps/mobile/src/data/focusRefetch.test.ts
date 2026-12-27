import assert from 'node:assert/strict';
import { test } from 'node:test';

import { focusManager, onlineManager, QueryClient, QueryObserver } from '@tanstack/react-query';

import { rereadFocus } from './focusRefetch.ts';
import { keys, writes } from './keys.ts';

const later = () => new Promise(done => setTimeout(done, 20));

for (const [name, key] of [['start', writes.startFocus], ['finish', writes.finishFocus], ['delete', writes.deleteFocus]] as const) {
  test(`a screen that opens does not read old focus records over a waiting ${name}`, async () => {
    const client = new QueryClient();
    // Read more than the 60 seconds ago after which a screen that opens reads again.
    client.setQueryData(keys.focus, [{ id: 'a', status: 'completed' }], { updatedAt: Date.now() - 61_000 });
    let reads = 0;
    const open = () => new QueryObserver(client, {
      queryKey: keys.focus, staleTime: 60_000, ...rereadFocus(client),
      queryFn: () => { reads += 1; return [{ id: 'a', status: 'running' }]; },
    }).subscribe(() => {});

    let land!: () => void;
    const write = client.getMutationCache().build(client, { mutationKey: key, mutationFn: () => new Promise<void>(done => { land = done; }) }).execute(undefined);
    await later();
    const close = open();
    await later();
    assert.equal(reads, 0);
    assert.deepEqual(client.getQueryData(keys.focus), [{ id: 'a', status: 'completed' }]);
    close();

    land();
    await write;
    const closeAgain = open();
    await later();
    assert.equal(reads, 1, 'With nothing waiting it reads as before');
    closeAgain();
    client.clear();
  });
}

for (const [name, back] of [
  ['coming back to the app', () => { focusManager.setFocused(false); focusManager.setFocused(true); }],
  ['the connection returning', () => { onlineManager.setOnline(false); onlineManager.setOnline(true); }],
] as const) {
  test(`${name} does not bring a finished timer back while its end still waits`, async () => {
    const client = new QueryClient();
    client.mount();
    const ended = [{ id: 'a', status: 'completed' }];
    client.setQueryData(keys.focus, ended, { updatedAt: Date.now() - 61_000 });
    let reads = 0;
    const close = new QueryObserver(client, {
      queryKey: keys.focus, staleTime: 60_000, ...rereadFocus(client),
      queryFn: () => { reads += 1; return [{ id: 'a', status: 'running' }]; },
    }).subscribe(() => {});
    await later();
    reads = 0;
    client.setQueryData(keys.focus, ended, { updatedAt: Date.now() - 61_000 });
    let land!: () => void;
    const write = client.getMutationCache().build(client, { mutationKey: writes.finishFocus, mutationFn: () => new Promise<void>(done => { land = done; }) }).execute(undefined);
    await later();
    back();
    await later();
    assert.equal(reads, 0);
    assert.deepEqual(client.getQueryData(keys.focus), ended);
    land();
    await write;
    back();
    await later();
    assert.equal(reads, 1, 'With nothing waiting it reads as before');
    close();
    client.unmount();
    client.clear();
    focusManager.setFocused(undefined);
  });
}

test('the first read is made even while a write waits', async () => {
  const client = new QueryClient();
  void client.getMutationCache().build(client, { mutationKey: writes.finishFocus, mutationFn: () => new Promise<void>(() => {}) }).execute(undefined);
  await later();
  let reads = 0;
  const close = new QueryObserver(client, { queryKey: keys.focus, ...rereadFocus(client), queryFn: () => { reads += 1; return []; } }).subscribe(() => {});
  await later();
  assert.equal(reads, 1);
  close();
  client.clear();
});
