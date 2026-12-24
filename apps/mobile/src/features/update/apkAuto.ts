import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import * as Application from 'expo-application';
import { File, Paths } from 'expo-file-system';
import * as Notifications from 'expo-notifications';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import ApkInstaller from '../../../modules/apk-installer';
import { createApkAuto, parseApkRecord } from './apkAutoModel';
import { onCancelIdleInstall } from './apkCancel';
import { readyToClose } from './apkHold';
import { downloadApk } from './installer';
import type { ReleaseInfo } from './version';

/** Apart from the file a tapped update downloads, so that neither overwrites the other. */
const file = () => new File(Paths.cache, 'dayframe-auto-update.apk');

const RECORD_KEY = 'dayframe-apk-auto-v1';
const rings = new Set<() => unknown[] | Promise<unknown[]>>();

/** Adds times (ms) at which the app must be able to ring, besides its scheduled notifications. */
export function addRingTimes(read: () => unknown[] | Promise<unknown[]>): () => void {
  rings.add(read);
  return () => { rings.delete(read); };
}

async function ringTimes(): Promise<unknown[]> {
  const [alerts, ...others] = await Promise.all([Notifications.getAllScheduledNotificationsAsync(), ...[...rings].map((read) => read())]);
  return [...alerts.map(({ trigger }) => (trigger as { value?: unknown } | null)?.value), ...others.flat()];
}

const auto = createApkAuto({
  now: Date.now,
  active: () => AppState.currentState === 'active',
  // An unknown build number (NaN) is above no release, so nothing is fetched then.
  installedBuild: () => Number(Application.nativeBuildVersion ?? NaN),
  readyToClose: () => readyToClose('idle'),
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
  recall: async () => parseApkRecord(await AsyncStorage.getItem(RECORD_KEY)),
  remember: (record) => AsyncStorage.setItem(RECORD_KEY, JSON.stringify(record)),
});

onCancelIdleInstall(auto.drop);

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
    // Once start-up has settled, what earlier updates left behind.
    const timer = setTimeout(() => {
      void auto.tidy().catch(() => {});
      void ApkInstaller?.cleanUpSessions?.().catch(() => {});
    }, 5000);
    return () => {
      subscription.remove();
      clearTimeout(timer);
    };
  }, []);
}
