import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  dismissToast, getToastSnapshot, newToastHostId, registerToastHost, showToast, triggerActiveToastAction,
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
