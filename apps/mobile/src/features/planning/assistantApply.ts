// E: 에일리's planning, draft and day-type recovery writes. Runs only after the owner approved the preview, and each
// path re-reads the live state the preview was built from: a change in between writes nothing.
import { useCallback, useEffect, useRef } from 'react';

import { habitHistory, useHabitActions } from '@/data/habits';
import { useSession } from '@/data/session';
import { bySchedule } from '@/data/tasks';
import type { DayUndo, PlanningAssist, PlanningOperation } from '@/features/ai/planningCommands';
import { planningAssist } from '@/features/ai/planningCommands';
import { dayKindOn, withDayKind } from '@/features/dayType/model';
import { dayTypes } from '@/features/dayType/store';
import type { HabitSchedule } from '@/features/habits/schedule';
import { resolutionLines as lineStore } from '@/features/insights/store';
import { getPersonalPrefs } from '@/features/settings/prefsStore';
import { saveDays } from '@/features/sync/assistantSave';
import {
  accessPlanning, accessPlanningDrafts, accessPlanningExtras, planningDraftsProtection, planningDraftsSnapshot,
  planningExtrasProtection, planningExtrasSnapshot, recordOwner, syncedRows,
} from '@/features/sync/storage';
import { applyDailyPriorities, DailyFocusChanged, getDailyFocus } from '@/features/tasks/mitStore';
import { dueDate } from '@/lib/dayMath';
import { deviceTimeZone, logicalDayStart, logicalToday, Temporal } from '@/lib/dates';
import { uuid } from '@/lib/ids';
import { type Habit, nextOccurrence, type Task } from '@/lib/shared';

import { dayKeys, dayTransaction, DayError, equalData } from '../../../../../packages/shared/dayChanges';

import { AcceptChanged, acceptPlanningDraft } from './applyDraft';
import { bindPlanningHabit } from './bindings';
import { DraftChanged, makePlanningDraft, planningDraft, putPlanningDraft, reconcileDraft, tomorrowOf } from './draft';
import { boundHabitId, planningBindings, planningBindingsKey, planningDraftKey, unboundPlanning } from './extras';
import { applyFeedback, feedbackContext } from './feedbackContext';
import { finishPlanning } from './native';
import { buildPlanningReview } from './review';
import { finishPlanningRole, resolveMorningSettlement, resolvePlanningRole } from './settlement';
import { planningDay } from './state';

type Schedules = Readonly<Record<string, HabitSchedule | undefined>>;
type Kind = { id: string; label: string };
const today = () => logicalToday(deviceTimeZone(), getPersonalPrefs().dayStartHour).toString();

/** The bindings as the settings screen sees them: undefined loading, null unusable. */
function bindingsOf(owner: string) {
  const book = planningExtrasSnapshot(owner);
  if (book === undefined) return undefined;
  if (!book || planningExtrasProtection(owner)?.has(planningBindingsKey)) return null;
  return planningBindings(book) ?? unboundPlanning;
}

/**
 * The planning snapshot for one request. Reads the companion books from disk (already loaded on most phones) and
 * the cached habit history; no query, timer or listener is started.
 */
