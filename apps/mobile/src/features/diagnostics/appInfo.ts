import * as Application from 'expo-application';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { Platform } from 'react-native';

import FocusLiveNotification from '../../../modules/focus-live-notification';
import { chipReportLine, type ChipStatus } from '../focus/chipStatus';

export interface AppInfo {
  /** "1.9.0 · 10900" */
  version: string;
  /** "a1b2c3d4 · 11월 24일" for an over-the-air update, "처음 설치 상태" for the code inside the APK. */
  update: string;
}

const dateLabel = (date: Date) => `${date.getMonth() + 1}월 ${date.getDate()}일`;

export function appInfo(): AppInfo {
  const name = Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? '?';
  const code = Application.nativeBuildVersion;
  let update = '처음 설치 상태';
  try {
    if (Updates.isEnabled && !Updates.isEmbeddedLaunch && Updates.updateId) {
      const created = Updates.createdAt;
      update = Updates.updateId.slice(0, 8) + (created && !Number.isNaN(created.getTime()) ? ' · ' + dateLabel(created) : '');
    }
  } catch {
    // expo-updates is absent in some development builds.
  }
  return { version: code ? name + ' · ' + code : name, update };
}

/** Android's view of the status-bar timer; null on web and on an APK from before the check existed. */
export function readChipStatus(): ChipStatus | null {
  try {
    return FocusLiveNotification?.chipStatus?.() ?? null;
  } catch {
    return null;
  }
}

/** The lines a copied error report or backup starts with. */
export function versionLines(): string[] {
  const info = appInfo();
  let updateId: string | null = null;
  let runtime: string | null = null;
  try {
    updateId = Updates.isEmbeddedLaunch ? null : Updates.updateId;
    runtime = Updates.runtimeVersion;
  } catch {
    // Same as above.
  }
  return [
    '앱 ' + info.version,
    '업데이트 ' + (updateId ?? info.update) + (runtime ? ' (런타임 ' + runtime + ')' : ''),
    Platform.OS + ' ' + String(Platform.Version),
    ...(Platform.OS === 'android' ? [chipReportLine(readChipStatus())] : []),
  ];
}
