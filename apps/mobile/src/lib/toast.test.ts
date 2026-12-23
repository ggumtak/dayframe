import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  dismissToast, getToastSnapshot, newToastHostId, registerToastHost, showToast,
  TOAST_ACTION_DURATION, TOAST_ERROR_DURATION, TOAST_MAX_DURATION, TOAST_PLAIN_DURATION, TOAST_RESUME_DURATION,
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

test('a short plain toast leaves in 2 s, a longer one gets reading time, an undo keeps 5.5 s, an error 6 s', (t) => {
  assert.equal(TOAST_PLAIN_DURATION, 2000);
  assert.equal(TOAST_ERROR_DURATION, 6000);
  assert.equal(TOAST_ACTION_DURATION, 5500);
  const undo = { actionLabel: '실행 취소', onAction: () => {} };
  assert.equal(toastDurationFor({ message: '저장했어요.' }), TOAST_PLAIN_DURATION);
  const reason = '휴대폰 설정의 ‘방해 금지 접근 허용’에서 Dayframe을 켜 주세요.';
  assert.ok(toastDurationFor({ message: reason }) >= 4000 && toastDurationFor({ message: reason }) <= TOAST_MAX_DURATION);
  assert.equal(toastDurationFor({ message: '가'.repeat(200) }), TOAST_MAX_DURATION);
  assert.equal(toastDurationFor({ message: '실패', tone: 'error' }), TOAST_ERROR_DURATION);
  assert.equal(toastDurationFor({ message: '가'.repeat(200), tone: 'error' }), TOAST_MAX_DURATION);
  assert.equal(toastDurationFor({ message: '삭제했습니다.', ...undo }), TOAST_ACTION_DURATION);
  assert.equal(toastDurationFor({ message: '실패', tone: 'error', ...undo }), TOAST_ACTION_DURATION);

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
  dismissToast();

  // 4) Default (deferIfAction omitted/false) shows at once.
  showToast('삭제됨 4', { actionLabel: '실행 취소', onAction: () => {} });
  showToast('즉시 표시');
  assert.equal(getToastSnapshot().toast?.message, '즉시 표시');
  dismissToast();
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

test('a reason or an error shows at once, and the undo it covered comes back with time to use it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const host = mountHost();
  const calls: string[] = [];
  const remove = () => showToast('삭제했습니다.', {
    cheer: true, actionLabel: '실행 취소', onAction: () => calls.push('undo'), onDismiss: () => calls.push('commit'),
  });

  remove();
  t.mock.timers.tick(TOAST_ACTION_DURATION - 100);
  showToast('최대 3개까지예요.', { why: 'blocked' });
  assert.equal(getToastSnapshot().toast?.message, '최대 3개까지예요.');
  assert.deepEqual(calls, [], 'the delete is not committed while its undo is covered');
  t.mock.timers.tick(TOAST_PLAIN_DURATION);
  assert.equal(getToastSnapshot().toast?.message, '삭제했습니다.');
  assert.equal(getToastSnapshot().carried, true, 'no second cheer');
  t.mock.timers.tick(TOAST_RESUME_DURATION - 1);
  assert.deepEqual(calls, []);
  t.mock.timers.tick(1);
  assert.deepEqual(calls, ['commit'], 'it still ends, once');
  assert.equal(getToastSnapshot().toast, null);
  t.mock.timers.tick(60_000);
  assert.deepEqual(calls, ['commit'], 'no timer is left behind');

  // Several messages in a row cover the same undo, which survives all of them.
  calls.length = 0;
  remove();
  showToast('저장하지 못했어요.', { tone: 'error' });
  showToast('다시 시도해 주세요.', { tone: 'error' });
  dismissToast();
  assert.equal(getToastSnapshot().toast?.message, '삭제했습니다.');
  assert.equal(triggerActiveToastAction(), true);
  assert.deepEqual(calls, ['undo']);

  // The server refused a completion: "완료" must not return after the error.
  showToast('우유 사기 완료', { actionLabel: '실행 취소', onAction: () => calls.push('wrong') });
  showToast('요청을 처리하지 못했습니다.', { tone: 'error' });
  dismissToast();
  assert.equal(getToastSnapshot().toast, null);

  // Ctrl+Z reaches the undo while it is covered.
  calls.length = 0;
  remove();
  showToast('최대 3개까지예요.');
  assert.equal(triggerActiveToastAction(), true);
  assert.deepEqual(calls, ['undo']);
  assert.equal(getToastSnapshot().toast?.message, '최대 3개까지예요.');
  dismissToast();
  assert.equal(getToastSnapshot().toast, null);
  assert.equal(triggerActiveToastAction(), false);

  // A newer action commits the covered one, exactly once.
  calls.length = 0;
  remove();
  showToast('최대 3개까지예요.');
  showToast('완료', { actionLabel: '실행 취소', onAction: () => {} });
  assert.deepEqual(calls, ['commit']);
  dismissToast();
  assert.deepEqual(calls, ['commit']);
  assert.equal(getToastSnapshot().toast, null);
  host.unregister();
});

test('a background message waits for an undo or an error, and for a reason that covers an undo', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const host = mountHost();
  const undo = { actionLabel: '실행 취소', onAction: () => {} };

  showToast('저장하지 못했어요.', { tone: 'error' });
  showToast('루틴을 기록했어요.', { why: 'background' });
  assert.equal(getToastSnapshot().toast?.tone, 'error');
  t.mock.timers.tick(TOAST_ERROR_DURATION);
  assert.equal(getToastSnapshot().toast?.message, '루틴을 기록했어요.');
  dismissToast();

  showToast('삭제했습니다.', undo);
  showToast('최대 3개까지예요.', { why: 'blocked' });
  showToast('루틴을 기록했어요.', { why: 'background' });
  assert.equal(getToastSnapshot().toast?.message, '최대 3개까지예요.');
  dismissToast();
  assert.equal(getToastSnapshot().toast?.message, '삭제했습니다.');
  // Another undo takes over; the waiting message is still not lost.
  showToast('완료', undo);
  dismissToast();
  assert.equal(getToastSnapshot().toast?.message, '루틴을 기록했어요.');
  dismissToast();
  assert.equal(getToastSnapshot().toast, null);
  host.unregister();
});

test('a covered undo is committed, not leaked, when every host goes away', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const host = mountHost();
  let committed = 0;
  showToast('삭제했습니다.', { actionLabel: '실행 취소', onAction: () => {}, onDismiss: () => { committed++; } });
  showToast('저장하지 못했어요.', { tone: 'error' });
  host.unregister();
  showToast('아무도 볼 수 없음');
  assert.equal(committed, 0);
  t.mock.timers.tick(TOAST_MAX_DURATION);
  assert.equal(committed, 1);
  assert.equal(getToastSnapshot().toast, null);
});
