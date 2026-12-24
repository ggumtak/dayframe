import NetInfo from '@react-native-community/netinfo';
import { File, Paths } from 'expo-file-system';
import * as Notifications from 'expo-notifications';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import ApkInstaller from '../../../modules/apk-installer';
import { createApkAuto } from './apkAutoModel';
import { downloadApk } from './installer';
import type { ReleaseInfo } from './version';

/** Apart from the file a tapped update downloads, so that neither overwrites the other. */
const file = () => new File(Paths.cache, 'dayframe-auto-update.apk');

const holds = new Set<() => boolean>();
const rings = new Set<() => unknown[] | Promise<unknown[]>>();

/** Keeps updates from closing the app while `busy` answers true, e.g. a running timer or unsaved text. Undo with the result. */
export function holdApkInstall(busy: () => boolean): () => void {
  holds.add(busy);
  return () => { holds.delete(busy); };
}

/** Adds times (ms) at which the app must be able to ring, besides its scheduled notifications. */
export function addRingTimes(read: () => unknown[] | Promise<unknown[]>): () => void {
  rings.add(read);
  return () => { rings.delete(read); };
}

/** A check that fails counts as busy. */
const held = () => {
  try {
    return [...holds].some((busy) => busy());
  } catch {
    return true;
  }
};

async function ringTimes(): Promise<unknown[]> {
  const [alerts, ...others] = await Promise.all([Notifications.getAllScheduledNotificationsAsync(), ...[...rings].map((read) => read())]);
  return [...alerts.map(({ trigger }) => (trigger as { value?: unknown } | null)?.value), ...others.flat()];
}

const auto = createApkAuto({
  now: Date.now,
  active: () => AppState.currentState === 'active',
  busy: held,
  silent: () => ApkInstaller?.silentInstall?.() ?? 'old-build',
  freeNetwork: async () => {
    const { type, isInternetReachable, details } = await NetInfo.fetch();
    return (type === 'wifi' || type === 'ethernet') && isInternetReachable !== false && !details?.isConnectionExpensive;
  },
  ringTimes,
  saved: () => (file().exists ? file().uri : null),
  download: async (release, signal) => (await downloadApk(release, () => {}, signal, file())).uri,
  remove: () => { if (file().exists) file().delete(); },
  refusal: (uri, build) => ApkInstaller!.refusal!(uri, build),
  arm: (...args) => ApkInstaller!.armIdleInstall!(...args),
  disarm: () => ApkInstaller?.disarmIdleInstall?.(),
});

/** Takes back a waiting install at once. For work that starts without the app on screen (widget, notification button). */
export const cancelIdleInstall = (): void => auto.hold();

/** The already downloaded and checked APK of that release, or null. */
export function readyApk(release: ReleaseInfo): File | null {
  const uri = auto.readyFor(release);
  if (!uri) return null;
  const found = new File(uri);
  return found.exists ? found : null;
}

/** Fetches `release` ahead and installs it once the app is out of use. Null: nothing newer, or an update by hand is running. */
export function useApkAuto(release: ReleaseInfo | null): void {
  useEffect(() => { void auto.aim(release); }, [release]);
  useEffect(() => {
    if (!ApkInstaller?.silentInstall) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void auto.entered();
      else if (state === 'background') void auto.left();
    });
    // The process may have been started for the app while an install was still waiting.
    if (AppState.currentState === 'active') void auto.entered();
    const timer = setTimeout(() => { void ApkInstaller?.cleanUpSessions?.().catch(() => {}); }, 5000);
    return () => {
      subscription.remove();
      clearTimeout(timer);
    };
  }, []);
}
