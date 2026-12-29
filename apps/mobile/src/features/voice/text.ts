export interface Change { start: number; end: number; insert: string }

const OPENS = /[\s([{<“‘「『#@/]$/;
const CLOSES = /^[\s.,!?…:;)\]}>”’」』]/;
const spaced = (before: string, after: string) => !!before && !!after && !OPENS.test(before) && !CLOSES.test(after);

/** Two parts of the same speech. */
export function joinSpoken(before: string, after: string): string {
  return before + (spaced(before, after) ? ' ' : '') + after;
}

const EXTENDS = /^[\u200d\ufe0e\ufe0f\u20e3\p{M}\u{1f3fb}-\u{1f3ff}]/u;

/** The longest start of `text` within `room`, at a space if there is one, never inside a character. */
function cut(text: string, room: number): string {
  if (text.length <= room) return text;
  if (room <= 0) return '';
  const space = text.lastIndexOf(' ', room);
  if (space > 0) return text.slice(0, space);
  let end = room;
  const inside = () => (/^[\udc00-\udfff]/.test(text.slice(end)) && /[\ud800-\udbff]$/.test(text.slice(0, end)))
    || EXTENDS.test(text.slice(end)) || text[end - 1] === '\u200d';
  while (end > 0 && inside()) end--;
  return text.slice(0, end);
}

/** Where `spoken` goes: over the selection, with a space on either side where words would run together. `rest` did not fit. */
export function placeSpoken(text: string, start: number, end: number, spoken: string, max = Infinity): Change & { rest: string } {
  const before = text.slice(0, start), after = text.slice(end);
  const words = spoken.trim();
  const lead = spaced(before, words) ? ' ' : '';
  const trail = spaced(words, after) ? ' ' : '';
  const room = max - before.length - after.length - lead.length - trail.length;
  const fits = cut(words, room);
  if (!fits) return { start, end: start, insert: '', rest: words };
  return { start, end, insert: lead + fits + trail, rest: words.slice(fits.length).trim() };
}

/** The one stretch that differs. */
export function changeBetween(before: string, after: string): Change {
  const most = Math.min(before.length, after.length);
  let start = 0;
  while (start < most && before[start] === after[start]) start++;
  let same = 0;
  while (same < most - start && before[before.length - 1 - same] === after[after.length - 1 - same]) same++;
  return { start, end: before.length - same, insert: after.slice(start, after.length - same) };
}
