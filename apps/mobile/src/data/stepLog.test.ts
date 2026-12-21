import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dehydrate, hydrate, onlineManager, QueryClient } from '@tanstack/react-query';

import { writes } from './keys.ts';
import { type StepLogIntent, sendStepLog } from './stepLog.ts';

const intent = { owner: 'owner', habitId: 'habit', date: '2026-12-18', mode: 'insert' } as const;
const receipt = { created_at: '2026-12-18T00:00:00.123456Z', version: '123' };

test('offline intent survives hydration and a lost acknowledgement retries insert-only', async () => {
  const writesSent: string[][] = [];
  const api = {
    insertStepLog: async (...args: string[]) => {
      writesSent.push(args);
      if (writesSent.length === 1) throw Error('reply lost');
      return { inserted: false, receipt: null };
    },
    undoStepLog: async () => assert.fail(),
  };
  const make = () => {
    const client = new QueryClient();
    client.setMutationDefaults(writes.stepLog, {
      retry: 1, retryDelay: 0, scope: { id: 'dayframe-writes' },
      mutationFn: (vars: StepLogIntent) => sendStepLog(api, vars),
    });
    return client;
  };
  onlineManager.setOnline(false);
  try {
    const first = make(), second = make();
    const queued = first.getMutationCache().build(first, { mutationKey: writes.stepLog });
    void queued.execute(intent);
    await new Promise(resolve => setTimeout(resolve, 0));
    hydrate(second, JSON.parse(JSON.stringify(dehydrate(first))));
    assert.equal(writesSent.length, 0);
    onlineManager.setOnline(true);
    await second.resumePausedMutations();
    assert.deepEqual(writesSent, Array(2).fill([intent.owner, intent.habitId, intent.date]));
    assert.equal(second.getMutationCache().getAll()[0].state.data, null);
    first.clear();
    second.clear();
  } finally { onlineManager.setOnline(true); }
});

test('unknown acknowledgement, cancelled intent, and overwritten auto rows never clear another log', async () => {
  let calls = 0;
  const client = {
    insertStepLog: async () => ++calls === 1 ? { status: 'completed', count: 1 } : { inserted: true, receipt },
    undoStepLog: async (...args: unknown[]) => {
      assert.deepEqual(args, [intent.owner, intent.habitId, intent.date, receipt]);
      return { deleted: false };
    },
  };
  assert.equal(await sendStepLog(client, { ...intent, cancelled: true }), null);
  assert.equal(calls, 0);
  assert.equal(await sendStepLog(client, intent), null);
  assert.deepEqual(await sendStepLog(client, intent), receipt);
  assert.equal(await sendStepLog(client, { ...intent, mode: 'undo', receipt }), false);
});
