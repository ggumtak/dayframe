/*
 * What the user is in the middle of that nothing on disk knows. An update that applies by itself (features/update/
 * autoApply.ts) restarts the app, so it asks here first. Screens rarely call this directly: `onBack`, the text boxes and
 * the root layout report for them, and `inUse.test.ts` finds code that goes around those.
 */

let open = 0;
/** Something stands over the screen, or holds choices that a restart would lose. Call the result when it is gone. */
export function noteOpen(): () => void {
  open++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    open--;
  };
}
export const somethingOpen = (): boolean => open > 0;

let layers = 0;
let known = 0;
const covered = new Set<() => void>();
/** A sheet, a menu or a dialog was put over what was in front. Call the result when it is gone. */
export function noteLayer(): () => void {
  layers++;
  if (layers > known) {
    known = layers;
    covered.forEach((listener) => listener());
  }
  return () => {
    layers--;
    // Taken off and put back in one go, it is still the same one.
    queueMicrotask(() => { known = layers; });
  };
}
export function onCovered(listener: () => void): () => void {
  covered.add(listener);
  return () => { covered.delete(listener); };
}

let busy = 0;
/** For work that a restart would cut off: a picker or permission screen in front of the app, a backup, a widget tap. */
export async function whileBusy<T>(work: () => Promise<T>): Promise<T> {
  busy++;
  try { return await work(); } finally { busy--; }
}
export const workGoingOn = (): boolean => busy > 0;

let usedAt = 0;
/** A touch, a key, or a link or notification that opened something. */
export function noteUse(now = Date.now()): void { usedAt = now; }
export const usedSince = (time: number): boolean => usedAt >= time;

/** The box a change came from: a mounted element knows it is connected. */
interface Box { readonly isConnected?: boolean }
interface TypedEvent { readonly target?: unknown; readonly nativeEvent?: unknown }

const typed = new Set<Box>();
const unknownBox: Box = {};
let saved: unknown;

/** `onChange` of a box that keeps its text by itself, while typing and when the app leaves the screen. */
export function keepsOwnText(event: TypedEvent): void { saved = event.nativeEvent; }

/** `onChange` of the root view. It gets the change of every text box, after the box itself. */
export function noteTyped(event: TypedEvent): void {
  const own = saved !== undefined && saved === event.nativeEvent;
  saved = undefined;
  if (own) return;
  // A change that does not say where it came from counts from then on.
  const box: Box = event.target && typeof event.target === 'object' ? event.target : unknownBox;
  if (typed.has(box)) return;
  dropGone();
  typed.add(box);
}

function dropGone(): void {
  for (const box of typed) if (box.isConnected === false) typed.delete(box);
}

/** True while a box is on some screen whose text was typed in and is kept nowhere else, as far as is known. */
export function unsavedText(): boolean {
  dropGone();
  return typed.size > 0;
}
