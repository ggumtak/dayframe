import guard from '../../../modules/focus-app-guard';
import live from '../../../modules/focus-live-notification';

/**
 * Takes back what the timer handed to Android: app blocking, quiet notifications, the earphone chime, the break
 * banners and the live notification. While the app is closed nothing else does when a widget or an alert ends the session.
 */
export function releaseFocus(): void {
  for (const release of [
    () => guard?.setFocusUntil(0),
    () => guard?.setFocusQuietUntil?.(0),
    () => live?.setChimes?.('[]'),
    () => live?.setBreakBanners?.('[]'),
    () => live?.dismiss(),
  ]) {
    try { release(); } catch { /* One that fails must not keep the others. */ }
  }
}
