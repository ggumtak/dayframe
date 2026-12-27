import {
  type Block, type Draft, type Entry, type Exercise, type Rest, routineOrigin as origin,
} from '../../../../../packages/shared/workout.ts';
import { type Member, members, performed, workingTurns } from './rounds.ts';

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

export function setCounts(blocks: Block[], warmups?: ReadonlySet<string>) {
  let done = 0, count = 0;
  for (const group of blocks) for (const ex of group) {
    for (const set of ex.sets) {
      if (warmups?.has(set.id)) continue;
      count++;
      if (set.done) done++;
    }
  }
  return { done, count };
}

function position(group: Block, turns: Member[], member: number, round: number) {
  const turn = turns[member], set = turn.sets[round];
  const exercise = performed(turn, round);
  return { group, member, memberCount: turns.length, exercise, set, round,
    index: exercise === turn ? round : exercise.sets.indexOf(set) };
}

export function sequence(blocks: Block[], warmups?: ReadonlySet<string>) {
  return blocks.flatMap(group => {
    const turns = workingTurns(group, warmups);
    return Array.from({ length: turns.reduce((max, e) => Math.max(max, e.sets.length), 0) }, (_, round) =>
      turns.flatMap((turn, member) => turn.sets[round] ? [position(group, turns, member, round)] : [])).flat();
  });
}

/**
 * What `selected` says. Mostly it is only the set to do now (`at`). Presses in the status bar add how far they are in
 * this draft (`through`) and the sets they skipped, all in the one string: a new field would make a running workout
 * unreadable to an older app, which takes this for a set that is gone and goes by the first open one.
 */
