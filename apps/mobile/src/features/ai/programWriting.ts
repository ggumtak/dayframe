import { equalData } from '../../../../../packages/shared/dayChanges.ts';
import { parseRecordDate } from '../../../../../packages/shared/recordDate.ts';
import { monthKey, uid } from '../../../../../packages/shared/workout.ts';
import {
  editLog, type Move, moveProgram, regularLog, type SetPatch, startProgramLog,
} from '../../../../../packages/shared/workoutActions.ts';
import {
  type LoggedExercise, maxFields, type OneRM, ProgramError, readinessFields,
  type Readiness, type SessionExtra, type SessionLog, type SetKind, validDay, validRpe,
} from '../../../../../packages/shared/workoutProgram.ts';
import { logicalDateForInstant, parsedDue } from '../../lib/dayMath.ts';
import { formatHHMM } from './time.ts';
import type { WeekStartDay } from '../tasks/weekNav.ts';
import { history, saveEntry } from '../workout/state.ts';
import { copy, exercisePosition, groupLabel, kindNames, liftNames, programAi as ui, scoreNames } from '../workout/program/copy.ts';
import type { WorkoutPair } from '../workout/program/regular.ts';
import {
  extraFor, programIndex, programTemplate, readinessOf, saveIndex, saveMax, saveReadiness, saveSession,
} from '../workout/program/state.ts';
import { createProgramView } from '../workout/program/view.ts';
import { blockWeeks, calendarWeeks } from '../workout/program/weeks.ts';

export const programParams = [
  'workout_action', 'block', 'week', 'day', 'set', 'kg', 'reps', 'seconds', 'rpe', 'set_kind',
  'bodyweightKg', ...readinessFields, ...maxFields,
] as const;
type Slot = {
  view: { target_id: string; name: string; position: number; time: string }; log: SessionLog; before?: SessionLog; block: number; exercise: number;
};
export type ProgramTargets = {
  owner: string; date: string; pair: WorkoutPair; slots: Slot[]; current?: SessionLog; locked: boolean;
  cards: { target_id: string; name: string }[];
};
type Change = (pair: WorkoutPair) => WorkoutPair;
export type ProgramEdit = {
  kind: 'set_workout_program'; title: string; detail: string;
  /** Said once it is saved. */
  saved: string;
  apply: (pair: WorkoutPair, owner: string, date: string) => WorkoutPair;
};

const setView = (ex: LoggedExercise) => ex.sets.map(s => [
  ex.groups.find(g => g.id === s.groupId)?.kind, s.done, s.kg, s.actualSeconds ?? s.reps, s.actualRpe,
]);