export async function buildPlanningAssist(owner: string, { habits, tasks, kinds, schedules, feedbackDate }: {
  feedbackDate?: string;
  habits: readonly Habit[] | undefined; tasks: readonly Task[]; kinds: readonly Kind[]; schedules: Schedules;
}): Promise<PlanningAssist | undefined> {
  const date = today();
  const tomorrow = tomorrowOf(date);
  const hour = getPersonalPrefs().dayStartHour;
  const [feedback, extras, drafts, plan, resolutionLines] = await Promise.all([
    feedbackDate ? feedbackContext(owner, date, feedbackDate).catch(() => []) : undefined,
    accessPlanningExtras(owner).catch(() => null), accessPlanningDrafts(owner).catch(() => null), accessPlanning(owner).catch(() => null),
    lineStore.getWhenReady().catch(() => undefined),
  ]);
  const bindings = extras === null ? null : bindingsOf(owner);
  const history = (id: string) => habitHistory(id, date);
  const blocked = (day: string) => !drafts || !!planningDraftsProtection(owner)?.has(planningDraftKey(day));
  const dayRef = logicalDayStart(Temporal.PlainDate.from(date), deviceTimeZone(), hour).epochMilliseconds + 12 * 3_600_000;
  const due = buildPlanningReview(tasks, bySchedule, dayRef, hour, 1, [], { date: tomorrow, next: nextOccurrence }).due;
  const next = drafts && !blocked(tomorrow) ? planningDraft(drafts, tomorrow) : undefined;
  const mine = drafts && !blocked(date) ? planningDraft(drafts, date) : undefined;
  let accept: PlanningAssist['accept'];
  if (mine && plan) {
    const review = reconcileDraft(mine, tasks, kinds, getDailyFocus(date), dayTypes.get());
    const settlement = resolveMorningSettlement(planningDay(plan, date), resolvePlanningRole(bindings, 'morning', habits, history, date));
    accept = { writeId: mine.writeId, review, settled: settlement.ready ? settlement.settled : undefined,
      kindLabel: kinds.find(k => k.id === review.kind.draft)?.label };
  }
  const assist = planningAssist({
    date, tomorrow, bindings, habits, schedules, history, feedback,
    draft: {
      ready: !blocked(tomorrow),
      ...next && { current: { dayKind: next.dayKind, mitIds: next.mitIds, writeId: next.writeId } },
      tasks: due.filter(task => !!task.due_at).slice(0, 60).map(task => ({ id: task.id, name: task.title, due: task.due_at! })),
      kinds: kinds.map(({ id, label }) => ({ id, label })),
    },
    accept,
  });
  return recordOwner() === owner ? { ...assist, resolutionLines } : assist;
}

/** Whether the latest day-type change can be undone, judged by the exact replay check the save runs. */
export function buildDayUndo(owner: string, habits: { id: string; name: string; archived: boolean }[]): DayUndo {
  try {
    const rows = syncedRows(owner, dayKeys);
    const { results } = dayTransaction(rows, habits, 'undo');
    return { available: true, revision: rows[2]?.revision ?? 0, results };
  } catch (e) {
    return { available: false, reason: e instanceof DayError ? e.message : 'unavailable' };
  }
}

export type PlanningApplyResult = 'ok' | 'pending' | 'stale' | 'failed';

