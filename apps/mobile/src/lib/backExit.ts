import { dismissToast, endUndo, getToastSnapshot, showToast } from './toast.ts';

export const BACK_EXIT_MESSAGE = '한 번 더 뒤로 가면 앱이 종료돼요';

/** Android's Back gesture starts this close to a side edge (dp); the app sees its first touch, but never its end. */
const BACK_GESTURE_EDGE = 48;

/** The message on screen is the whole state: a second Back closes the app only while it can be read. */
const asking = () => getToastSnapshot().toast?.message === BACK_EXIT_MESSAGE;

function askOrExit(): boolean {
  if (asking()) {
    // The app may be killed once it is closed, so a delete that its undo still holds back is sent now.
    endUndo();
    dismissToast();
    return false;
  }
  // `blocked` puts an undo or an unread error on hold; it returns when this message goes.
  showToast(BACK_EXIT_MESSAGE, { why: 'blocked' });
  // Nothing could show it (still loading, the crash screen): do not trap the user there.
  return asking();
}

/** Anything other than Back: the next Back asks again. */
export function cancelBackExit(): void {
  if (asking()) dismissToast();
}

/** A touch on the app counts at once, except near a side edge, where it may be the Back gesture itself. */
export function cancelBackExitOnTouch(x: number, width: number): void {
  if (x > BACK_GESTURE_EDGE && x < width - BACK_GESTURE_EDGE) cancelBackExit();
}

interface BackSource {
  addEventListener(event: 'hardwareBackPress', listener: () => boolean): unknown;
}
interface AppStateSource {
  addEventListener(event: 'change', listener: (state: string) => void): unknown;
}

/**
 * Asks before Back closes the app. React Native runs the newest Back listener first and closes the app when none takes
 * the press. Call this once while the root layout module loads: every screen, sheet and the navigator itself subscribe
 * later, from effects, so this listener is always the last one asked and only sees a Back that would close the app.
 */
export function installBackExit(back: BackSource, appState: AppStateSource): void {
  back.addEventListener('hardwareBackPress', askOrExit);
  appState.addEventListener('change', (state) => {
    if (state !== 'active') cancelBackExit();
  });
}
