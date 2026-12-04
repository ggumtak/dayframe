import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { api } from '@/lib/api';
import { env, isConfigured } from '@/lib/env';

import { fetchGithubRelease, type InstalledApp, isTrustedApkUrl, newestRelease, readableNotes, type ReleaseInfo } from './version';

export function installedApp(): InstalledApp {
  const build = Number(Application.nativeBuildVersion);
  return {
    version: Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? null,
    // The web build has no Android build number to compare against.
    build: Platform.OS === 'android' && Number.isInteger(build) && build > 0 ? build : null,
  };
}

async function fromBackend(): Promise<ReleaseInfo | null> {
  if (!isConfigured) return null;
  const release = await api.appVersion();
  return {
    version: release.latestVersion, versionCode: release.versionCode, minSupportedVersion: release.minSupportedVersion,
    notes: readableNotes(release.releaseNotes), apkUrl: isTrustedApkUrl(release.apkDownloadUrl, env.githubRepo) ? release.apkDownloadUrl : null,
    source: 'backend',
  };
}

async function fromGithub(): Promise<ReleaseInfo | null> {
  return fetchGithubRelease(env.githubRepo);
}

/** An older backend row must not hide a newly published GitHub APK. */
export async function fetchLatestRelease(): Promise<ReleaseInfo | null> {
  const [backend, github] = await Promise.allSettled([fromBackend(), fromGithub()]);
  const result = newestRelease(
    backend.status === 'fulfilled' ? backend.value : null,
    github.status === 'fulfilled' ? github.value : null,
  );
  if (!result && github.status === 'rejected') throw github.reason;
  if (!result && backend.status === 'rejected') throw backend.reason;
  return result;
}
