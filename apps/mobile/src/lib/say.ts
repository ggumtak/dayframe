import { endUndo } from './toast.ts';

/*
 * What a sighted user sees happen (a row goes, a timer jumps) and a screen reader user would not notice. No toast:
 * the top-most `ToastHost` keeps this in a live region that is not drawn, since `announceForAccessibility` is
 * deprecated from Android 16 on.
 */
const SPOKEN_FOR = 4000;
let spoken = '';
let again = false;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function emit(next: string): void {
  spoken = next;
  listeners.forEach((listener) => listener());
}

/** Tells only a screen reader. The change itself must be visible on this screen; otherwise it needs a toast. */
export function say(message: string): void {
  if (timer) clearTimeout(timer);
  // The same words twice in a row (+5분, +5분) are read out again only when the text differs.
  again = !again;
  emit(again ? message : message + '\u00a0');
  timer = setTimeout(() => {
    timer = null;
    emit('');
  }, SPOKEN_FOR);
}

/**
 * `say` for a change made to the owner's data. It also ends the undo on screen, as the toast it replaces did: an older
 * undo must not stay up beside a newer change it could overwrite. (The one of 지난 할 일 삭제 checks that itself.)
 */
export function sayDone(message: string): void {
  endUndo(true);
  say(message);
}

export function getSpoken(): string {
  return spoken;
}

export function subscribeSpoken(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
