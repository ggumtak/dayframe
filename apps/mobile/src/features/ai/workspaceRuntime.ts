import { router } from 'expo-router';

import { createMistake, editMistake, getDiaryMap, getMistakeStore, removeDiaryEntry, removeMistake,
  restoreDeletedDiary, restoreMistakeChange, saveMistakeFixPlan, toggleMistakeDone } from '@/features/diary/store';
import { addBreakIdea, breakIdeas, removeBreakIdea, restoreBreakIdea } from '@/features/breakIdeas/store';
import { applyDayTypeEdit } from '@/features/dayType/store';
import { addDuration, removeDuration } from '@/features/routineRun/durations';
import { isRoutineRunActive } from '@/features/routineRun/run';
import { routineDurations } from '@/features/routineRun/store';
import { habitModalOpen } from '@/features/taskRun/store';
import type { useTaskRun } from '@/features/taskRun/controller';
import type { FocusStatusValue } from '@/features/focus/runtime';
import { patchInsight } from '@/features/insights/model';
import { insights, restoreInsight } from '@/features/insights/store';
import { savePositions, type useTaskActions } from '@/data/tasks';
import { deleteCustomTemplate, getCustomTemplates, restoreCustomTemplate, saveCustomTemplate } from '@/features/tasks/templates';
import { deleteSavedFilter, getSavedFilters, saveFilter, undoFilterChange } from '@/features/tasks/savedFilters';
import { taskPomos } from '@/features/tasks/taskPomo';
import { setTabHidden } from '@/features/settings/tabBar';
import { getTabBarConfig, setTabBarConfig } from '@/features/settings/tabBarStore';

import { sameIdea } from '../../../../../packages/shared/breakIdeas.ts';

import { guideRoute } from './appGuide';
import { type ItemOrder, orderChange } from './itemCommands';
import type { FocusRecord } from './recordCommands';
import { planChanged, type WorkspaceOperation } from './workspaceCommands';

interface Applied {
  undo?: () => void;
  navigate?: () => void;
  timer?: boolean;
  /** Gone for good: nothing can bring it back. */
  permanent?: boolean;
  /** Not kept on this device first: false when the server did not take it. */
  saved?: Promise<boolean>;
}

type Targets = { run: ReturnType<typeof useTaskRun>; tasks: ReadonlyMap<string, unknown>; lists: ReadonlyMap<string, unknown>; habits: ReadonlyMap<string, unknown>;
  order: () => ItemOrder; deleteFocus: (record: FocusRecord) => boolean; duplicate: (id: string) => Promise<(() => void) | null>; reorderTasks: ReturnType<typeof useTaskActions>['reorder'] };

