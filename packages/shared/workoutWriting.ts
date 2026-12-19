import { clean, type Entry, exerciseInfo, exerciseLabel, type File, validWriting } from './workout.ts';

// A singleton order containing an unresolved ID projects to the current
// rotation on 3.5.0. Old saves preserve these strings verbatim. Keep one
// tagged order per cue so even legacy unions retain concurrent edits.
const prefix = '/workout/tip/1/';
export type Tip = { name: string; text: string };
export type Tips = Map<string, Tip[]>;

function decodeTip(order: string[]): Tip | undefined {
  if (order.length !== 1 || !order[0].startsWith(prefix)) return;
  try {
    const pair = JSON.parse(order[0].slice(prefix.length));
    if (Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && pair[0].trim()
      && validWriting(pair[1], 'tip') && pair[1].trim()) return { name: pair[0], text: pair[1] };
  } catch { /* An unknown ID is still a valid order. Preserve it. */ }
}

export function splitOrders(orders: string[][] = []) {
  const tips: Tips = new Map();
  const rotations: string[][] = [];
  for (const order of orders) {
    const tip = decodeTip(order);
    if (!tip) { rotations.push(order); continue; }
    const key = clean(tip.name);
    const versions = tips.get(key) ?? [];
    if (!versions.some(v => v.text === tip.text)) versions.push(tip);
    tips.set(key, versions);
  }
  return { tips, rotations };
}

function encodeTips(tips: Tips) {
  return [...tips.values()].flatMap(versions => versions.map(({ name, text }) => [prefix + JSON.stringify([name, text])]));
}

export function setTip(page: File, name: string, text: string): File {
  if (!name.trim() || !validWriting(text, 'tip')) throw new Error('Invalid workout tip');
  const { tips, rotations } = splitOrders(page.orders);
  if (text.trim()) tips.set(clean(name), [{ name: name.trim(), text: text.trim() }]);
  else tips.delete(clean(name));
  const orders = [...rotations, ...encodeTips(tips)];
  return orders.length ? { ...page, orders } : { version: 1, rows: page.rows };
}

// Use three-way comparison for each name, including removal. A real
// conflict stays selectable in the tip editor until the owner resolves it.
export function mergeOrders(local: File, remote: File, base?: File) {
  const here = splitOrders(local.orders), there = splitOrders(remote.orders);
  const prior = splitOrders(base?.orders).tips;
  const merged: Tips = new Map();
  for (const key of new Set([...there.tips.keys(), ...here.tips.keys()])) {
    const a = here.tips.get(key) ?? [], b = there.tips.get(key) ?? [], before = prior.get(key) ?? [];
    const unchanged = (values: Tip[]) => values.length === before.length && values.every((v, i) => v.text === before[i].text);
    merged.set(key, unchanged(a) ? b : unchanged(b) ? a : [...a, ...b.filter(v => !a.some(t => t.text === v.text))]);
  }
  return [...there.rotations, ...here.rotations, ...encodeTips(merged)];
}

export type MemoTarget = { block: number; exercise: number; name: string };

// A session can contain two slots with the same name. Check the exact
// coordinates and performed name and leave all other tuple data intact.
export function setSessionMemo(entry: Entry, target: MemoTarget, text: string): Entry {
  const { block, exercise, name } = target;
  const slot = entry.blocks[block]?.[exercise];
  if (!entry.start || !slot || !validWriting(text, 'memo')) throw new Error('Invalid workout memo');
  const info = exerciseInfo(slot[0]);
  if (info.name !== name) throw new Error('Workout changed');
  const blocks = entry.blocks.slice();
  blocks[block] = blocks[block].slice();
  blocks[block][exercise] = [exerciseLabel(name, info.note, text), slot[1]];
  return { ...entry, blocks };
}
