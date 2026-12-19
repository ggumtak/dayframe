export type Values = { kg: string; reps: string };
export type Lift = Values & { id: string; seconds: number; done: boolean; last: Values | null };
export type Exercise = { id: string; name: string; note?: string; sets: Lift[] };
export type Block = Exercise[];
export type Rest = { from: string; start: number; end: number | null };

// No UI ids or previous-value snapshots in the archive.
type SavedSet = [kg: string, reps: string, seconds: number, done: boolean];
type SavedExercise = [name: string, sets: SavedSet[]];
export type Entry = { id: string; name: string; start: number; end: number; blocks: SavedExercise[][] };
export type Draft = {
  id: string; name: string; start: number; source: Entry | null; blocks: Block[];
  selected: string | null; rest: Rest | null; lastAction: number;
  undo: { id: string; rest: Rest | null; selected: string | null; lastAction: number } | null;
};

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2);

// v1 requires exact keys and tuple lengths, even in .active. Keep the second
// line readable there. U+2063 distinguishes it from ordinary pasted text.
const noteLine = '\n비고\u2063 · ';
export function exerciseInfo(label: string) {
  const at = label.indexOf(noteLine);
  return at > 0 ? { name: label.slice(0, at), note: label.slice(at + noteLine.length) } : { name: label };
}
export const exerciseLabel = (name: string, note?: string) => note ? name + noteLine + note : name;

// 3.5.0 generated base36 ids. Keep each session unique and its origin stable
// through renames, reorders and edits to a history entry.
const origin = '/routine/';
export function nextRoutine(plans: Entry[], logs: Entry[]): Entry | undefined {
  let last: Entry | undefined;
  for (const log of logs) {
    if (log.id.includes(origin) && (!last || log.end > last.end)) last = log;
  }
  if (!last) return plans[0];
  const id = last.id.slice(last.id.indexOf(origin) + origin.length);
  const i = plans.findIndex(plan => plan.id === id);
  return plans[i + 1] ?? plans[0];
}

export const common = ['벤치프레스', '스쿼트', '데드리프트', '랫 풀다운', '시티드 로우', '풀업', '딥스', '숄더 프레스',
  '레그 프레스', '레그 컬', '레그 익스텐션', '덤벨 컬', '푸시업', '런지', '사이드 레터럴 레이즈'];
export const clean = (s: string) => s.toLowerCase().replace(/\s/g, '');
export const weight = (kg: string) => kg ? kg + ' kg' : '맨몸';
export const validKg = (s: string) => /^\d*([.]\d*)?$/.test(s);
export const validReps = (s: string) => /^\d*$/.test(s);
export const validTime = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 253402300799999;

export function previous(history: Entry[], name: string) {
  for (const row of history) {
    for (const group of row.blocks) for (const [exercise, sets] of group) {
      if (clean(exerciseInfo(exercise).name) === clean(name) && sets.some(s => s[3])) return sets;
    }
  }
  return [];
}

export function lift(target?: Values & { seconds: number }, last?: SavedSet): Lift {
  const prior = last?.[3] ? { kg: last[0], reps: last[1] } : null;
  return { id: uid(), kg: prior?.kg ?? target?.kg ?? '', reps: prior?.reps || target?.reps || '',
    seconds: target?.seconds ?? 90, done: false, last: prior };
}

export function openDraft(source: Entry | null, live: boolean, history: Entry[], now = Date.now()): Draft {
  const blocks = source?.blocks.map(group => group.map(([label, rows]) => {
    const info = exerciseInfo(label);
    const last = live ? previous(history, info.name) : [];
    return { id: uid(), ...info, sets: rows.map(([kg, reps, seconds, done], i) => ({
      ...lift({ kg, reps, seconds }, last[i]), done: !live && done,
    })) };
  })) ?? [];
  return { id: live ? uid() + (source ? origin + source.id : '') : source?.id ?? uid(), name: source?.name ?? (live ? '자유 운동' : ''),
    start: live ? now : source?.start ?? 0, source, blocks, selected: null, rest: null, undo: null, lastAction: now };
}

