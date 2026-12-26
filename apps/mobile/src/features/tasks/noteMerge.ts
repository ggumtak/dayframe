/** Which lines of `a` stand unchanged in `b`: for each line of `a` its place in `b`, or -1. */
function matched(a: readonly string[], b: readonly string[]): number[] {
  const found = a.map(() => -1);
  let start = 0, endA = a.length, endB = b.length;
  for (; start < endA && start < endB && a[start] === b[start]; start++) found[start] = start;
  for (; endA > start && endB > start && a[endA - 1] === b[endB - 1]; endA--, endB--) found[endA - 1] = endB - 1;
  // Thousands of lines all changed: taken as one piece, without the table below.
  if ((endA - start) * (endB - start) > 4_000_000) return found;
  const width = endB - start + 1;
  // The longest common run of lines, counted from the end.
  const longest = new Uint16Array((endA - start + 1) * width);
  for (let i = endA - start - 1; i >= 0; i--) {
    for (let j = width - 2; j >= 0; j--) {
      longest[i * width + j] = a[start + i] === b[start + j] ? longest[(i + 1) * width + j + 1] + 1
        : Math.max(longest[(i + 1) * width + j], longest[i * width + j + 1]);
    }
  }
  for (let i = 0, j = 0; i < endA - start && j < width - 1;) {
    if (a[start + i] === b[start + j]) found[start + i++] = start + j++;
    else if (longest[(i + 1) * width + j] >= longest[i * width + j + 1]) i++;
    else j++;
  }
  return found;
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((line, i) => line === b[i]);

/** Each occurrence in the earlier text can account for only one in the new text. */
export function unmatchedLines(before: readonly string[], next: readonly string[]): string[] {
  const left = new Map<string, number>();
  for (const line of before) left.set(line, (left.get(line) ?? 0) + 1);
  return next.filter(line => {
    const count = left.get(line);
    if (!count) return true;
    left.set(line, count - 1);
    return false;
  });
}

/** What was written before each line that stayed, by its place in the text before. The last one is what follows them all. */
function added(now: readonly string[], kept: readonly number[]): string[][] {
  const before: string[][] = [];
  let next = 0;
  for (const at of [...kept, now.length]) {
    before.push(at < 0 ? [] : now.slice(next, at));
    if (at >= 0) next = at + 1;
  }
  return before;
}

/**
 * A note changed here from `base` to `mine`, while another device made `theirs` of the same `base`. What either wrote is
 * in the result, this device's first where both wrote in one place, and a line of before stays only where both left it.
 */
export function mergeNotes(base: string, mine: string, theirs: string, countRepeats = false): string {
  if (theirs === base || theirs === mine) return mine;
  if (mine === base) return theirs;
  const [from, here, there] = [base, mine, theirs].map(text => (text ? text.split(/\r?\n/) : []));
  const inHere = matched(from, here), inThere = matched(from, there);
  const newHere = added(here, inHere), newThere = added(there, inThere);
  // Sent again after its answer was lost: all of it is in the other text already, though perhaps in another place.
  const written = (lines: string[][]) => lines.flat().filter(line => line.trim());
  const own = written(newHere), other = written(newThere);
  const mineNow = new Set(own), theirsNow = new Set(other);
  // A task note can use the same line several times. If it already landed, keep every occurrence in place.
  const repeated = countRepeats && (own.length !== mineNow.size || other.length !== theirsNow.size);
  const alreadyThere = repeated && own.length > 0 && !unmatchedLines(other, own).length;
  const landed = !repeated && [...mineNow].every(line => theirsNow.has(line));
  const merged: string[] = [];
  for (let i = 0; i <= from.length; i++) {
    const a = alreadyThere ? [] : newHere[i];
    const b = landed && !same(a, newThere[i]) ? newThere[i].filter(line => !mineNow.has(line)) : newThere[i];
    merged.push(...a);
    if (!a.length) merged.push(...b);
    else if (!same(a, b)) merged.push(...(repeated ? unmatchedLines(a, b) : b.filter(line => !a.includes(line))).filter(line => line.trim()));
    if (i < from.length && inHere[i] >= 0 && inThere[i] >= 0) merged.push(from[i]);
  }
  return merged.join('\n');
}
