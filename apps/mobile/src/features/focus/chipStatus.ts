/** What Android reports about the status-bar timer; mirrors `FocusChipStatus` of the native module. */
export interface ChipStatus {
  sdk: number;
  maker: string;
  oneUi: string | null;
  supported: boolean;
  notificationsOn: boolean;
  channelOn: boolean;
  liveAllowed: boolean;
  promotable: boolean | null;
  /** One UI's developer option "모든 앱의 실시간 정보 보기": 1 on, 0 off, -1 absent, -2 unreadable. */
  samsungAllApps: number;
}

export interface ChipSummary {
  /** One short phrase for the 설정 > 정보 row. */
  label: string;
  /** True when a switch in the phone's notification settings is what stands in the way. */
  fixable: boolean;
}

/** `status` is null on the web build and on an APK from before the check existed. */
export function chipSummary(status: ChipStatus | null): ChipSummary {
  if (!status) return { label: '확인할 수 없음', fixable: false };
  if (!status.supported) return { label: 'Android 16부터 표시', fixable: false };
  if (!status.notificationsOn) return { label: '알림 권한 꺼짐', fixable: true };
  if (!status.channelOn) return { label: '타이머 알림 꺼짐', fixable: true };
  if (status.promotable === false) return { label: '표시할 수 없는 환경이에요', fixable: false };
  if (status.maker.toLowerCase() === 'samsung') {
    // A Galaxy answers "not allowed" to Android's own question even while it shows the chip, so that answer
    // is not used here. Before One UI 8.5 the chip exists only with the developer option on.
    const early = status.oneUi !== null && Number.parseFloat(status.oneUi) < 8.5;
    return { label: early && status.samsungAllApps !== 1 ? 'One UI 8.5부터 표시' : '사용 가능', fixable: false };
  }
  if (!status.liveAllowed) return { label: '실시간 알림 꺼짐', fixable: true };
  return { label: '사용 가능', fixable: false };
}

/** One line for the copied error log, so a report shows at a glance which condition failed. */
export function chipReportLine(status: ChipStatus | null): string {
  if (!status) return '상태바 타이머 확인 불가';
  const flag = (value: boolean | null) => (value === null ? '?' : value ? '1' : '0');
  return [
    '상태바 타이머',
    'sdk=' + status.sdk,
    status.maker + (status.oneUi ? ' OneUI ' + status.oneUi : ''),
    'notif=' + flag(status.notificationsOn),
    'channel=' + flag(status.channelOn),
    'live=' + flag(status.liveAllowed),
    'promotable=' + flag(status.promotable),
    ...(status.samsungAllApps === -1 ? [] : ['allApps=' + status.samsungAllApps]),
  ].join(' ');
}
