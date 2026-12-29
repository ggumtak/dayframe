/** A text another app shared, as Android's side keeps it for this account. */
export interface SharedText { id: string; text: string }

/** What the capture screen takes at once. It cuts a longer single text itself and says so there. */
const AT_ONCE = 20_000;
/** Enough of an endless text for that screen to see that it is too long. */
const LONGEST = 2 * AT_ONCE;

/** The next texts for the capture screen, oldest first and together while they fit: it takes one text at a time. */
export function nextShared(waiting: readonly SharedText[]): { ids: string[]; text: string } | null {
  if (!waiting.length) return null;
  const ids = [waiting[0].id];
  let text = waiting[0].text.slice(0, LONGEST);
  for (const item of waiting.slice(1)) {
    const longer = text + '\n\n' + item.text;
    if (longer.length > AT_ONCE) break;
    ids.push(item.id);
    text = longer;
  }
  return { ids, text };
}

/** One share on its way to the screen: what was sent, how often, and what was seen of it there. */
export interface Delivery { ids: string[]; opened: number; shown: boolean }
export const noDelivery = (): Delivery => ({ ids: [], opened: 0, shown: false });

/** Tries before it waits for the app to be opened again, so a screen that does not come up never traps anyone. */
const TRIES = 3;
export const gaveUp = (at: Delivery) => at.opened >= TRIES;

/**
 * The next step. `there`: the capture screen is open, `holds`: its address still has a text. The screen takes that out
 * once the text is in its boxes, and only then may Android's side let go of what was sent (`taken`).
 */
export function deliver(at: Delivery, there: boolean, holds: boolean): 'open' | 'wait' | 'taken' {
  if (!there) return gaveUp(at) ? 'wait' : 'open';
  if (!at.opened) return holds ? 'wait' : 'open';
  if (holds) at.shown = true;
  return at.shown && !holds ? 'taken' : 'wait';
}

export function opened(at: Delivery, ids: string[], there: boolean): Delivery {
  // From another screen the address changes together with its text, so without one it was taken already.
  return { ids, opened: at.opened + 1, shown: !there };
}