// Explicit, one-turn attachment. The local pair, live draft and guard data are
// never part of record. Put the day's targets ahead of the 4-week comparisons.
export function programAttachment(pair: WorkoutPair, owner: string, date: string, zone: string, dayStart: number,
  start: WeekStartDay, blocked?: ReadonlySet<string>, now = Date.now()) {
  const dateOf = (t: number) => logicalDateForInstant(new Date(t).toISOString(), zone, dayStart)?.toString() ?? '';
  const view = createProgramView()(pair.programs, blocked, date, dateOf);
  if (view.protected) throw new ProgramError();
  const { active, index, logs, maxima, max, hints } = view;
  const locked = !!view.current || view.conflicts || !!index.otherProgress?.length || !!index.otherActiveIds?.length;
  const currentLogs = logs.filter(l => l.program?.id === index.activeId &&
    l.program?.expectedCursorId === active?.progress.cursorId);
  const current = currentLogs.length === 1 ? currentLogs[0] : undefined;
  const cards = index.programs.map(p => ({
    target_id: p.id, name: p.name, active: index.activeId === p.id, next: index.progress.find(c => c.id === p.id)?.next,
  }));
  const slots: Slot[] = [];
  const names = new Set<string>();
  function add(log: SessionLog, before: SessionLog | undefined, source: string) {
    let position = 0;
    const clock = parsedDue({ due_at: new Date(log.start).toISOString(), timezone: zone });
    const time = clock && source !== 'new' ? formatHHMM(clock.minutes) : '';
    return log.blocks.flatMap((group, block) => group.map((ex, exercise) => {
      const brief = {
        target_id: 'slot-' + slots.length, source, date: log.date, time, workout: log.name, position: ++position, name: ex.name,
        plan: ex.groups.map(groupLabel), sets: setView(ex), memo: ex.memo ?? '',
      };
      slots.push({ view: brief, log, before, block, exercise });
      return brief;
    }));
  }
  const day = active?.day;
  const block = active?.progress.next?.block ?? 3;
  if (day) for (const item of day.items) if (item.type === 'exercise') names.add(item.name);
  const fresh = active && day && !active.done && !currentLogs.length && !locked
    ? startProgramLog(index, active.template, date, now, copy.when(day)) : undefined;
  const today = current ? add(current, current, 'current') : fresh ? add(fresh, undefined, 'new') : [];
  const recent = logs.filter(l => l.program?.id === index.activeId && l !== current).slice(0, 3)
    .flatMap(l => add(l, l, 'saved'));
  const regular = history(pair.workouts);
  const routines = regular.slice(0, 3).flatMap(entry => {
    const extra = extraFor(pair.programs, entry);
    return add(extra ?? regularLog(entry, dateOf(entry.start)), extra, 'routine');
  });
  const weeks: Record<string, unknown>[] = [];
  let size = 0;
  function compare(name: string, source: string, rows: unknown[]) {
    const line = { name, source, rows };
    weeks.push(line);
    size += JSON.stringify(line).length;
  }
  if (active) {
    for (const d of active.template.days) if (d.block === block) {
      for (const item of d.items) if (item.type === 'exercise') names.add(item.name);
    }
    for (const name of names) {
      if (size >= 16000) break;
      compare(name, 'program', blockWeeks(name, active.template, block, logs));
    }
  }
  for (const name of new Set(routines.map(r => r.name))) {
    if (size >= 16000) break;
    compare(name, 'routine', calendarWeeks(name, date, start, regular, pair.programs, dateOf));
  }
  // Keep the leading comparison and the most recent editable slots visible
  // even when several large sessions compete for the 16k excerpt.
  const record = {
    programs: cards, locked, doneToday: active?.done, canAdvance: !!current && !active?.done && !locked,
    today, guidance: day?.items.flatMap(i => i.type === 'exercise' ? i.note ? [i.note] : [] : [i.text]),
    readiness: readinessOf(pair.programs, date).slice(-6), previous: hints, max, maxima: maxima.slice(0, 6),
    fourWeeks: weeks.slice(0, 6), recent: recent.slice(0, 8), routines: routines.slice(0, 8),
    moreComparisons: weeks.slice(6), olderSlots: [...recent.slice(8), ...routines.slice(8)],
  };
  return { area: ui.area, date, record, program: { owner, date, pair, cards, slots,
    locked, current: record.canAdvance ? current : undefined } };
}

function describeSet(ex: LoggedExercise, n: number) {
  const s = ex.sets[n - 1];
  const group = ex.groups.find(g => g.id === s.groupId)!;
  return [kindNames[group.kind], s.done ? ui.complete : ui.incomplete, s.kg && s.kg + ' kg',
    s.actualSeconds != null ? copy.time(s.actualSeconds) : s.reps && s.reps + copy.times,
    s.actualRpe == null ? copy.noRpe : copy.rpeValue(s.actualRpe)].filter(Boolean).join(' · ');
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new ProgramError('changed');
}

