import { clean, type Draft, type Entry, type Exercise, exerciseInfo, exerciseLabel, replaceExercise } from './model.ts';
import { type previousByExercise, previousSet } from './previous.ts';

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
  const { name, note } = promoteChoice(exerciseInfo(slot[0]), choice);
  return { ...source, blocks: source.blocks.map(g => g.map(e => e === slot ? [exerciseLabel(name, note), e[1]] : e)) };
}

export function perform(d: Draft, ex: Exercise, name: string, previous: ReturnType<typeof previousByExercise>) {
  if (ex.name === name) return d;
  const prior = previous(name);
  const sets = ex.sets.map((s, i) => {
    const last = previousSet(prior, i);
    return { ...s, last: last ? { kg: last[0], reps: last[1] } : null };
  });
  return { ...d, blocks: replaceExercise(d.blocks, { ...ex, name, sets }) };
}
