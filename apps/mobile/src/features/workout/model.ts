import {
  type Block, type Draft, type Entry, type Exercise, type Rest, routineOrigin as origin,
} from '../../../../../packages/shared/workout.ts';

export {
  archive, type Block, clean, type Draft, type Entry, type Exercise, exerciseInfo, exerciseLabel, type Lift, lift,
  openDraft, previous, type Rest, uid, validKg, validReps, validTime, type Values,
} from '../../../../../packages/shared/workout.ts';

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
export const weight = (kg: string) => kg ? kg + ' kg' : '맨몸';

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
