import { clean, type Draft, type Entry, type Exercise, exerciseInfo, exerciseLabel, point, pointer, replaceExercise } from './model.ts';
import { type previousByExercise, previousSet } from './previous.ts';
import { splitIds } from './rounds.ts';

export const maxAlternatives = 12;
const separator = /[,，、､﹐]/u;
const marker = /^\s*대체\s*[:：]\s*/u;

// Never silently shorten a name into a different exercise (and history key).
export function validAlternative(name: string) {
  return !!name.trim() && name.length <= 120 && [...name].length <= 60 &&
    !separator.test(name) && !/[\r\n\u0000\uD800-\uDFFF]/u.test(name);
}

function distinct(name: string, values: string[]) {
  const seen = new Set([clean(name)]);
  const result: string[] = [];
  for (const value of values) {
    const item = value.trim();
    if (!validAlternative(item)) continue;
    const key = clean(item);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
    if (result.length === maxAlternatives) break;
  }
  return result;
}

// Last directive wins, including an empty one. Hide superseded directives
// too, so removing the list cannot bring an older one back.
export function parseAlternatives(name: string, note = '') {
  let raw = '';
  const lines = note.split(/(\r\n?|\n)/);
  const body: string[] = [];
  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i];
    const match = marker.exec(line);
    if (match) raw = line.slice(match[0].length);
    else {
      if (body.length) body.push(lines[i - 1]);
      body.push(line);
    }
  }
  return { text: body.join(''), names: distinct(name, raw.split(separator)) };
}

export function writeAlternatives(name: string, note: string | undefined, values: string[]) {
  const { text } = parseAlternatives(name, note);
  const names = distinct(name, values);
  if (!names.length) return text;
  const newline = note?.match(/\r\n?|\n/)?.[0] ?? '\n';
  return (text ? text + newline : '') + '대체: ' + names.join(', ');
}

/** Whether it can still take the place of `info`: deleted from its names meanwhile, it cannot. */
export function promotable(info: { name: string; note?: string }, choice: string) {
  const { names } = parseAlternatives(info.name, info.note);
  return validAlternative(info.name) && (names.length ? names.includes(choice) : validAlternative(choice) && clean(choice) !== clean(info.name));
}

export function promote(info: { name: string; note?: string }, choice: string) {
  const { names } = parseAlternatives(info.name, info.note);
  if (!names.includes(choice) || !validAlternative(info.name)) throw new Error('Invalid alternative');
  return { name: choice, note: writeAlternatives(choice, info.note, names.map(n => n === choice ? info.name : n)) };
}

// An empty picker can propose one new choice. Keep the same validation
// and rotation rules as an alternative added with the editor chips.
export function promoteChoice(info: { name: string; note?: string }, choice: string) {
  if (parseAlternatives(info.name, info.note).names.length) return promote(info, choice);
  return promote({ ...info, note: writeAlternatives(info.name, info.note, [choice]) }, choice);
}

// The source is an immutable snapshot. Its coordinates stay fixed even
// when the session is reordered or two members have identical labels.
export function sourceSlot(source: Entry | null, id: string) {
  const at = /\/slot\/(\d+)\/(\d+)$/.exec(id);
  return at ? source?.blocks[+at[1]]?.[+at[2]] : undefined;
}

export function changeDefault(source: Entry, id: string, choice: string): Entry {
  const slot = sourceSlot(source, id);
  if (!slot) throw new Error('Missing routine exercise');
  const info = exerciseInfo(slot[0]);
  // Chosen twice, before the first was saved.
  if (info.name === choice) return source;
  const { name, note } = promoteChoice(info, choice);
  return { ...source, blocks: source.blocks.map(g => g.map(e => e === slot ? [exerciseLabel(name, note), e[1]] : e)) };
}

// Called only after confirming the change. The new exercise starts at its
// own first set. A previous result is a hint unless explicitly reused.
export function perform(d: Draft, ex: Exercise, name: string, previous: ReturnType<typeof previousByExercise>, reuse = false): Draft {
  if (ex.name === name || !name.trim()) return d;
  const group = d.blocks.find(g => g.some(e => e.id === ex.id));
  const original = group?.find(e => e.id === ex.id);
  if (!group || !original || original.name !== ex.name) return d;
  const remaining = original.sets.filter(s => !s.done);
  if (!remaining.length) return d;
  const prior = previous(name);
  const sets = remaining.map((s, i) => {
    const match = previousSet(prior, i);
    const last = match ? { kg: match[0], reps: match[1] } : null;
    return { ...s, kg: reuse && last ? last.kg : '', reps: reuse && last ? last.reps : '', last };
  });
  // What was skipped was a set of the exercise before.
  const selected = point(d.selected, pointer(d.selected).at, new Set(sets.map(s => s.id)));
  if (remaining.length === original.sets.length) {
    return { ...d, selected, blocks: replaceExercise(d.blocks, { ...ex, name, sets }) };
  }
  // Fresh ids also isolate both cards from a pending memo journal for the
  // old id. The caller snapshots that text into the completed portion first.
  const [oldId, newId] = splitIds(original, group);
  const finished = { ...original, id: oldId, sets: original.sets.filter(s => s.done) };
  const next: Exercise = { id: newId, name, sets };
  if (ex.note) next.note = ex.note;
  return { ...d, selected, blocks: d.blocks.map(g => g !== group ? g :
    g.flatMap(e => e === original ? [finished, next] : [e])) };
}
