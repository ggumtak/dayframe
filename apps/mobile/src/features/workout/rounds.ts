import { type Block, type Exercise, uid } from '../../../../../packages/shared/workout.ts';

// An exercise can have several performed names but still occupies just one
// turn in a superset. Only the local, opaque exercise ids carry that link.
// Keep the /slot suffix, set ids, timers, selection and undo references intact.
const part = /\/part\/([a-z0-9]+)\/([0-9.]+)(?:\/slot\/\d+\/\d+)?$/;
export type Member = Exercise & { parts?: Block; owners?: Exercise[] };
export const isPart = (ex: Exercise) => part.test(ex.id);

export function splitIds(ex: Exercise, others: Block) {
  const previous = part.exec(ex.id);
  const key = previous?.[1] ?? uid();
  const slot = /\/slot\/\d+\/\d+$/.exec(ex.id)?.[0] ?? '';
  const order = previous?.[2].split('.').map(Number) ?? [];
  // Sets appended since a split follow the last round, even if a partner
  // finished out of order. Never allocate an array indexed by a stored rank.
  let last = -1;
  if (previous) for (const other of others) {
    const info = part.exec(other.id);
    if (info?.[1] === key) for (const n of info[2].split('.')) {
      if (Number.isSafeInteger(+n)) last = Math.max(last, +n);
    }
  }
  const ranks = ex.sets.map((_, i) => order[i] ?? ++last);
  const id = (done: boolean) => uid() + '/part/' + key + '/' +
    ranks.filter((_, i) => ex.sets[i].done === done).join('.') + slot;
  return [id(true), id(false)];
}

// Unsplit groups (including every routine and history editor) stay on the
// original allocation-free path. A split never creates dummy or skipped sets.
export function members(group: Block): Member[] {
  if (group.length < 2 || !group.some(e => e.id.includes('/part/'))) return group;
  const byKey = new Map<string, Block>();
  for (const ex of group) {
    const family = part.exec(ex.id)?.[1];
    const key = family ? 'part/' + family : 'single/' + ex.id;
    const list = byKey.get(key);
    if (list) list.push(ex);
    else byKey.set(key, [ex]);
  }
  return Array.from(byKey.values(), parts => {
    if (parts.length === 1) return parts[0];
    const rows = parts.flatMap(ex => {
      const order = part.exec(ex.id)![2].split('.').map(Number);
      return ex.sets.map((set, i) => ({ set, ex, rank: order[i] ?? Infinity }));
    });
    rows.sort((a, b) => a.rank - b.rank);
    return { ...parts[parts.length - 1], parts, sets: rows.map(row => row.set), owners: rows.map(row => row.ex) };
  });
}

export function performed(member: Member, round: number) {
  return member.owners?.[round] ?? member;
}

// A warm-up in just one side of a superset must not shift every subsequent
// partner or rest timer. Keep the original exercise for focus and edits.
export function workingTurns(group: Block, warmups?: ReadonlySet<string>) {
  const turns = members(group);
  if (!warmups?.size) return turns;
  return turns.map(member => {
    if (!member.sets.some(s => warmups.has(s.id))) return member;
    const owners: Exercise[] = [];
    const sets = member.sets.filter((s, i) => {
      if (warmups.has(s.id)) return false;
      owners.push(performed(member, i));
      return true;
    });
    return { ...member, sets, owners };
  });
}

// Earlier names stand alone in the log. Only an existing, linked routine
// slot can be recombined on explicit routine update. Free additions keep
// their own targets instead of inheriting another name's load.
export function archiveBlocks(blocks: Block[], combine?: (member: Member) => boolean): Member[][] {
  return blocks.flatMap(group => {
    const turns = members(group);
    const earlier: Block[] = [];
    const remaining = turns.map(m => {
      if (!m.parts || combine?.(m)) return m;
      for (const ex of m.parts.slice(0, -1)) earlier.push([ex]);
      return m.parts[m.parts.length - 1];
    });
    return [...earlier, remaining];
  });
}
