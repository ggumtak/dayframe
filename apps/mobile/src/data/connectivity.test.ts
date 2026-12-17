import assert from 'node:assert/strict';
import { test } from 'node:test';

import { onlineManager, QueryClient } from '@tanstack/react-query';

import { observeConnectivity } from './connectivity.ts';

const wait = () => new Promise(resolve => setTimeout(resolve, 10));

test('a missing connection report does not pause queries forever, late reports still apply', async () => {
  const states: boolean[] = [];
  let send!: (value: { isConnected: boolean | null }) => void;
  const stop = observeConnectivity(notify => { send = notify; return () => {}; }, online => states.push(online), 0);
  await wait();
  assert.deepEqual(states, [true]);
  send({ isConnected: false });
  send({ isConnected: true });
  assert.deepEqual(states, [true, false, true]);
  stop();
});

test('the fallback actually resumes a paused read and write when NetInfo never calls back', { timeout: 2500 }, async () => {
  const client = new QueryClient();
  const wasOnline = onlineManager.isOnline();
  onlineManager.setOnline(false);
  client.mount();
  const stop = observeConnectivity(() => () => {}, online => onlineManager.setOnline(online), 1);
  try {
    const queryKey = ['test'];
    const read = client.fetchQuery({ queryKey, queryFn: async () => 'loaded' });
    const write = client.getMutationCache().build(client, { mutationFn: async () => 'saved' });
    const result = write.execute(undefined);
    assert.equal(client.getQueryState(queryKey)?.fetchStatus, 'paused');
    assert.equal(write.state.isPaused, true);
    assert.deepEqual(await Promise.all([read, result]), ['loaded', 'saved']);
  } finally {
    stop();
    client.unmount();
    client.clear();
    onlineManager.setOnline(wasOnline);
  }
});

test('neither explicit offline nor unsubscription is overridden by a pending fallback', async () => {
  const states: boolean[] = [];
  const stop = observeConnectivity(notify => {
    notify({ isConnected: false });
    return () => {};
  }, online => states.push(online), 0);
  observeConnectivity(() => () => {}, online => states.push(online), 0)();
  await wait();
  assert.deepEqual(states, [false]);
  stop();
});