/** Called only after preview (and, for deletions, the separate confirmation). A null result is a stale draft. */
export async function applyWorkspaceOperation(op: WorkspaceOperation, focus: FocusStatusValue, current: Targets): Promise<Applied | null> {
  if ('meditation' in op) return null; // Asynchronous approval is handled by ask.tsx.
  switch (op.kind) {
    case 'complete_planning':
    case 'skip_planning':
    case 'bind_planning_habit':
    case 'set_schedule_feedback':
    case 'save_planning_draft':
    case 'accept_planning_draft':
    case 'undo_day_type_change':
      // The asynchronous native release, habit logs and durable account writes run in ask.tsx.
      return null;
    case 'capture_insight':
    case 'set_resolution_line':
    case 'delete_resolution_line':
    case 'choose_resolution':
    case 'clear_resolution':
    case 'set_week_commitment':
    case 'link_mistake_task':
    case 'add_wish':
    case 'update_wish':
    case 'reorder_wishes':
    case 'delete_wish':
    case 'add_practice':
    case 'update_practice':
    case 'log_practice':
    case 'update_practice_log':
    case 'delete_practice_log':
    case 'set_practice_pledge':
    case 'delete_practice_pledge':
    case 'check_skin':
      // Kept per account: writingRuntime.ts applies them.
      return null;
    case 'set_reading_goal':
    case 'add_reading_book':
    case 'log_reading':
    case 'remove_reading_book':
    case 'delete_workout_record':
    case 'edit_workout_routine':
    case 'add_workout_routine':
    case 'delete_workout_routine':
    case 'reorder_workout_routines':
    case 'restore_workout_routines':
    case 'edit_skin_routine':
    case 'update_reading_book':
    case 'set_workout_memo':
    case 'set_workout_program':
    case 'set_workout_tip':
    case 'set_weekly_memo':
    case 'merge_day_type':
    case 'delete_day_type':
      // These must be applied together by the guarded account transaction.
      return null;
    case 'add_day_type':
    case 'restore_day_type':
    case 'update_day_type':
    case 'reorder_day_types': {
      const applied = applyDayTypeEdit(op.edit);
      return applied && 'undo' in applied ? applied : null;
    }
    case 'delete_focus_record':
      return current.deleteFocus(op.record) ? { permanent: true } : null;
    case 'duplicate_task':
      return current.duplicate(op.target.id).then((undo) => undo && { undo });
    case 'reorder_tasks':
    case 'reorder_lists':
    case 'reorder_sections': {
      const change = orderChange(current.order(), op.kind, op.ids);
      if (!change) return null;
      if (op.kind === 'reorder_tasks') {
        current.reorderTasks(change.next);
        return { undo: () => current.reorderTasks(change.before) };
      }
      const rows = op.kind === 'reorder_lists' ? 'projects' : 'sections';
      return { saved: savePositions(rows, change.next), undo: () => savePositions(rows, change.before) };
    }
    case 'add_template': {
      if (getCustomTemplates().some(item => item.title === op.input.title)) return null;
      const created = saveCustomTemplate({ ...op.input, icon: 'check-square' });
      return { undo: () => deleteCustomTemplate(created.id) };
    }
    case 'delete_template': {
      const index = getCustomTemplates().findIndex(item => item.id === op.template.id);
      const template = getCustomTemplates()[index];
      if (!template || template !== op.template) return null;
      deleteCustomTemplate(template.id);
      return { undo: () => restoreCustomTemplate(template, index) };
    }
    case 'add_break_idea': {
      if (breakIdeas.get().some(item => sameIdea(item.text, op.text))) return null;
      const added = addBreakIdea(op.text);
      return added && { undo: () => removeBreakIdea(added.id) };
    }
    case 'delete_break_idea': {
      const index = breakIdeas.get().findIndex(item => item.id === op.idea.id && item.text === op.idea.text);
      const removed = index < 0 ? undefined : removeBreakIdea(op.idea.id);
      return removed ? { undo: () => restoreBreakIdea(removed, index) } : null;
    }
    case 'add_run_length':
    case 'remove_run_length': {
      const adding = op.kind === 'add_run_length', list = routineDurations.get();
      if (list.includes(op.minutes) === adding) return null;
      const [change, back] = adding ? [addDuration, removeDuration] : [removeDuration, addDuration];
      routineDurations.set(now => change(now, op.minutes));
      return { undo: () => routineDurations.set(now => back(now, op.minutes)) };
    }
    case 'search_tasks':
      return { navigate: () => router.push({ pathname: '/search', params: { q: op.query } }) };
    case 'open_filter':
      return getSavedFilters().includes(op.filter) ? { navigate: () => router.navigate({
        pathname: '/inbox', params: { scope: 'view:' + op.filter.id, at: String(Date.now()) },
      }) } : null;
    case 'delete_filter':
    case 'add_filter':
    case 'update_filter': {
      const before = getSavedFilters();
      if (op.kind === 'delete_filter') {
        if (!before.includes(op.filter)) return null;
        deleteSavedFilter(op.filter.id);
      } else {
        if (op.before && !before.includes(op.before)) return null;
        if (before.some(item => item.name === op.input.name && item !== op.before)) return null;
        saveFilter(op.input);
      }
      const after = getSavedFilters();
      return after === before ? null : { undo: () => undoFilterChange(before, after) };
    }
    case 'open_screen':
      return { navigate: () => router.navigate(guideRoute(op.screen, op.date) as never) };
    case 'open_task':
      return current.tasks.has(op.target.id)
        ? { navigate: () => router.push({ pathname: '/task/[id]', params: { id: op.target.id } }) } : null;
    case 'open_habit':
      return current.habits.has(op.target.id)
        ? { navigate: () => router.push({ pathname: '/habit/[id]', params: { id: op.target.id } }) } : null;
    case 'open_list':
      return current.lists.has(op.target.id) ? { navigate: () => router.navigate({
        pathname: '/inbox', params: { scope: op.target.id, at: String(Date.now()) },
      }) } : null;
    case 'hide_tab':
    case 'show_tab':
    case 'reorder_tabs': {
      const before = getTabBarConfig();
      if (op.kind === 'reorder_tabs' ? op.previous.join() !== before.order.join()
        : before.hidden.includes(op.tab) === (op.kind === 'hide_tab')) return null;
      const next = op.kind === 'reorder_tabs' ? { order: op.order, hidden: op.order.filter(tab => before.hidden.includes(tab)) }
        : setTabHidden(before, op.tab, op.kind === 'hide_tab');
      setTabBarConfig(next);
      return { undo: () => {
        if (JSON.stringify(getTabBarConfig()) !== JSON.stringify(next)) return false;
        setTabBarConfig(before);
      } };
    }
    case 'start_run_focus':
    case 'advance_run_focus':
    case 'stop_run_focus':
      return current.run.execute(op.kind, op.key) ? { timer: true } : null;
    case 'start_focus':
      if (isRoutineRunActive() || habitModalOpen() || focus.running || focus.onBreak || (op.target && !(op.target.kind === 'task'
        ? current.tasks : current.habits).has(op.target.id))) return null;
      // The task's own 뽀모도로 changed after the card was shown.
      if (op.target && planChanged(op, taskPomos.get()[op.target.id])) return null;
      return focus.start({ mode: op.mode, minutes: op.minutes, target: op.target }) ? { timer: true } : null;
    case 'pause_focus':
    case 'resume_focus':
    case 'finish_focus':
      if (focus.running?.id !== op.session || focus.onBreak) return null;
      if (op.kind === 'finish_focus') focus.stop('completed', { skipRest: true });
      else if (focus.isPaused === (op.kind === 'resume_focus')) focus.togglePause();
      else return null;
      return { timer: true };
    case 'delete_diary':
      if (getDiaryMap()[op.entry.date] !== op.entry) return null;
      removeDiaryEntry(op.entry.date);
      return { undo: () => restoreDeletedDiary(op.entry) };
    case 'delete_insight':
    case 'update_insight': {
      if (!insights.get().includes(op.entry)) return null;
      const edited = op.kind === 'update_insight' ? patchInsight(op.entry, op.patch) : null;
      // Done only once it is on the disk. When that fails this rejects, and the proposal stays.
      return insights.commit(list => list.flatMap(item => item !== op.entry ? [item] : edited ?? [])).then(() => ({ undo: () => {
        if (!edited) return restoreInsight(op.entry);
        if (!insights.get().includes(edited)) return false;
        insights.set(list => list.map(item => item === edited ? op.entry : item));
      } }));
    }
    case 'add_mistake':
    case 'update_mistake':
    case 'delete_mistake': {
      const before = getMistakeStore();
      if (op.kind === 'add_mistake') createMistake(op.date, op.text);
      else {
        if (!before.entries.includes(op.entry)) return null;
        if (op.kind === 'delete_mistake') removeMistake(op.entry.id);
        else {
          if (op.text) editMistake(op.entry.id, op.text);
          if (op.plan) saveMistakeFixPlan(op.entry.id, op.plan);
          if (op.reviewed !== undefined && op.reviewed !== op.entry.reviewed) toggleMistakeDone(op.entry.id);
        }
      }
      const after = getMistakeStore();
      return after === before ? null : { undo: () => restoreMistakeChange(before, after) };
    }
  }
}
