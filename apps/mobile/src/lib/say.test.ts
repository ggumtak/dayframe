import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getSpoken, say, sayDone, subscribeSpoken } from './say.ts';
import { getToastSnapshot, newToastHostId, registerToastHost, showToast, toastOverSheet } from './toast.ts';

test('say shows no toast, repeats the same words and clears itself', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const heard: string[] = [];
  const stop = subscribeSpoken(() => heard.push(getSpoken()));
  say('5분 연장');
  say('5분 연장');
  assert.equal(new Set(heard).size, 2);
  assert.ok(heard.every((text) => text.trim() === '5분 연장'));
  assert.equal(getToastSnapshot().toast, null);
  t.mock.timers.tick(4000);
  assert.equal(getSpoken(), '');
  stop();
});

test('only a change to the data ends an older undo', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const unregister = registerToastHost(newToastHostId());
  let sent = 0;
  showToast('삭제', { actionLabel: '실행 취소', onAction: () => {}, onDismiss: () => { sent += 1; } });
  say('새로고침 중입니다.');
  assert.equal(getToastSnapshot().toast?.message, '삭제');
  sayDone('이름을 바꿨습니다.');
  assert.equal(getToastSnapshot().toast, null);
  assert.equal(sent, 1);
  unregister();
  t.mock.timers.tick(4000);
});

test('a sheet in front counts as covering the page', () => {
  const page = registerToastHost(newToastHostId());
  assert.equal(toastOverSheet(), false);
  const sheet = registerToastHost(newToastHostId());
  assert.equal(toastOverSheet(), true);
  sheet();
  assert.equal(toastOverSheet(), false);
  page();
});
