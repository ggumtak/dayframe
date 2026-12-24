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

/**
 * A note changed here from `base` to `mine`, while another device made `theirs` of the same `base`. Each line changed on one
 * side only is taken from there. Where both wrote, both stay, this device's first, so nothing written is lost.
 */
export function mergeNotes(base: string, mine: string, theirs: string): string {
  if (theirs === base || theirs === mine) return mine;
  if (mine === base) return theirs;
  const [from, here, there] = [base, mine, theirs].map(text => (text ? text.split('\n') : []));
  const inHere = matched(from, here), inThere = matched(from, there);
  const merged: string[] = [];
  let f = 0, h = 0, t = 0;
  for (let i = 0; i <= from.length; i++) {
    const last = i === from.length;
    if (!last && (inHere[i] < 0 || inThere[i] < 0)) continue;
    const toH = last ? here.length : inHere[i], toT = last ? there.length : inThere[i];
    const old = from.slice(f, i), a = here.slice(h, toH), b = there.slice(t, toT);
    if (same(b, old) || same(a, b)) merged.push(...a);
    else if (same(a, old)) merged.push(...b);
    else {
      // What stood there before is as it is here now. Of the other side only its new lines are added.
      const kept = new Set(matched(old, b));
      merged.push(...a, ...b.filter((line, at) => !kept.has(at) && line.trim() && !a.includes(line)));
    }
    if (last) break;
    merged.push(from[i]);
    [f, h, t] = [i + 1, toH + 1, toT + 1];
  }
  return merged.join('\n');
}
