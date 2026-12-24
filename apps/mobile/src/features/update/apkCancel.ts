import ApkInstaller from '../../../modules/apk-installer';

let arming: (() => void) | null = null;
/** For apkAuto.ts: drops an arming that is still under way. */
export function onCancelIdleInstall(drop: () => void): void { arming = drop; }

/**
 * Takes back a waiting install before work that starts without the app on screen, a tap on a widget or a notification
 * button: it may start a timer or plan an alert the install knows nothing of. The next time the app is left arms it
 * again. Apart from the rest, as Android may start the JavaScript only for that tap.
 */
export function cancelIdleInstall(): void {
  try {
    arming?.();
    ApkInstaller?.disarmIdleInstall?.();
  } catch {
    // The tap itself must go on.
  }
}
