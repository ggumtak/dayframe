// E: 에일리 planning, draft and day-type recovery commands. Pure validation against a snapshot the app built at submit
// time; every apply path re-reads live state before writing (see features/planning/assistantApply.ts).
import type { Habit, HabitLog } from '../../lib/shared.ts';
import { canFinishPlanning, type PlanningContext } from '../planning/assistant.ts';
import { type BindProblem, bindingProblem } from '../planning/bindings.ts';
import * as feedbackCopy from '../planning/feedbackCopy.ts';
import * as copy from '../planning/copy.ts';
import { draftFocusToApply, draftKindToApply, type DraftReview } from '../planning/draft.ts';
import { boundHabitId, MAX_DRAFT_PRIORITIES, type PlanningBindings, type PlanningRole } from '../planning/extras.ts';
import { resolvePlanningRole, type RoleState } from '../planning/settlement.ts';
import type { HabitSchedule } from '../habits/schedule.ts';

import { feedbackExcerpt, validFeedbackText } from '../../../../../packages/shared/scheduleFeedback.ts';
import type { ResolutionLines } from '../../../../../packages/shared/resolutionLines.ts';
import { describeMove, type changeDays } from '../../../../../packages/shared/dayChanges.ts';

export const planningLabels = {
  bind_planning_habit: copy.aiBindLabel,
  skip_planning: copy.aiSkipLabel,
  set_schedule_feedback: feedbackCopy.aiLabel,
  save_planning_draft: copy.aiSaveDraftLabel,
  accept_planning_draft: copy.aiAcceptDraftLabel,
  undo_day_type_change: copy.aiUndoDayLabel,
} as const;
export type PlanningCommandKind = keyof typeof planningLabels | 'complete_planning';

type Result = ReturnType<typeof changeDays>['results'][number];
type Task = { id: string; name: string; due: string };

/** What 에일리 may see and act on for planning. Built once per request; never kept. */
export type PlanningAssist = {
  date: string;
  tomorrow: string;
  /** The main text of today, yesterday and a selected past day. Read only when the request shares writing. */
  feedback?: { owner: string; date: string; text: string }[];
  /** False while the bindings record is loading, quarantined or unreadable: binding is refused. */
  bindingsReady: boolean;
  morning: RoleState;
  evening: RoleState;
  /** Unarchived habits. A role's problem means that role can't take it. */
  candidates: { id: string; name: string; morning?: BindProblem; evening?: BindProblem }[];
  draft?: {
    /** False while the drafts book is loading, or tomorrow's draft was saved by a newer version. */
    ready: boolean;
    current?: { dayKind: string | null; mitIds: readonly string[]; writeId: string };
    /** Open tasks due tomorrow: the only possible priorities, as on the evening screen. */
    tasks: Task[];
    kinds: { id: string; label: string }[];
  };
  /** Today's draft from last night, reconciled against live tasks and the calendar. */
  accept?: { writeId: string; review: DraftReview; settled: boolean | undefined; kindLabel?: string };
  /** 오늘의 한 줄 by day, as stored. Absent when it could not be read. The prompt gets words only when writing is shared. */
  resolutionLines?: ResolutionLines;
};

export type DayUndo = { available: true; revision: number; results: Result[] } | { available: false; reason: string };

export type PlanningOperation =
  | { kind: 'complete_planning' | 'skip_planning'; date: string; role: PlanningRole; habitId: string | null }
  | { kind: 'bind_planning_habit'; role: PlanningRole; habitId: string | null; expected: string | null; date: string }
  | { kind: 'set_schedule_feedback'; owner: string; date: string; text: string; expected: string }
  | { kind: 'save_planning_draft'; date: string; dayKind: string | null; mitIds: string[]; expectedWriteId: string | null }
  | { kind: 'accept_planning_draft'; date: string; writeId: string; review: DraftReview }
  | { kind: 'undo_day_type_change'; revision: number; results: Result[] };

export const isPlanningOperation = (op: { kind: string }): op is PlanningOperation =>
  op.kind === 'complete_planning' || Object.hasOwn(planningLabels, op.kind);