export function previewProgram(t: ProgramTargets, excerpt: string, id: string, fields: ReadonlyMap<string, unknown>,
  today: string): ProgramEdit | null {
  if (t.locked || today !== t.date) return null;
  const { pair } = t;
  const { programs } = pair;
  const action = fields.get('workout_action');
  function value(key: string) {
    const v = fields.get(key);
    check(typeof v === 'string' && v.trim());
    return v.trim();
  }
  function num(key: string) {
    const raw = value(key);
    check(/^\d+(\.\d+)?$/.test(raw));
    return Number(raw);
  }
  const only = (...keys: string[]) => check([...fields.keys()].every(k => k === 'workout_action' || keys.includes(k)));
  const shown = (v: object) => excerpt.includes(JSON.stringify(v));
  function propose(done: keyof typeof ui.saved, title: string, detail: string, change: Change): ProgramEdit {
    // Validate and quota-check the entire proposed edit before showing it.
    change(pair);
    return { kind: 'set_workout_program', title, detail, saved: ui.saved[done], apply(fresh, owner, date) {
      check(owner === t.owner && date === today);
      // A sync acknowledgement may replace the envelope, never its content.
      check(programs.size === fresh.programs.size);
      for (const [key, row] of programs) {
        const next = fresh.programs.get(key);
        check(next && (next.pending ?? next.base) === (row.pending ?? row.base));
      }
      return change(fresh);
    } };
  }
  try {
    if (action === 'readiness' || action === 'max') {
      check(id === today && parseRecordDate(id));
      const ready = action === 'readiness';
      const keys = ready ? ['bodyweightKg', ...readinessFields] : maxFields;
      only(...keys);
      const labels: Record<string, string> = { ...scoreNames, ...liftNames, bodyweightKg: ui.bodyweightKg };
      const entries = keys.filter(k => fields.has(k)).map(k => [k, num(k)] as const);
      check(entries.length);
      const row = { id: uid(), date: today, ...Object.fromEntries(entries) };
      return propose(action, today + ' · ' + (ready ? ui.ready : ui.max),
        entries.map(([k, v]) => labels[k] + ' ' + v + (k.endsWith('Kg') ? ' kg' : '/10')).join(' · '),
        fresh => ({ ...fresh, programs: ready ? saveReadiness(fresh.programs, row as Readiness) : saveMax(fresh.programs, row as OneRM) }));
    }
    if (action === 'activate' || action === 'jump' || action === 'advance') {
      const card = t.cards.find(c => c.target_id === id);
      check(card && shown(card));
      only(...(action === 'jump' ? ['block', 'week', 'day'] : []));
      const template = programTemplate(programs, id);
      let move: Move;
      if (action === 'jump') {
        const day = { block: num('block'), week: num('week'), day: num('day') };
        check(validDay(day));
        move = { action, day };
      } else if (action === 'advance') {
        check(t.current && t.slots.filter(s => s.log === t.current).every(s => shown(s.view)));
        move = { action, log: t.current };
      } else move = { action };
      const before = programIndex(programs);
      const next = moveProgram(before, template, move);
      const from = before.progress.find(p => p.id === id)?.next;
      const to = next.progress.find(p => p.id === id)?.next;
      const detail = [action !== 'activate' && from && copy.when(from), to ? copy.when(to) : copy.finished]
        .filter(Boolean).join(' → ');
      return propose(action, card.name + ' · ' + ui[action], action === 'advance'
        ? detail + '\n' + ui.confirmAdvance(t.current!.blocks.flat().reduce((n, e) => n + e.sets.filter(s => s.done).length, 0)) : detail,
      fresh => ({ ...fresh, programs: saveIndex(fresh.programs, before, next) }));
    }
    check(action === 'set' || action === 'memo');
    const slot = t.slots.find(s => s.view.target_id === id);
    check(slot && shown(slot.view));
    const { before, log, block, exercise } = slot;
    check(value('date') === log.date);
    let patch: SetPatch;
    if (action === 'memo') {
      only('date', 'diary_content');
      check(before || 'basis' in log);
      patch = { memo: value('diary_content') };
    } else {
      only('date', 'set', 'kg', 'reps', 'seconds', 'rpe', 'set_kind');
      patch = { set: num('set') };
      if (fields.has('kg')) patch.kg = value('kg');
      if (fields.has('reps')) patch.reps = value('reps');
      if (fields.has('seconds')) patch.seconds = num('seconds');
      if (fields.has('rpe')) {
        const rpe = value('rpe') === 'clear' ? null : num('rpe');
        check(rpe === null || validRpe(rpe));
        patch.rpe = rpe;
      }
      if (fields.has('set_kind')) {
        const kind = value('set_kind');
        check(Object.hasOwn(kindNames, kind));
        patch.kind = kind as SetKind;
      }
      if (!before && log.program) check(patch.reps || patch.seconds);
    }
    const ex = log.blocks[block][exercise];
    const next = editLog(log, block, exercise, ex.name, patch);
    const after = next.blocks[block][exercise];
    const detail = 'memo' in patch ? ui.memo + ' · ' + patch.memo
      : ui.set(patch.set) + '\n' + describeSet(ex, patch.set) + ' → ' + describeSet(after, patch.set);
    const kept = before || 'basis' in log;
    return propose(action === 'memo' ? 'memo' : kept ? 'editLog' : 'newLog', [log.date, slot.view.time, log.name, exercisePosition(slot.view.position), ex.name].filter(Boolean).join(' · '),
      (kept ? ui.editLog : ui.newLog) + '\n' + detail, fresh => {
        let workouts = fresh.workouts;
        if ('basis' in next) {
          const basis = (log as SessionExtra).basis;
          check(equalData(workouts.get(monthKey(log.start)), pair.workouts.get(monthKey(log.start))));
          workouts = saveEntry(workouts, next.basis, basis);
        }
        return { workouts, programs: saveSession(fresh.programs, next, before) };
      });
  } catch { return null; }
}