/** Applies one approved planning operation. Each call rechecks owner, day, bindings and revisions first. */
export function useAssistantPlanning() {
  const { account } = useSession();
  const owner = account?.id ?? '';
  const ownerRef = useRef(owner);
  useEffect(() => { ownerRef.current = owner; }, [owner]);
  const { setLog } = useHabitActions();

  const finishMorningOrEvening = useCallback(async (date: string, role: 'morning' | 'evening',
    outcome: 'done' | 'skipped', habitId: string | null, habits: readonly Habit[] | undefined): Promise<PlanningApplyResult> => {
    if (habitId || role === 'evening') {
      const result = await finishPlanningRole(owner, date, role, outcome, habitId, {
        owner: () => ownerRef.current, today, bindings: () => bindingsOf(owner),
        history: (id, day) => habitHistory(id, day),
        setLog: vars => setLog(vars),
        settle: (id, day, value) => finishPlanning(id, day, value),
      });
      return result === 'ok' || result === 'pending' ? result : result === 'stale' || result === 'history' ? 'stale' : 'failed';
    }
    // No live morning habit (unbound, archived or incompatible): the planning day alone, exactly as the morning screen.
    const morning = resolvePlanningRole(bindingsOf(owner), 'morning', habits, () => undefined, date);
    if (ownerRef.current !== owner || today() !== date || morning.availability === 'loading' || morning.availability === 'live') return 'stale';
    const device = await finishPlanning(owner, date, outcome);
    return device?.status === 'RELEASE_PENDING' ? 'pending' : 'ok';
  }, [owner, setLog]);

  return useCallback(async (op: PlanningOperation, live: {
    habits: readonly Habit[] | undefined; schedules: Schedules; tasks: readonly Task[]; kinds: readonly Kind[];
  }): Promise<PlanningApplyResult> => {
    if (!owner || ownerRef.current !== owner) return 'stale';
    try {
      switch (op.kind) {
        case 'complete_planning':
        case 'skip_planning':
          return await finishMorningOrEvening(op.date, op.role, op.kind === 'complete_planning' ? 'done' : 'skipped', op.habitId, live.habits);
        case 'bind_planning_habit': {
          if (today() !== op.date) return 'stale';
          await accessPlanningExtras(owner, book => {
            if (planningExtrasProtection(owner)?.has(planningBindingsKey)
              || boundHabitId(planningBindings(book), op.role) !== op.expected) throw new DraftChanged();
            return bindPlanningHabit(book, op.role, op.habitId, live.habits, live.schedules, op.date);
          });
          return 'ok';
        }
        case 'set_schedule_feedback': {
          if (op.owner !== owner || op.date > today()) return 'stale';
          await applyFeedback(owner, op);
          return 'ok';
        }
        case 'save_planning_draft': {
          if (tomorrowOf(today()) !== op.date) return 'stale';
          const open = new Map(live.tasks.filter(task => !task.completed_at).map(task => [task.id, task]));
          const picks = op.mitIds.map(id => open.get(id));
          if (picks.some(task => !task?.due_at || dueDate(task)?.toString() !== op.date)) return 'stale';
          if (op.dayKind !== null && !live.kinds.some(k => k.id === op.dayKind)) return 'stale';
          const draft = makePlanningDraft({ date: op.date, dayKind: op.dayKind, picks: picks as Task[], updatedAt: new Date(), writeId: uuid() });
          await accessPlanningDrafts(owner, book => {
            if (planningDraftsProtection(owner)?.has(planningDraftKey(op.date))) throw new DraftChanged();
            return putPlanningDraft(book, draft, op.expectedWriteId);
          });
          return 'ok';
        }
        case 'accept_planning_draft': {
          const plan = await accessPlanning(owner);
          const bindings = bindingsOf(owner);
          const morning = resolvePlanningRole(bindings, 'morning', live.habits, id => habitHistory(id, op.date), op.date);
          const settlement = resolveMorningSettlement(planningDay(plan, op.date), morning);
          const liveId = morning.availability === 'live' ? morning.id : null;
          const books = planningDraftsSnapshot(owner);
          const current = books ? planningDraft(books, op.date) : undefined;
          if (!current || current.writeId !== op.writeId) return 'stale';
          let finished: PlanningApplyResult = 'failed';
          const result = await acceptPlanningDraft(owner, op.date, op.writeId, op.review, {}, {
            owner: () => ownerRef.current, today,
            settled: () => settlement.ready ? settlement.settled : undefined,
            draft: () => {
              const book = planningDraftsSnapshot(owner);
              return book ? planningDraft(book, op.date) ?? null : book;
            },
            review: () => reconcileDraft(current, live.tasks, live.kinds, getDailyFocus(op.date), dayTypes.get()),
            commitKind: (day, kind, expected) => dayTypes.commit(prev => {
              if ((prev.kinds[day] ?? null) !== expected
                && dayKindOn(day, prev.kinds, prev.week, prev.custom, prev.hiddenBuiltins) !== kind) throw new AcceptChanged();
              return { ...prev, kinds: withDayKind(prev.kinds, day, kind, prev.week, today(), prev.custom, prev.hiddenBuiltins) };
            }),
            commitPriorities: (day, ids, expected) => applyDailyPriorities(day, ids, expected).catch((error: unknown) => {
              throw error instanceof DailyFocusChanged ? new AcceptChanged() : error;
            }),
            finish: async () => {
              finished = await finishMorningOrEvening(op.date, 'morning', 'done', liveId, live.habits);
              return finished === 'ok' || finished === 'pending';
            },
          });
          return result === 'ok' ? finished : result === 'failed' || result === 'finishFailed' ? 'failed' : 'stale';
        }
        case 'undo_day_type_change': {
          const habits = (live.habits ?? []).map(h => ({ id: h.id, name: h.name, archived: !!h.archived_at }));
          const rows = syncedRows(owner, dayKeys);
          // The same latest change the owner saw: anything newer since the preview refuses.
          if ((rows[2]?.revision ?? 0) !== op.revision || !equalData(dayTransaction(rows, habits, 'undo').results, op.results)) return 'stale';
          await saveDays(owner, habits, { undoRevision: op.revision });
          return 'ok';
        }
      }
    } catch (error) {
      return error instanceof DraftChanged || error instanceof DayError ? 'stale' : 'failed';
    }
  }, [owner, finishMorningOrEvening]);
}
