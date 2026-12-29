/** Spoken words that were put in a text, and what they replaced. */
export interface Added { at: number; text: string; over: string }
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

/** The spoken stretches after a change. What was changed inside one is no longer part of it. */
export function followChange(before: string, change: Change, added: readonly Added[]): Added[] {
  const shift = change.insert.length - (change.end - change.start);
  return added.flatMap((item) => {
    const end = item.at + item.text.length;
    if (end <= change.start) return [item];
    if (item.at >= change.end) return [{ ...item, at: item.at + shift }];
    const left = { ...item, text: before.slice(item.at, Math.max(item.at, change.start)) };
    const right = { at: change.end + shift, text: before.slice(change.end, end), over: left.text ? '' : item.over };
    const kept = [...(left.text ? [left] : []), ...(right.text ? [right] : [])];
    // Spoken words that were deleted still know what they once replaced.
    return kept.length || change.insert || !item.over ? kept : [{ at: change.start, text: '', over: item.over }];
  });
}

/** One change of the box as the phone saw it: `removed` at `start` became `inserted`. */
export interface Edit { start: number; removed: string; inserted: string }
interface Followed {
  added: Added[];
  /** False when the texts alone cannot say which letters were spoken and which were typed. */
  sure: boolean;
}

/** `from`: the change is known to lie behind it. */
function followText(before: string, after: string, added: readonly Added[], from = 0): Followed {
  if (before === after) return { added: [...added], sure: true };
  let change = changeBetween(before, after);
  const found = followChange(before, change, added);
  if (change.insert && change.end > change.start) return { added: found, sure: true };
  // "네 " typed before a spoken "네 " looks like the same typed behind it. That matters only if undo would differ.
  const undone = withoutSpoken(after, found);
  for (let steps = 0; change.start > from; steps++) {
    const last = before[change.start - 1];
    if (last !== (change.insert ? change.insert.at(-1) : before[change.end - 1])) break;
    change = { start: change.start - 1, end: change.end - 1, insert: change.insert && last + change.insert.slice(0, -1) };
    if (steps > 100 || withoutSpoken(after, followChange(before, change, added)) !== undone) return { added: found, sure: false };
  }
  return { added: found, sure: true };
}

/** The spoken stretches after somebody typed: by every single change where the phone gave them, or by the two texts. */
export function follow(before: string, after: string, added: readonly Added[], edits?: readonly Edit[]): Followed {
  let text = before, now: Followed = { added: [...added], sure: true };
  for (const { start, removed, inserted } of edits ?? []) {
    if (text.slice(start, start + removed.length) !== removed) return followText(before, after, added);
    const next = text.slice(0, start) + inserted + text.slice(start + removed.length);
    const step = removed && inserted ? followText(text, next, now.added, start)
      : { added: followChange(text, { start, end: start + removed.length, insert: inserted }, now.added), sure: true };
    now = { added: step.added, sure: now.sure && step.sure };
    text = next;
  }
  return edits && text === after ? now : followText(before, after, added);
}

/** The text as it would be without the spoken words. */
export function withoutSpoken(text: string, added: readonly Added[]): string {
  return [...added].sort((a, b) => b.at - a.at).reduce((left, { at, text: spoken, over }) => (
    left.slice(at, at + spoken.length) === spoken ? left.slice(0, at) + over + left.slice(at + spoken.length) : left
  ), text);
}

/** `spoken` was put over `start`..`end`. Where that held spoken words already, what those had replaced counts. */
export function addSpoken(before: string, { start, end, insert }: Change, added: readonly Added[]): Added[] {
  const under = added.flatMap(({ at, text, over }) => {
    const last = at + text.length;
    if (!text) return at > start && at < end ? [{ at: at - start, text, over }] : [];
    if (last <= start || at >= end) return [];
    const from = Math.max(at, start), to = Math.min(last, end);
    return [{ at: from - start, text: before.slice(from, to), over: from === at && to === last ? over : '' }];
  });
  return [...followChange(before, { start, end, insert }, added),
    { at: start, text: insert, over: withoutSpoken(before.slice(start, end), under) }];
}