export function archive(draft: Draft, routine: boolean, end: number): Entry {
  // A live session started on 3.5.0 still has its source when finished here.
  const id = draft.source?.start === 0 && !draft.id.includes(origin) ? draft.id + origin + draft.source.id : draft.id;
  return { id: routine ? draft.source?.id ?? draft.id : id, name: draft.name.trim(),
    start: routine ? 0 : draft.start, end: routine ? 0 : Math.max(draft.start, end),
    blocks: draft.blocks.map(group => group.map(ex => [exerciseLabel(ex.name, ex.note),
      ex.sets.map(s => [s.kg === '.' ? '' : s.kg, s.reps, s.seconds, !routine && s.done])])) };
}

export function sequence(blocks: Block[]) {
  return blocks.flatMap(group => Array.from({ length: Math.max(...group.map(e => e.sets.length)) }, (_, round) =>
    group.flatMap((exercise, member) => {
      const set = exercise.sets[round];
      return set ? [{ group, member, exercise, set, round }] : [];
    })).flat());
}

export function current(d: Draft) {
  const order = sequence(d.blocks);
  return order.find(s => !s.set.done && s.set.id === d.selected) ?? order.find(s => !s.set.done);
}

export function replaceExercise(blocks: Block[], exercise: Exercise) {
  return blocks.map(group => group.map(e => e.id === exercise.id ? exercise : e));
}

export function regroup(blocks: Block[], id: string, target?: string) {
  const member = blocks.flat().find(e => e.id === id);
  if (!member || id === target) return blocks;
  const from = blocks.findIndex(g => g.includes(member));
  const result = blocks.map(g => g.filter(e => e !== member));
  const into = result.find(g => g.some(e => e.id === target));
  if (into) into.push(member);
  else result.splice(from + 1, 0, [member]);
  return result.filter(g => g.length);
}

export function changeBlocks(d: Draft, blocks: Block[]): Draft {
  const ids = new Set(blocks.flat().flatMap(e => e.sets.map(s => s.id)));
  const keep = (r: Rest | null) => r && ids.has(r.from) ? r : null;
  return { ...d, blocks, selected: d.selected && ids.has(d.selected) ? d.selected : null, rest: keep(d.rest),
    undo: d.undo && ids.has(d.undo.id) ? { ...d.undo, rest: keep(d.undo.rest) } : null };
}

export function mark(d: Draft, id: string, now = Date.now()): Draft {
  const spot = sequence(d.blocks).find(s => s.set.id === id);
  if (!spot) return d;
  const { exercise, set, group, round } = spot;
  const sets = exercise.sets.map(s => s === set ? { ...s, done: !s.done } : s);
  const blocks = replaceExercise(d.blocks, { ...exercise, sets });
  if (set.done) {
    if (d.undo?.id === id) return { ...d, blocks, rest: d.undo.rest, selected: d.undo.selected, lastAction: d.undo.lastAction, undo: null };
    return { ...d, blocks, selected: id, rest: d.rest?.from === id ? null : d.rest };
  }
  // The member that actually completes the round supplies its timer, even out of order.
  const partner = group.find(e => e !== exercise && e.sets[round] && !e.sets[round].done);
  const rest = partner ? null : { from: id, start: now, end: set.seconds ? now + set.seconds * 1000 : null };
  const next = group.slice(group.indexOf(exercise) + 1).find(e => e.sets[round] && !e.sets[round].done) ?? partner;
  return { ...d, blocks, selected: next?.sets[round].id ?? null, rest, lastAction: now,
    undo: { id, rest: d.rest, selected: d.selected, lastAction: d.lastAction } };
}

export function adjust(rest: Rest, seconds: number, now: number) {
  const target = rest.end ?? rest.start;
  const end = (seconds > 0 ? Math.max(now, target) : target) + seconds * 1000;
  return { ...rest, end: end > rest.start ? end : null };
}

export function clocks(d: Draft, now = Date.now()) {
  const r = d.rest;
  const elapsed = (start: number) => Math.max(0, Math.floor((now - start) / 1000));
  return { total: elapsed(d.start), stale: elapsed(d.lastAction) >= 6 * 3600, rest: r && {
    elapsed: elapsed(r.start), planned: r.end === null ? null : Math.round((r.end - r.start) / 1000),
    left: r.end === null ? null : Math.max(0, Math.ceil((r.end - now) / 1000)),
  } };
}
export const clock = (seconds: number) => Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
