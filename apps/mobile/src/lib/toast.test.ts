import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  dismissToast, getToastSnapshot, newToastHostId, registerToastHost, showToast,
  TOAST_ACTION_DURATION, TOAST_DURATION, TOAST_ERROR_DURATION, TOAST_PLAIN_DURATION,
  toastDurationFor, triggerActiveToastAction, warnLocalWrite,
} from './toast.ts';

function mountHost() {
  const id = newToastHostId();
  return { id, unregister: registerToastHost(id) };
}

test('without a host a toast is dismissed at once', () => {
  let dismissed = 0;
  showToast('저장했습니다', { onDismiss: () => { dismissed += 1; } });
  assert.equal(dismissed, 1);
  assert.equal(getToastSnapshot().toast, null);
});

test('only the top-most host shows the toast, and it falls back when a sheet host goes away', () => {
  const root = mountHost();
  const sheet = mountHost();
  showToast('삭제했습니다');
  assert.equal(getToastSnapshot().hostId, sheet.id);
  assert.equal(getToastSnapshot().toast?.message, '삭제했습니다');
  sheet.unregister();
  assert.equal(getToastSnapshot().hostId, root.id);
  assert.equal(getToastSnapshot().toast?.message, '삭제했습니다');
  dismissToast();
  assert.equal(getToastSnapshot().toast, null);
  root.unregister();
  assert.equal(getToastSnapshot().hostId, null);
});

test('a completion can be undone across sheets without restarting its celebration', () => {
  const root = mountHost();
  let undone = 0;
  const complete = () => showToast('완료', { cheer: true, actionLabel: '실행 취소', onAction: () => { undone++; } });
  complete();
  assert.ok(!getToastSnapshot().carried);
  const sheet = mountHost();
  assert.ok(getToastSnapshot().carried);
  sheet.unregister();
  assert.ok(getToastSnapshot().carried);
  assert.ok(triggerActiveToastAction());
  assert.equal(undone, 1);
  complete();
  assert.ok(!getToastSnapshot().carried);
  dismissToast();
  root.unregister();
});

test('a replaced toast runs onDismiss; the action runs onAction but not onDismiss', () => {
  const host = mountHost();
  const calls: string[] = [];
  showToast('첫째', { onDismiss: () => calls.push('dismiss 1') });
  showToast('둘째', {
    actionLabel: '실행 취소',
    onAction: () => calls.push('action 2'),
    onDismiss: () => calls.push('dismiss 2'),
  });
  assert.deepEqual(calls, ['dismiss 1']);
  assert.equal(triggerActiveToastAction(), true);
  assert.deepEqual(calls, ['dismiss 1', 'action 2']);
  assert.equal(getToastSnapshot().toast, null);
  assert.equal(triggerActiveToastAction(), false);
  host.unregister();
});

test('toast durations differentiate plain, error, and action toasts while preserving TOAST_DURATION', (t) => {
  assert.equal(TOAST_DURATION, 4200);
  assert.equal(TOAST_PLAIN_DURATION, 2800);
  assert.equal(TOAST_ERROR_DURATION, 4500);
  assert.equal(TOAST_ACTION_DURATION, 5500);
  assert.equal(toastDurationFor({}), TOAST_PLAIN_DURATION);
  assert.equal(toastDurationFor({ tone: 'error' }), TOAST_ERROR_DURATION);
  assert.equal(toastDurationFor({ actionLabel: '실행 취소', onAction: () => {} }), TOAST_ACTION_DURATION);
  assert.equal(toastDurationFor({ tone: 'error', actionLabel: '다시 시도', onAction: () => {} }), TOAST_ACTION_DURATION);

  t.mock.timers.enable({ apis: ['setTimeout'] });
  const host = mountHost();

  showToast('저장했습니다');
  t.mock.timers.tick(TOAST_PLAIN_DURATION - 1);
  assert.equal(getToastSnapshot().toast?.message, '저장했습니다');
  t.mock.timers.tick(1);
  assert.equal(getToastSnapshot().toast, null);

  showToast('동기화에 실패했습니다', { tone: 'error' });
  t.mock.timers.tick(TOAST_ERROR_DURATION - 1);
  assert.equal(getToastSnapshot().toast?.message, '동기화에 실패했습니다');
  t.mock.timers.tick(1);
  assert.equal(getToastSnapshot().toast, null);

  showToast('할 일을 삭제했습니다', { actionLabel: '실행 취소', onAction: () => {} });
  t.mock.timers.tick(TOAST_ACTION_DURATION - 1);
  assert.equal(getToastSnapshot().toast?.message, '할 일을 삭제했습니다');
  t.mock.timers.tick(1);
  assert.equal(getToastSnapshot().toast, null);

  host.unregister();
});

