import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  dismissToast, endUndo, getToastSnapshot, newToastHostId, registerToastHost, showToast,
  TOAST_ACTION_DURATION, TOAST_ERROR_DURATION, TOAST_MAX_DURATION, TOAST_PLAIN_DURATION, TOAST_RESUME_DURATION,
  TOAST_UNDO_LIMIT, toastDurationFor, toastLinesFor, triggerActiveToastAction, triggerActiveToastExtra, warnLocalWrite,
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

test('the second choice runs once, closes the toast and does not undo', () => {
  const host = mountHost();
  const calls: string[] = [];
  showToast('6/8회 기록했습니다.', {
    actionLabel: '실행 취소', onAction: () => calls.push('undo'), onDismiss: () => calls.push('dismiss'),
    extra: { label: '직접 입력', onPress: () => calls.push('type') },
  });
  assert.ok(triggerActiveToastExtra());
  assert.deepEqual(calls, ['dismiss', 'type']);
  assert.equal(getToastSnapshot().toast, null);
  assert.equal(triggerActiveToastExtra(), false);
  assert.equal(triggerActiveToastAction(), false);
  host.unregister();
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

test('a background message queues a plain toast behind an active action toast until expiry or dismiss', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const host = mountHost();
  const calls: string[] = [];

  showToast('할 일을 삭제했습니다', {
    actionLabel: '실행 취소',
    onAction: () => calls.push('undo'),
    onDismiss: () => calls.push('dismiss-action'),
  });
  showToast('동기화를 완료했습니다', {
    why: 'background',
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

test('a background message flushes after action runs unless onAction shows its own toast, and never defers error/action toasts', () => {
  const host = mountHost();
  const calls: string[] = [];

  // 1) Action runs without showing a toast -> deferred toast shows next.
  showToast('삭제됨', { actionLabel: '실행 취소', onAction: () => calls.push('undo-1') });
  showToast('백그라운드 완료', { why: 'background', onDismiss: () => calls.push('dismiss-bg') });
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
  showToast('밀린 알림', { why: 'background', onDismiss: () => calls.push('dropped-deferred') });
  assert.equal(triggerActiveToastAction(), true);
  assert.equal(getToastSnapshot().toast?.message, '되돌렸습니다');
  assert.deepEqual(calls, ['undo-1', 'dismiss-bg', 'dropped-deferred']);
  dismissToast();

  // 3) Error or action toasts are never deferred even when `why` is background.
  showToast('삭제됨 3', { actionLabel: '실행 취소', onAction: () => {} });
  showToast('오류가 발생했습니다', { tone: 'error', why: 'background' });
  assert.equal(getToastSnapshot().toast?.message, '오류가 발생했습니다');
  dismissToast();
  dismissToast();

  // 4) Default (no reason) shows at once.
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
  showToast('최대 3개까지예요.', { why: 'blocked' });
  assert.equal(triggerActiveToastAction(), true);
  assert.deepEqual(calls, ['undo']);
  assert.equal(getToastSnapshot().toast?.message, '최대 3개까지예요.');
  dismissToast();
  assert.equal(getToastSnapshot().toast, null);
  assert.equal(triggerActiveToastAction(), false);

  // A newer action commits the covered one, exactly once.
  calls.length = 0;
  remove();
  showToast('최대 3개까지예요.', { why: 'blocked' });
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

test('a longer undo keeps all its time after a reason, and an error may wait for it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const host = mountHost();
  const undo = { actionLabel: '실행 취소', onAction: () => {}, duration: 10_000, othersWait: true };
  showToast('할 일 3개를 삭제했어요', undo);
  t.mock.timers.tick(1000);
  showToast('최대 3개까지예요.', { why: 'blocked' });
  t.mock.timers.tick(TOAST_PLAIN_DURATION);
  assert.equal(getToastSnapshot().toast?.message, '할 일 3개를 삭제했어요');
  t.mock.timers.tick(8999);
  assert.equal(getToastSnapshot().toast?.message, '할 일 3개를 삭제했어요');
  t.mock.timers.tick(1);
  assert.equal(getToastSnapshot().toast, null);

  showToast('할 일 2개를 삭제했어요', undo);
  showToast('저장하지 못했어요.', { tone: 'error' });
  assert.equal(getToastSnapshot().toast?.message, '할 일 2개를 삭제했어요');
  // Also while the undo has stepped aside for a reason.
  showToast('최대 3개까지예요.', { why: 'blocked' });
  t.mock.timers.tick(TOAST_PLAIN_DURATION);
  assert.equal(getToastSnapshot().toast?.message, '할 일 2개를 삭제했어요');
  t.mock.timers.tick(10_000);
  assert.equal(getToastSnapshot().toast?.message, '저장하지 못했어요.');
  dismissToast();
  host.unregister();
});

test('an undo that makes others wait is ended early only by the next undo', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const host = mountHost();
  let sent = 0, opened = 0;
  const remove = () => showToast('할 일 3개를 삭제했어요', {
    actionLabel: '실행 취소', onAction: () => {}, duration: 10_000, othersWait: true, onDismiss: () => { sent++; },
  });
  const open = { onAction: () => { opened++; } };
  for (const [message, options] of [
    ['서버 오류가 났어요', { tone: 'error', actionLabel: '확인', ...open }], ['AI 제안이 준비되었습니다.', { actionLabel: '확인', ...open }],
    ['루틴을 기록했어요.', { why: 'background' }], ['파일을 저장했어요.', { why: 'unseen' }], ['바꿨어요.', {}],
  ] as const) {
    sent = 0;
    remove();
    t.mock.timers.tick(1000);
    showToast(message, options);
    assert.deepEqual([getToastSnapshot().toast?.message, sent], ['할 일 3개를 삭제했어요', 0], message);
    // Its turn comes when the undo is over, not before.
    t.mock.timers.tick(8999);
    assert.equal(sent, 0, message);
    t.mock.timers.tick(1);
    assert.deepEqual([getToastSnapshot().toast?.message, sent], [message, 1]);
    if ('actionLabel' in options) assert.equal(triggerActiveToastAction(), true);
    else dismissToast();
  }
  assert.equal(opened, 2);

  // A reason with a button steps in, and gives the undo back.
  sent = 0;
  remove();
  showToast('이미 지난 날짜예요.', { why: 'blocked', actionLabel: '날짜 변경', ...open });
  assert.equal(getToastSnapshot().toast?.message, '이미 지난 날짜예요.');
  showToast('서버 오류가 났어요', { tone: 'error', actionLabel: '확인', ...open });
  showToast('바꿨어요.');
  dismissToast();
  assert.deepEqual([getToastSnapshot().toast?.message, sent], ['할 일 3개를 삭제했어요', 0]);
  // The owner's next undoable action takes over, then what waited.
  showToast('우유 완료', { actionLabel: '실행 취소', onAction: () => {} });
  assert.deepEqual([getToastSnapshot().toast?.message, sent], ['우유 완료', 1]);
  dismissToast();
  assert.equal(getToastSnapshot().toast?.message, '서버 오류가 났어요');
  dismissToast();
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

test('an older undo ends when a message may report a newer change, on screen and for Ctrl+Z', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const host = mountHost();
  // The timeline sets 60 minutes, then the task menu sets 120 with a plain message.
  let minutes = 60;
  const sixty = () => showToast('소요 시간 · 60분', { actionLabel: '실행 취소', onAction: () => { minutes = 30; } });
  for (const why of [undefined, 'unseen'] as const) {
    minutes = 60;
    sixty();
    minutes = 120;
    showToast('소요 시간을 120분으로 설정했습니다.', { why });
    assert.equal(triggerActiveToastAction(), false, 'Ctrl+Z must not reach the older undo');
    dismissToast();
    assert.equal(getToastSnapshot().toast, null, 'the older undo must not return');
    assert.equal(minutes, 120);
  }

  // A delete it was holding is sent, once, also when the undo had already stepped aside.
  let sent = 0;
  const remove = () => showToast('삭제했습니다.', { actionLabel: '실행 취소', onAction: () => {}, onDismiss: () => { sent++; } });
  remove();
  showToast('미분류로 옮겼습니다.');
  assert.equal(sent, 1);
  dismissToast();
  remove();
  showToast('최대 3개까지예요.', { why: 'blocked' });
  assert.equal(sent, 1);
  showToast('미분류로 옮겼습니다.');
  assert.equal(sent, 2);
  dismissToast();
  assert.equal(getToastSnapshot().toast, null);
  t.mock.timers.tick(60_000);
  assert.equal(sent, 2);
  host.unregister();
});

test('an error covered before it could be read comes back, a read one does not', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const host = mountHost();
  const done = (title: string) => showToast(title + ' 완료', { cheer: true, actionLabel: '실행 취소', onAction: () => {} });
  const refused = () => showToast('요청을 처리하지 못했습니다.', { tone: 'error' });

  // A is refused, B and C are ticked right after.
  refused();
  t.mock.timers.tick(100);
  done('둘째');
  assert.equal(getToastSnapshot().toast?.message, '둘째 완료', 'the undo is there at once');
  done('셋째');
  showToast('루틴을 기록했어요.', { why: 'background' });
  t.mock.timers.tick(TOAST_ACTION_DURATION);
  assert.equal(getToastSnapshot().toast?.tone, 'error');
  t.mock.timers.tick(TOAST_ERROR_DURATION);
  assert.equal(getToastSnapshot().toast, null);

  refused();
  showToast('최대 3개까지예요.', { why: 'blocked' });
  dismissToast();
  assert.equal(getToastSnapshot().toast?.tone, 'error');
  t.mock.timers.tick(3000);
  done('넷째');
  dismissToast();
  assert.equal(getToastSnapshot().toast, null, 'read already');

  // Of two errors only the newer one shows.
  refused();
  showToast('저장하지 못했어요.', { tone: 'error' });
  dismissToast();
  assert.equal(getToastSnapshot().toast, null);
  host.unregister();
});

test('ending the undo sends what it held back once, on screen or stepped aside, and leaves other messages', () => {
  const root = mountHost();
  let sent = 0;
  const remove = () => showToast('삭제했습니다.', { actionLabel: '실행 취소', onAction: () => assert.fail(), onDismiss: () => { sent += 1; } });
  remove();
  showToast('휴식이 끝났습니다.', { why: 'background' });
  // A sheet opened and closed again only carries the undo.
  mountHost().unregister();
  assert.equal(sent, 0);
  endUndo();
  assert.equal(sent, 1);
  assert.equal(getToastSnapshot().toast?.message, '휴식이 끝났습니다.');
  endUndo();
  assert.equal(getToastSnapshot().toast?.message, '휴식이 끝났습니다.');
  dismissToast();

  remove();
  showToast('최대 3개', { why: 'blocked' });
  endUndo();
  assert.equal(sent, 2);
  dismissToast();
  assert.equal(getToastSnapshot().toast, null);
  assert.equal(sent, 2);
  assert.equal(triggerActiveToastAction(), false);
  root.unregister();
});

test('a covered error comes back once, and never after the same thing worked', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const host = mountHost();
  const done = (title: string) => showToast(title + ' 완료', { actionLabel: '실행 취소', onAction: () => {} });
  const refused = () => showToast('요청을 처리하지 못했습니다.', { tone: 'error' });
  const message = () => getToastSnapshot().toast?.message ?? null;

  // Every check-off within the first seconds of the error on screen must not start it over.
  refused();
  done('빨래');
  dismissToast();
  assert.equal(message(), '요청을 처리하지 못했습니다.');
  t.mock.timers.tick(500);
  done('청소');
  dismissToast();
  assert.equal(message(), null, 'it came back once already');

  // The refused action done again.
  done('우유');
  refused();
  t.mock.timers.tick(500);
  done('우유');
  dismissToast();
  assert.equal(message(), null);

  // The same, refused only after another action, and after something else had covered the error.
  done('우유');
  done('창문');
  refused();
  done('분리수거');
  done('우유');
  dismissToast();
  assert.equal(message(), null);

  // A plain success, at once or while the error waits behind an undo.
  refused();
  showToast('동기화를 완료했습니다.', { why: 'unseen' });
  dismissToast();
  assert.equal(message(), null);
  refused();
  done('화분');
  showToast('동기화를 완료했습니다.');
  dismissToast();
  assert.equal(message(), null);

  // A newer refusal is a new error and gets its own turn.
  refused();
  done('설거지');
  dismissToast();
  assert.equal(message(), '요청을 처리하지 못했습니다.');
  dismissToast();
  host.unregister();
});

test('no copy of the full disk warning ends the undo on screen', () => {
  const source = readFileSync(new URL('../data/client.ts', import.meta.url), 'utf8');
  assert.match(source, /기기에 저장하지 못했어요[^\n]*tone: 'error', why: 'blocked' \}/);
});

test('a full disk leaves the undo on screen usable', () => {
  const host = mountHost();
  showToast('우유 사기 완료', { actionLabel: '실행 취소', onAction: () => {} });
  warnLocalWrite('write', 2_000_000);
  assert.equal(getToastSnapshot().toast?.tone, 'error');
  dismissToast();
  assert.equal(getToastSnapshot().toast?.message, '우유 사기 완료');
  dismissToast();
  host.unregister();
});

test('repeated blocked taps, or a clock set back, cannot hold a delete unsent for ever', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10_000_000 });
  const host = mountHost();
  let sent = 0;
  const remove = () => showToast('삭제했습니다.', { actionLabel: '실행 취소', onAction: () => {}, onDismiss: () => { sent++; } });
  remove();
  for (let passed = 0; passed < TOAST_UNDO_LIMIT; passed += 1500) {
    showToast('최대 3개까지예요.', { why: 'blocked' });
    t.mock.timers.tick(1500);
  }
  showToast('최대 3개까지예요.', { why: 'blocked' });
  assert.equal(sent, 1);
  dismissToast();
  assert.equal(getToastSnapshot().toast, null);

  remove();
  t.mock.timers.setTime(5_000_000);
  showToast('최대 3개까지예요.', { why: 'blocked' });
  assert.equal(sent, 2);
  dismissToast();
  host.unregister();
});

test('only "제목 완료" is cut to one line; the next task, a date and an error keep their text', () => {
  assert.equal(toastLinesFor({ message: '분기 보고서 제출 완료', cheer: true }, true), 1);
  assert.equal(toastLinesFor({ message: '완료 · 다음 할 일 분기 보고서 제출', cheer: true }, false), 3);
  assert.equal(toastLinesFor({ message: '다음 일정: 내일 오후 7:00 · 하위 작업 3개 초기화', cheer: true }, false), 3);
  assert.equal(toastLinesFor({ message: '저장하지 못했어요.', tone: 'error' }, false), 4);
  assert.equal(toastLinesFor({ message: '저장하지 못했어요.', tone: 'error' }, true), 6);
});
