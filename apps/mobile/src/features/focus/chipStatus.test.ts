import assert from 'node:assert/strict';
import { test } from 'node:test';

import { chipReportLine, chipSummary, type ChipStatus } from './chipStatus.ts';

const ok: ChipStatus = {
  sdk: 36, maker: 'Google', oneUi: null, supported: true, notificationsOn: true, channelOn: true, liveAllowed: true, promotable: true,
  samsungAllApps: -1,
};
const galaxy: ChipStatus = { ...ok, maker: 'samsung', oneUi: '8.5', liveAllowed: false, samsungAllApps: 0 };

test('the summary names the first condition that keeps the timer out of the status bar', () => {
  assert.deepEqual(chipSummary(null), { label: '확인할 수 없음', fixable: false });
  assert.deepEqual(chipSummary({ ...ok, sdk: 35, supported: false }), { label: 'Android 16부터 표시', fixable: false });
  assert.deepEqual(chipSummary({ ...ok, notificationsOn: false, liveAllowed: false }), { label: '알림 권한 꺼짐', fixable: true });
  assert.deepEqual(chipSummary({ ...ok, channelOn: false }), { label: '타이머 알림 꺼짐', fixable: true });
  assert.deepEqual(chipSummary({ ...ok, liveAllowed: false }), { label: '실시간 알림 꺼짐', fixable: true });
  assert.deepEqual(chipSummary({ ...ok, promotable: false }), { label: '표시할 수 없는 환경이에요', fixable: false });
  assert.deepEqual(chipSummary(ok), { label: '사용 가능', fixable: false });
  // No timer has run yet: nothing is known to be wrong.
  assert.deepEqual(chipSummary({ ...ok, promotable: null }), { label: '사용 가능', fixable: false });
});

test('a Galaxy is judged by its One UI version, not by the answer it gives to Android', () => {
  assert.deepEqual(chipSummary(galaxy), { label: '사용 가능', fixable: false });
  assert.deepEqual(chipSummary({ ...galaxy, sdk: 37, oneUi: '9.0' }), { label: '사용 가능', fixable: false });
  assert.deepEqual(chipSummary({ ...galaxy, oneUi: '8.0' }), { label: 'One UI 8.5부터 표시', fixable: false });
  assert.deepEqual(chipSummary({ ...galaxy, oneUi: '8.0', samsungAllApps: 1 }), { label: '사용 가능', fixable: false });
  assert.deepEqual(chipSummary({ ...galaxy, notificationsOn: false }), { label: '알림 권한 꺼짐', fixable: true });
});

test('the report line carries every condition', () => {
  assert.equal(chipReportLine(galaxy), '상태바 타이머 sdk=36 samsung OneUI 8.5 notif=1 channel=1 live=0 promotable=1 allApps=0');
  assert.equal(chipReportLine({ ...ok, liveAllowed: false, promotable: null }),
    '상태바 타이머 sdk=36 Google notif=1 channel=1 live=0 promotable=?');
  assert.equal(chipReportLine(null), '상태바 타이머 확인 불가');
});
