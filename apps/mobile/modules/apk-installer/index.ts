import { requireOptionalNativeModule } from 'expo';

export interface ApkInfo {
  packageName: string;
  versionCode: number;
  versionName: string | null;
  /** Whether the file is signed by the installed app's key; null when the platform could not tell. */
  signerMatches: boolean | null;
}

interface ApkInstaller {
  canInstallPackages(): boolean;
  openInstallPermissionSettings(): void;
  /** Reads a downloaded APK. Null when the file is not a readable package. */
  inspect(fileUri: string): ApkInfo | null;
  /** Opens Android's installer, which asks the user. */
  install(contentUri: string): void;

  // Missing in older APKs: ask `silentInstall` before using the others.
  /** 'yes' when Android is expected to install an update without a tap, else why not. */
  silentInstall?(): 'yes' | 'old-android' | 'no-permission' | 'other-owner';
  /** Why the file must not be installed as that build of this app; null when it may. Reads the whole file. */
  refusal?(fileUri: string, versionCode: number): Promise<string | null>;
  /**
   * Installs at once. Without a tap the process ends before this resolves; otherwise 'prompted' (Android's own
   * confirmation is open), 'refused:<why>' or the name of Android's failure.
   */
  installSession?(fileUri: string, versionCode: number): Promise<string>;
  /** Installs once the screen is off and nothing of the app runs. 'armed', or why not. Times are ms since the epoch. */
  armIdleInstall?(fileUri: string, versionCode: number, delayMs: number, expiresAt: number, quietTimes: number[]): Promise<string>;
  disarmIdleInstall?(): void;
  /** Whether a player runs or the widget's quick-add popup is open: an install would cut it off. */
  holdsInstall?(): boolean;
  /** Why the last idle install has not happened, for diagnostics. */
  lastIdleInstall?(): string | null;
  /** Frees the half-written sessions of an earlier process. */
  cleanUpSessions?(): Promise<void>;
}

/** Android only. Null on iOS, on the web, and in builds made before the module was added. */
export default requireOptionalNativeModule<ApkInstaller>('DayframeApkInstaller');