test('deferIfAction queues a plain toast behind an active action toast until expiry or dismiss', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const host = mountHost();
  const calls: string[] = [];

  showToast('할 일을 삭제했습니다', {
    actionLabel: '실행 취소',
    onAction: () => calls.push('undo'),
    onDismiss: () => calls.push('dismiss-action'),
  });
  showToast('동기화를 완료했습니다', {
    deferIfAction: true,
    onDismiss: () => calls.push('dismiss-deferred'),
  });

  // Active undo toast stays protected.
  assert.equal(getToastSnapshot().toast?.message, '할 일을 삭제했습니다');
  assert.deepEqual(calls, []);

  // Once the action toast expires, the deferred toast appears for TOAST_PLAIN_DURATION.
  t.mock.timers.tick(TOAST_ACTION_DURATION);
  assert.deepEqual(calls, ['dismiss-action']);
  assert.equal(getToastSnapshot().toast?.message, '동기화를 완료했습니다');

  t.mock.timers.tick(TOAST_PLAIN_DURATION - 1);
  assert.equal(getToastSnapshot().toast?.message, '동기화를 완료했습니다');
  t.mock.timers.tick(1);
  assert.equal(getToastSnapshot().toast, null);
  assert.deepEqual(calls, ['dismiss-action', 'dismiss-deferred']);

  host.unregister();
});

test('deferIfAction flushes after action runs unless onAction shows its own toast, and never defers error/action toasts', () => {
  const host = mountHost();
  const calls: string[] = [];

  // 1) Action runs without showing a toast -> deferred toast shows next.
  showToast('삭제됨', { actionLabel: '실행 취소', onAction: () => calls.push('undo-1') });
  showToast('백그라운드 완료', { deferIfAction: true, onDismiss: () => calls.push('dismiss-bg') });
  assert.equal(triggerActiveToastAction(), true);
  assert.deepEqual(calls, ['undo-1']);
  assert.equal(getToastSnapshot().toast?.message, '백그라운드 완료');
  dismissToast();
  assert.deepEqual(calls, ['undo-1', 'dismiss-bg']);

  // 2) Action shows its own toast -> supersedes deferred toast cleanly.
  showToast('삭제됨 2', {
    actionLabel: '실행 취소',
    onAction: () => showToast('되돌렸습니다'),
  });
  showToast('밀린 알림', { deferIfAction: true, onDismiss: () => calls.push('dropped-deferred') });
  assert.equal(triggerActiveToastAction(), true);
  assert.equal(getToastSnapshot().toast?.message, '되돌렸습니다');
  assert.deepEqual(calls, ['undo-1', 'dismiss-bg', 'dropped-deferred']);
  dismissToast();

  // 3) Error or action toasts are never deferred even when deferIfAction is set.
  showToast('삭제됨 3', { actionLabel: '실행 취소', onAction: () => {} });
  showToast('오류가 발생했습니다', { tone: 'error', deferIfAction: true });
  assert.equal(getToastSnapshot().toast?.message, '오류가 발생했습니다');
  dismissToast();

  // 4) Default (deferIfAction omitted/false) replaces immediately as before.
  showToast('삭제됨 4', { actionLabel: '실행 취소', onAction: () => {} });
  showToast('즉시 교체');
  assert.equal(getToastSnapshot().toast?.message, '즉시 교체');
  dismissToast();

  host.unregister();
});

test('a failed local save shows the storage warning, at most once every 10 seconds, and never for reads', () => {
  const host = mountHost();
  try {
    dismissToast();
    warnLocalWrite('read', 1_000_000);
    assert.equal(getToastSnapshot().toast, null);
    warnLocalWrite('write', 1_000_000);
    assert.equal(getToastSnapshot().toast?.message, '기기에 저장하지 못했어요. 저장 공간을 확인해 주세요.');
    assert.equal(getToastSnapshot().toast?.tone, 'error');
    dismissToast();
    warnLocalWrite('write', 1_005_000);
    assert.equal(getToastSnapshot().toast, null);
    warnLocalWrite('write', 1_010_000);
    assert.equal(getToastSnapshot().toast?.tone, 'error');
    dismissToast();
  } finally { host.unregister(); }
});
