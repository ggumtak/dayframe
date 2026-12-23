import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createUndoHolder } from './undoHolder.ts';

const chat = (attempt: (change: { undo: string | null }) => Promise<string | null> = async () => null) => {
  const log: string[] = [];
  let shown: { undo: string | null } | null = null;
  const holder = createUndoHolder<{ undo: string | null }>({
    show: (change) => { shown = change; }, busy: () => {}, attempt, failed: 'failed',
    say: (message) => { log.push('say ' + message); }, offer: (change, reason) => { log.push(['offer', change.undo, reason].filter(Boolean).join(' ')); },
  });
  const keep = (undo: string | null, front = () => true) => holder.keep(async () => ({ undo }), front);
  return { holder, keep, log, shown: () => shown?.undo ?? null };
};

test('the chat offers the undo, or tells the caller to use the toast', async () => {
  const { keep, shown } = chat();
  assert.equal(await keep('a'), true);
  assert.equal(shown(), 'a');
  assert.equal(await keep(null), false);
  assert.equal(shown(), null, 'the older one is gone');
});

test('a chat left while the change was being read leaves the undo to the toast', async () => {
  const { holder, keep, shown, log } = chat();
  let front = true;
  const kept = holder.keep(async () => { front = false; return { undo: 'a' }; }, () => front);
  assert.equal(await kept, false);
  assert.equal(shown(), null);
  holder.leave();
  assert.deepEqual(log, [], 'not offered twice');
  assert.equal(await keep('b'), false, 'the screen is gone');
});

test('leaving the chat offers an unused undo once', async () => {
  const { holder, keep, log } = chat();
  await keep('a');
  holder.leave();
  holder.leave();
  assert.deepEqual(log, ['offer a']);
});

test('nothing is offered after the undo was used, or when there was none', async () => {
  const used = chat();
  await used.keep('a');
  await used.holder.run();
  used.holder.leave();
  const none = chat();
  await none.keep(null);
  none.holder.leave();
  assert.deepEqual([...used.log, ...none.log], []);
});

test('the row stays when the undo has to wait', async () => {
  const { holder, keep, shown, log } = chat(async () => 'no connection');
  await keep('a');
  await holder.run();
  assert.equal(shown(), 'a');
  assert.deepEqual(log, ['say no connection']);
});

test('an undo still waiting when the chat is left moves to the toast', async () => {
  let answer = (_: string) => {};
  const { holder, keep, log } = chat(() => new Promise((resolve) => { answer = resolve; }));
  await keep('a');
  const run = holder.run();
  holder.leave();
  assert.deepEqual(log, []);
  answer('no connection');
  await run;
  assert.deepEqual(log, ['offer a no connection']);
});

test('a newer change is not wiped by the end of the older undo, and a second tap does nothing', async () => {
  let calls = 0, answer = (_: null) => {};
  const { holder, keep, shown } = chat(() => new Promise((resolve) => { calls += 1; answer = resolve; }));
  await keep('a');
  const run = holder.run();
  await holder.run();
  assert.equal(calls, 1);
  await keep('b');
  answer(null);
  await run;
  assert.equal(shown(), 'b');
});

test('an undo that breaks off is reported and not offered again', async () => {
  const { holder, keep, shown, log } = chat(async () => { throw new Error(); });
  await keep('a');
  await holder.run();
  assert.equal(shown(), null);
  assert.deepEqual(log, ['say failed']);
});
