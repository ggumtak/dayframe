import { dismissToast, endUndo, getToastSnapshot, showToast } from './toast.ts';

export const BACK_EXIT_MESSAGE = '한 번 더 뒤로 가면 앱이 종료돼요';

/** Android's Back gesture starts this close to a side edge (dp); the app sees its first touch, but never its end. */
const BACK_GESTURE_EDGE = 48;
/** A second Back sooner than this came before the message could be read, or waited behind busy JavaScript. */
export const BACK_EXIT_READABLE = 400;
/** With a screen reader on the message stays long enough to be read out. */
export const BACK_EXIT_SPOKEN = 5000;

let askedAt = 0;
let spoken = false;

/** The message on screen is the whole state: a second Back closes the app only while it can be read. */
const asking = () => getToastSnapshot().toast?.message === BACK_EXIT_MESSAGE;

function askOrExit(): boolean {
  if (asking()) {
    if (Math.abs(Date.now() - askedAt) < BACK_EXIT_READABLE) return true;
    // The app may be killed once it is closed, so a delete that its undo still holds back is sent now.
    endUndo();
    dismissToast();
    return false;
  }
  // `blocked` puts an undo or an unread error on hold; it returns when this message goes.
  showToast(BACK_EXIT_MESSAGE, { why: 'blocked', ...(spoken ? { duration: BACK_EXIT_SPOKEN } : {}) });
  askedAt = Date.now();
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
interface ScreenReaderSource {
  isScreenReaderEnabled(): Promise<boolean>;
  addEventListener(event: 'screenReaderChanged', listener: (on: boolean) => void): unknown;
}

/**
 * Asks before Back closes the app. React Native runs the newest Back listener first and closes the app when none takes
 * the press. Call this once before Expo Router is even loaded: the navigator and every screen subscribe later, from
 * effects, so this listener is always the last one asked and only sees a Back that would close the app. The root layout
 * would be too late when it loads in its own chunk, because the navigator does not wait for it.
 */
export function installBackExit(back: BackSource, appState: AppStateSource, reader: ScreenReaderSource): void {
  back.addEventListener('hardwareBackPress', askOrExit);
  appState.addEventListener('change', (state) => {
    if (state !== 'active') cancelBackExit();
  });
  // Known before any Back, so a press never waits for it.
  let heard = false;
  reader.addEventListener('screenReaderChanged', (on) => { heard = true; spoken = on; });
  reader.isScreenReaderEnabled().then((on) => { if (!heard) spoken = on; }, () => {});
}