export function planningAssist({ date, tomorrow, feedback, bindings, habits, schedules, history, draft, accept }: {
  date: string; tomorrow: string;
  feedback?: PlanningAssist['feedback'];
  bindings: PlanningBindings | null | undefined;
  habits: readonly Habit[] | undefined;
  schedules: Readonly<Record<string, HabitSchedule | undefined>>;
  history: (id: string) => readonly HabitLog[] | undefined;
  draft?: PlanningAssist['draft'];
  accept?: PlanningAssist['accept'];
}): PlanningAssist {
  const morning = resolvePlanningRole(bindings, 'morning', habits, history, date);
  const evening = resolvePlanningRole(bindings, 'evening', habits, history, date);
  const ids = { morning: boundHabitId(bindings ?? undefined, 'morning'), evening: boundHabitId(bindings ?? undefined, 'evening') };
  const candidates = (habits ?? []).filter(h => !h.archived_at).slice(0, 80).map(h => {
    const m = bindingProblem(h, schedules[h.id], date, ids.evening);
    const e = bindingProblem(h, schedules[h.id], date, ids.morning);
    return { id: h.id, name: h.name, ...m && { morning: m }, ...e && { evening: e } };
  });
  return { date, tomorrow, feedback, bindingsReady: !!bindings && !!habits, morning, evening, candidates,
    ...draft && { draft }, ...accept && { accept } };
}

/** The morning can be finished now: the planning day is open, and a bound habit's history is known. */
function morningOpen(p: PlanningAssist, planning: PlanningContext | undefined, today: string) {
  const role = p.morning;
  if (role.availability === 'loading' || (role.availability === 'live' && !role.historyReady)) return false;
  if (role.availability === 'live') {
    // The morning screen also works with planning switched off once a habit is bound.
    return role.status === 'pending' && planning?.date === today && planning.status === 'pending' && planning.ready !== false;
  }
  return !!canFinishPlanning(planning, today);
}

export function parsePlanningOperation(kind: PlanningCommandKind, id: string, get: (key: string) => string | undefined,
  only: (...keys: string[]) => boolean, p: PlanningAssist | undefined, planning: PlanningContext | undefined,
  dayUndo: DayUndo | undefined, today: string): (PlanningOperation & { title: string; detail: string }) | null {
  if (kind === 'undo_day_type_change') {
    if (id || !only() || !dayUndo?.available) return null;
    return { kind, revision: dayUndo.revision, results: dayUndo.results, title: copy.aiUndoDayTitle,
      detail: dayUndo.results.map(r => (r.targetName ? r.name + ' → ' + r.targetName : r.name) + ' · ' + describeMove(r)).join('\n') };
  }
  if (kind === 'complete_planning' && !p) {
    // A phone without the role snapshot keeps the 3.6.0 meaning: the morning planning day only.
    if (id !== today || !only() || !canFinishPlanning(planning, today)) return null;
    return { kind, date: today, role: 'morning', habitId: null, title: copy.planningAiFinish, detail: copy.planningAiDetail(today) };
  }
  if (!p || p.date !== today) return null;
  if (kind === 'complete_planning' || kind === 'skip_planning') {
    const role = get('planning_role') ?? 'morning';
    if (id !== today || !only('planning_role') || (role !== 'morning' && role !== 'evening')) return null;
    const state = p[role];
    const live = state.availability === 'live' && !!state.id;
    if (role === 'evening') {
      if (!live || !state.historyReady || state.status !== 'pending') return null;
    } else if (!morningOpen(p, planning, today)) return null;
    const name = live ? state.name : undefined;
    const done = kind === 'complete_planning';
    const title = role === 'evening' ? done ? copy.aiFinishEveningTitle : copy.aiSkipEveningTitle
      : done ? copy.planningAiFinish : copy.aiSkipMorningTitle;
    const detail = !done ? copy.aiSkipDetail(name)
      : role === 'evening' ? copy.aiFinishHabitDetail(name ?? '')
      : name ? copy.aiFinishMorningHabitDetail(name) : copy.planningAiDetail(today);
    return { kind, date: today, role, habitId: live ? state.id : null, title, detail };
  }
  if (kind === 'bind_planning_habit') {
    const role = get('planning_role');
    const clear = get('clear_binding');
    if (!p.bindingsReady || (role !== 'morning' && role !== 'evening')) return null;
    const expected = p[role].id;
    if (clear !== undefined) {
      if (id || clear !== 'true' || !only('planning_role', 'clear_binding') || !expected) return null;
      return { kind, role, habitId: null, expected, date: today, title: copy.aiUnbindTitle(role),
        detail: copy.aiUnbindDetail(p[role].name ?? '') };
    }
    const habit = p.candidates.find(h => h.id === id);
    if (!only('planning_role') || !habit || habit[role] || expected === habit.id) return null;
    return { kind, role, habitId: habit.id, expected, date: today, title: habit.name, detail: copy.aiBindDetail(role, habit.name) };
  }
  if (kind === 'set_schedule_feedback') {
    const day = p.feedback?.find(row => row.date === id);
    const text = only('diary_mode') && get('diary_mode') === 'clear' ? '' : only('diary_content') ? get('diary_content') : undefined;
    if (!day || id > today || !validFeedbackText(text) || text === day.text) return null;
    return { kind, owner: day.owner, date: id, text, expected: day.text, title: feedbackCopy.aiTitle(id, text, day.text),
      detail: feedbackCopy.aiDetail(text, day.text) };
  }
  if (kind === 'save_planning_draft') {
    const d = p.draft;
    const dayKind = get('day_kind');
    const order = get('ordered_ids');
    if (!d?.ready || id !== p.tomorrow || !only('day_kind', 'ordered_ids') || !dayKind || !order) return null;
    const kind_ = dayKind === 'default' ? null : d.kinds.find(k => k.id === dayKind);
    if (kind_ === undefined) return null;
    const ids = order === 'none' ? [] : order.split(',').map(token => token.trim());
    if (ids.length > MAX_DRAFT_PRIORITIES || new Set(ids).size !== ids.length) return null;
    const picks = ids.map(taskId => d.tasks.find(t => t.id === taskId));
    if (picks.some(t => !t)) return null;
    const kindId = kind_?.id ?? null;
    if (d.current && d.current.dayKind === kindId && d.current.mitIds.join() === ids.join()) return null;
    return { kind, date: p.tomorrow, dayKind: kindId, mitIds: ids, expectedWriteId: d.current?.writeId ?? null,
      title: copy.aiDraftTitle(p.tomorrow),
      detail: [kind_ ? copy.aiDraftKind(kind_.label) : copy.aiDraftCalendarKind,
        copy.aiDraftPriorities(picks.map(t => t!.name)), copy.aiDraftNote].join(' · ') };
  }
  if (kind === 'accept_planning_draft') {
    const a = p.accept;
    if (id !== today || !only() || !a || a.settled !== false || a.review.date !== today || !morningOpen(p, planning, today)) return null;
    // Anything that needs her pick on the confirm screen stays on the phone.
    // A deleted day kind, two different priority lists, or a draft kind that would replace a day she set by hand.
    if (draftKindToApply(a.review) === 'needed' || draftFocusToApply(a.review) === 'needed' || a.review.kind.state === 'conflict') return null;
    return { kind, date: today, writeId: a.writeId, review: a.review, title: copy.aiAcceptTitle(today),
      detail: copy.aiAcceptDetail(draftKindToApply(a.review) === undefined ? undefined : a.kindLabel,
        draftFocusToApply(a.review) === 'write' ? a.review.ids.length : 0) };
  }
  return null;
}

