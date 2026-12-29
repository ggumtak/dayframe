/** A text another app shared, as Android's side keeps it for this account. */
export interface SharedText { id: string; text: string }

/** What the capture screen takes at once. It cuts a longer single text itself and says so there. */
const AT_ONCE = 20_000;

/** The ids behind the capture screen's address. */
export const shareIds = (param: string | string[] | undefined): string[] => [param ?? []].flat().join(',').split(',').filter(Boolean);

/**
 * The texts to open the capture screen with now, oldest first and together while they fit; none while there is nothing
 * to do. `open`: those behind the screen's address, null while another screen is there. `sent`: those it was opened with
 * since the app was last left. Leaving the screen without taking them must not bring it straight back.
 */
export function nextShares(waiting: readonly SharedText[], open: readonly string[] | null, sent: ReadonlySet<string>): string[] {
  // One at a time: the screen is still at the last ones.
  if (open && waiting.some(({ id }) => open.includes(id))) return [];
  const ids: string[] = [];
  let length = 0;
  for (const { id, text } of waiting) {
    if (sent.has(id)) continue;
    length += text.length + 2;
    if (ids.length && length > AT_ONCE) break;
    ids.push(id);
  }
  return ids;
}