export interface Pointer { at: string | null; through: number; skipped: string[] }
const marked = /^([^]*)#p(\d+):([^]*)$/;
/** An id brought back from a file may hold any character, also those that hold a list together. */
export const packed = (id: string) => id.replace(/[%,#\u0000-\u001f]/g, c => '%' + c.charCodeAt(0).toString(16).padStart(2, '0'));
const unpacked = (id: string) => id.replace(/%([0-9a-f]{2})/g, (_, code: string) => String.fromCharCode(parseInt(code, 16)));
export function pointer(selected: string | null): Pointer {
  const parts = selected === null ? null : marked.exec(selected);
  if (!parts) return { at: selected, through: 0, skipped: [] };
  return { at: parts[1] || null, through: Number(parts[2]), skipped: parts[3] ? parts[3].split(',').map(unpacked) : [] };
}
export function pointed({ at, through, skipped }: Pointer) {
  return through || skipped.length || (at && marked.test(at)) ? (at ?? '') + '#p' + through + ':' + skipped.map(packed).join(',') : at;
}
/** `at` is the set to do now. Picked by hand it is no longer a skipped one, and neither are those `done`. */
export function point(selected: string | null, at: string | null, done?: ReadonlySet<string>) {
  const before = pointer(selected);
  return pointed({ ...before, at, skipped: before.skipped.filter(id => id !== at && !done?.has(id)) });
}
/** Back to the set before `undone` were checked. What was pressed or skipped since stays so. */
function pointBack(selected: string | null, earlier: string | null, undone: ReadonlySet<string>) {
  const now = pointer(selected), before = pointer(earlier);
  const skipped = [...now.skipped];
  // Each back to its place among those skipped before it and after it.
  before.skipped.forEach((id, i) => {
    if (!undone.has(id) || skipped.includes(id)) return;
    const next = skipped.findIndex(other => !before.skipped.slice(0, i).includes(other));
    skipped.splice(next < 0 ? skipped.length : next, 0, id);
  });
  return pointed({ at: before.at && skipped.includes(before.at) ? null : before.at, through: now.through, skipped });
}

// Find the earliest unfinished round without allocating every set in the
// workout. A manually selected set always wins, even in a later group.
// Skipped sets come round again once nothing else is left.
export function current(d: Draft, warmups?: ReadonlySet<string>): ReturnType<typeof sequence>[number] | undefined {
  let first: ReturnType<typeof sequence>[number] | undefined;
  const { at, skipped } = pointer(d.selected);
  // A warm-up that is done counts for no place in its group any more.
  const manualWarmup = at && warmups?.has(at) && d.blocks.some(g => g.some(e => e.sets.some(s => s.id === at && !s.done)));
  for (const group of d.blocks) {
    const turns = manualWarmup ? members(group) : workingTurns(group, warmups);
    for (let member = 0; member < turns.length; member++) {
      const exercise = turns[member];
      const round = exercise.sets.findIndex(s => !s.done && !warmups?.has(s.id) && !skipped.includes(s.id));
      if (round >= 0 && (!first || (first.group === group && round < first.round))) {
        first = position(group, turns, member, round);
      }
      if (at) {
        const index = exercise.sets.findIndex(s => s.id === at && !s.done);
        if (index >= 0) return position(group, turns, member, index);
      }
    }
    if (first && !at) return first;
  }
  if (first || !skipped.length) return first;
  const again = skipped.find(id => !warmups?.has(id) && d.blocks.some(g => g.some(e => e.sets.some(s => s.id === id && !s.done))));
  return again ? current({ ...d, selected: pointed({ at: again, through: 0, skipped: [] }) }, warmups) : undefined;
}

/** Leaves this open set to be done after all others. Another one picked to be done now stays so. */
export function skip(d: Draft, id: string): Draft {
  const { at, through, skipped } = pointer(d.selected);
  return { ...d, selected: pointed({ at: at === id ? null : at, through, skipped: [...skipped.filter(s => s !== id), id] }) };
}

export function replaceExercise(blocks: Block[], exercise: Exercise) {
  return blocks.map(group => {
    const index = group.findIndex(e => e.id === exercise.id);
    if (index < 0 || group[index] === exercise) return group;
    const copy = group.slice();
    copy[index] = exercise;
    return copy;
  });
}

export function regroup(blocks: Block[], id: string, target?: string) {
  const member = blocks.flat().find(e => e.id === id);
  if (!member || id === target) return blocks;
  const from = blocks.findIndex(g => g.includes(member));
  const moved = members(blocks[from]).find(m => m.parts?.includes(member))?.parts ?? [member];
  const result = blocks.map(g => g.filter(e => !moved.includes(e)));
  const into = result.find(g => g.some(e => e.id === target));
  if (into) into.push(...moved);
  else result.splice(from + 1, 0, moved);
  return result.filter(g => g.length);
}

export function changeBlocks(d: Draft, blocks: Block[]): Draft {
  const ids = new Set(blocks.flat().flatMap(e => e.sets.map(s => s.id)));
  const keep = (r: Rest | null) => r && ids.has(r.from) ? r : null;
  const { at, through, skipped } = pointer(d.selected);
  return { ...d, blocks, selected: pointed({ at: at && ids.has(at) ? at : null, through, skipped: skipped.filter(id => ids.has(id)) }), rest: keep(d.rest),
    undo: d.undo && ids.has(d.undo.id) ? { ...d.undo, rest: keep(d.undo.rest) } : null };
}

export function mark(d: Draft, id: string, now = Date.now(), warmups?: ReadonlySet<string>): Draft {
  for (const group of d.blocks) for (const exercise of group) {
    const round = exercise.sets.findIndex(s => s.id === id);
    if (round >= 0) return markRound(d, group, exercise, round, now, warmups);
  }
  return d;
}

function markRound(d: Draft, group: Block, exercise: Exercise, index: number, now: number, warmups?: ReadonlySet<string>): Draft {
  const set = exercise.sets[index], id = set.id;
  const sets = exercise.sets.map(s => s === set ? { ...s, done: !s.done } : s);
  const blocks = replaceExercise(d.blocks, { ...exercise, sets });
  const marks = new Set([id]);
  // A clock set back since does not make this the earlier one. The rest goes by the clock as it is now.
  const lastAction = Math.max(d.lastAction, now);
  // It takes no place of its own in what can be taken back, but that does not end before it either.
  if (warmups?.has(id)) return { ...d, blocks, selected: point(d.selected, null, marks), lastAction, undo: d.undo && { ...d.undo, lastAction } };
  if (set.done) {
    if (d.undo?.id === id) return { ...d, blocks, rest: d.undo.rest, selected: pointBack(d.selected, d.undo.selected, marks), lastAction: d.undo.lastAction, undo: null };
    return { ...d, blocks, selected: point(d.selected, id), rest: d.rest?.from === id ? null : d.rest };
  }
  // The member that actually completes the round supplies its timer, even out of order. A skipped one is not waited for.
  const { skipped } = pointer(d.selected);
  const turns = workingTurns(group, warmups);
  const member = turns.findIndex(e => e.sets.includes(set));
  const round = turns[member].sets.indexOf(set);
  const available = (e: Member) => e.sets[round] && !e.sets[round].done && !skipped.includes(e.sets[round].id);
  const partner = turns.find((e, i) => i !== member && available(e));
  const rest = partner ? null : { from: id, start: now, end: set.seconds ? now + set.seconds * 1000 : null };
  const next = turns.slice(member + 1).find(available) ?? partner;
  return { ...d, blocks, selected: point(d.selected, next?.sets[round].id ?? null, marks), rest, lastAction,
    undo: { id, rest: d.rest, selected: d.selected, lastAction: d.lastAction } };
}

export type BulkUndo = Pick<Draft, 'rest' | 'selected' | 'lastAction' | 'undo'> & {
  exerciseId: string; ids: Set<string>;
};

export function completeRemaining(d: Draft, now = Date.now(), warmups?: ReadonlySet<string>) {
  const spot = current(d, warmups);
  if (!spot) return;
  const { exercise, group } = spot;
  const ids = new Set<string>();
  let last = 0;
  const sets = exercise.sets.map((s, i) => {
    if (s.done || warmups?.has(s.id)) return s;
    ids.add(s.id);
    last = i;
    return { ...s, done: true };
  });
  if (!ids.size) return;
  const { rest, selected, lastAction, undo } = d;
  const before: BulkUndo = { exerciseId: exercise.id, ids, rest, selected, lastAction, undo };
  const timer = sets[last];
  const turns = workingTurns(group, warmups);
  const round = turns[spot.member].sets.indexOf(exercise.sets[last]);
  const { skipped } = pointer(d.selected);
  const partner = turns.some((e, i) => i !== spot.member && e.sets[round] && !e.sets[round].done && !skipped.includes(e.sets[round].id));
  const next: Draft = { ...d, blocks: replaceExercise(d.blocks, { ...exercise, sets }), selected: point(d.selected, null, ids),
    lastAction: Math.max(lastAction, now), undo: null, rest: partner ? null :
      { from: timer.id, start: now, end: timer.seconds ? now + timer.seconds * 1000 : null } };
  return { next, before };
}

export function undoRemaining(d: Draft, before: BulkUndo): Draft {
  const { exerciseId, ids, rest, selected, lastAction, undo } = before;
  // Appending and then swapping a set gives the completed card a fresh
  // exercise id. Its original set ids are still unique in the live draft.
  const exercise = d.blocks.flat().find(e => e.id === exerciseId || e.sets.some(s => ids.has(s.id)));
  if (!exercise) return d;
  const sets = exercise.sets.map(s => ids.has(s.id) ? { ...s, done: false } : s);
  return { ...d, blocks: replaceExercise(d.blocks, { ...exercise, sets }), rest, selected: pointBack(d.selected, selected, ids), lastAction, undo };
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