/** The part of the snapshot the model sees: ids, names and states only. */
export function planningPrompt(p: PlanningAssist | undefined, dayUndo: DayUndo | undefined, shareWriting: boolean) {
  if (!p && !dayUndo) return undefined;
  const role = (r: RoleState) => ({ habit_id: r.id, name: r.name, availability: r.availability,
    status: r.availability === 'live' && r.historyReady ? r.status : undefined });
  return {
    ...p && {
      scheduleFeedback: shareWriting ? p.feedback?.map(({ date, text }) => ({ date, text: feedbackExcerpt(text) })) : undefined,
      planningRoles: {
        date: p.date, tomorrow: p.tomorrow, bindingsReady: p.bindingsReady, morning: role(p.morning), evening: role(p.evening),
        candidates: p.candidates.slice(0, 40).map(({ id, name, morning, evening }) => ({ id, name,
          ...morning && { morningProblem: morning }, ...evening && { eveningProblem: evening } })),
      },
      ...p.draft && { tomorrowDraft: { ready: p.draft.ready, current: p.draft.current && { day_kind: p.draft.current.dayKind,
        priorities: p.draft.current.mitIds }, candidates: p.draft.tasks.slice(0, 40), dayKinds: p.draft.kinds } },
      ...p.accept && { todayDraft: { settled: p.accept.settled, priorities: p.accept.review.ids,
        needsChoice: draftKindToApply(p.accept.review) === 'needed' || draftFocusToApply(p.accept.review) === 'needed'
          || p.accept.review.kind.state === 'conflict' } },
    },
    ...dayUndo && { dayTypeUndo: dayUndo.available
      ? { available: true, latest: dayUndo.results.map(r => ({ source: r.source, name: r.name, target: r.targetName })) }
      : { available: false } },
  };
}
