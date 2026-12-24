import * as Application from 'expo-application';
import { File, Paths } from 'expo-file-system';
import * as IntentLauncher from 'expo-intent-launcher';
import { Platform } from 'react-native';

import { env } from '@/lib/env';

import ApkInstaller from '../../../modules/apk-installer';
import { afterSession } from './apkAutoModel';
import { setApkClosing } from './apkClosing';
import { readyToClose, saveForApk } from './apkHold';
import { isStaleApk, isTrustedApkUrl, type ReleaseInfo, UpdateError } from './version';

export { UpdateError };

/** Whether this build can take a downloaded APK through to the system installer. */
export const canSelfUpdate = Platform.OS === 'android';

/** False only when Android will refuse the install until the user allows this app as a source. */
export function hasInstallPermission(): boolean {
  return !canSelfUpdate || !ApkInstaller || ApkInstaller.canInstallPackages();
}

export function openInstallPermissionSettings(): void {
  if (ApkInstaller) ApkInstaller.openInstallPermissionSettings();
  else void IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.MANAGE_UNKNOWN_APP_SOURCES,
    { data: 'package:' + Application.applicationId });
}

const cachedApk = () => new File(Paths.cache, 'dayframe-update.apk');

/**
 * Deletes the APK an earlier update left in the cache (about 57 MB) once it is installed, unreadable or
 * abandoned. Runs once per launch, after start-up has settled.
 */
export function cleanUpDownloadedApk(): void {
  if (!canSelfUpdate) return;
  try {
    const file = cachedApk();
    if (!file.exists) return;
    const installed = Number(Application.nativeBuildVersion);
    const cached = { versionCode: ApkInstaller ? ApkInstaller.inspect(file.uri)?.versionCode ?? null : undefined, modifiedAt: file.modificationTime };
    if (isStaleApk(cached, Number.isInteger(installed) ? installed : null, Date.now())) file.delete();
  } catch {
    // Housekeeping only: the next launch tries again.
  }
}

/** Downloads the release APK into the cache, reporting progress from 0 to 1 (or null when the size is unknown). */
export async function downloadApk(
  release: ReleaseInfo, onProgress: (fraction: number | null) => void, signal: AbortSignal, target = cachedApk(),
): Promise<File> {
  if (!isTrustedApkUrl(release.apkUrl, env.githubRepo)) throw new UpdateError('untrusted', 'Release has no trusted APK link');
  try {
    if (target.exists) target.delete();
    return await File.downloadFileAsync(release.apkUrl, target, {
      idempotent: true, signal,
      onProgress: ({ bytesWritten, totalBytes }) => onProgress(totalBytes > 0 ? Math.min(1, bytesWritten / totalBytes) : null),
    });
  } catch (error) {
    if (signal.aborted) throw new UpdateError('cancelled', 'Download cancelled');
    throw new UpdateError('download', error instanceof Error ? error.message : 'Download failed');
  }
}

const SESSION_ANSWER_MS = 60_000;
/** Long enough to read that the app closes. */
const CLOSING_MS = 2500;

/**
 * Installs without a tap where Android allows it and nothing would be cut off. False: open Android's installer
 * instead, whose question gives the user a last chance to finish what is running.
 */
async function installInSession(file: File, build: number): Promise<boolean> {
  if (!ApkInstaller?.installSession || ApkInstaller.silentInstall?.() !== 'yes') return false;
  const free = async () => !ApkInstaller?.holdsInstall?.() && await readyToClose('tapped');
  if (!await free()) return false;
  setApkClosing(true);
  try {
    await new Promise((resolve) => setTimeout(resolve, CLOSING_MS));
    // Something may have begun meanwhile, from a notification or the widget.
    return await free() && await commitSession(file, build);
  } finally {
    setApkClosing(false);
  }
}

async function commitSession(file: File, build: number): Promise<boolean> {
  if (!ApkInstaller?.installSession) return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let answer: string;
  try {
    // Android may take its time (Play Protect scans); it goes on by itself then.
    const late = new Promise<string>((resolve) => { timer = setTimeout(() => resolve('timeout'), SESSION_ANSWER_MS); });
    answer = await Promise.race([ApkInstaller.installSession(file.uri, build), late]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
  const next = afterSession(answer);
  if (typeof next === 'object') throw new UpdateError(next.failure, 'Install refused: ' + answer);
  return next === 'done';
}

/**
 * Checks that the file is this app, signed by the same key and actually newer, then installs it: without a tap
 * from Android 12 (the app closes), else through Android's installer. Android repeats the signature check itself;
 * checking first gives a clear message instead of the system's generic "App not installed". `expected` is the
 * release's build number.
 */
export async function installApk(file: File, expected?: number | null): Promise<void> {
  const info = ApkInstaller?.inspect(file.uri);
  if (ApkInstaller) {
    const installed = Number(Application.nativeBuildVersion);
    if (!info) throw new UpdateError('unreadable', 'Downloaded file is not a readable APK');
    if (info.packageName !== Application.applicationId) throw new UpdateError('wrong-app', 'APK belongs to ' + info.packageName);
    if (info.signerMatches === false) throw new UpdateError('wrong-signer', 'APK is signed with a different key');
    if (Number.isInteger(installed) && info.versionCode <= installed) throw new UpdateError('not-newer', 'APK is not newer');
    if (expected && info.versionCode !== expected) throw new UpdateError('untrusted', 'APK is not the offered build');
    if (await installInSession(file, info.versionCode)) return;
    await saveForApk();
    ApkInstaller.install(file.contentUri);
    return;
  }
  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
    data: file.contentUri, type: 'application/vnd.android.package-archive', flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
  });
}
