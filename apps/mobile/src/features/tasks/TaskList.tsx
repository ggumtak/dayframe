import { useTaskKinds } from './useTaskKinds';
import { useLayout } from '@/lib/layoutContext';
import Feather from '@expo/vector-icons/Feather';
import { router } from 'expo-router';
import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, startTransition } from 'react';
import { Pressable, StyleSheet, Text, TextInput, type TextInputInstance, type TextStyle, View, type ViewInstance } from 'react-native';
import Animated, { FadeIn, FadeOut, LayoutAnimationConfig, LinearTransition } from 'react-native-reanimated';

import { CheckMark } from '@/components/Checkbox';
import { SortableList } from '@/components/SortableList';
import { SubtaskCheck } from '@/components/SubtaskCheck';
import { TaskRow } from '@/components/TaskRow';
import { useRowBackground } from '@/components/ui';
import { useRevealInput } from '@/components/useRevealInput';
import { nextPosition, useProjects, useSubtaskProgress, useTagNames, useTaskIndex } from '@/data/tasks';
import { AiBreakdownSheet } from '@/features/ai';
import { copyTasksToClipboard } from '@/features/clipboard/itemClipboard';
import { useQuickAdd } from '@/features/quick-add/QuickAdd';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useLogicalTodayKey } from '@/lib/clock';
import { haptic } from '@/lib/haptics';
import type { Task } from '@/lib/shared';
import type { SubtaskProgress } from '@/lib/smart';
import { radius, space, type, useMotion, useTheme } from '@/theme';

import { useDailyFocus } from './mitStore';
import { ScheduleSheet } from './ScheduleSheet';
import { SubtaskMenu } from './SubtaskMenu';
import { TaskElapsedContext, TaskWaitContext } from './taskLinks';
import { TaskMenu } from './TaskMenu';
import { positionsFor } from './taskOrdering';
import { ROWS_FIRST } from './useRowTurns';
import { useTaskFlow } from './useTaskFlow';
import { TaskSelectionContext } from './useTaskSelection';

const ROW_LAYOUT = LinearTransition.duration(180);
const ROW_ENTERING = FadeIn.duration(160);
const ROW_EXITING = FadeOut.duration(140);
const keyOfTask = (task: Task) => task.id;

export { positionsFor };

// Persist expanded subtask parent IDs across view switches (e.g. Today 목록 ↔ 타임라인).
let expandedSnapshot = new Set<string>();
const expandedListeners = new Set<() => void>();

function toggleExpandedParent(id: string) {
  const next = new Set(expandedSnapshot);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  expandedSnapshot = next;
  expandedListeners.forEach((listener) => listener());
}

function subscribeExpanded(listener: () => void) {
  expandedListeners.add(listener);
  return () => { expandedListeners.delete(listener); };
}

const getExpandedSnapshot = () => expandedSnapshot;

/** Everything the rows of a task list share: lookups, row callbacks and the inline-subtask state. */
export interface TaskListModel {
  children: Map<string, Task[]>;
  completedChildren: Map<string, Task[]>;
  progress: Map<string, SubtaskProgress>;
  projectNames: Map<string, string>;
  expanded: Set<string>;
  isMit?: (taskId: string) => boolean;
  isEvening?: (taskId: string) => boolean;
  open: (task: Task) => void;
  toggleSubtasks: (task: Task) => void;
  addSubtask: (task: Task) => void;
  createSubtask?: (parent: Task, title: string, siblings: Task[]) => void;
  complete: (task: Task) => void;
  postpone?: (task: Task) => void;
  remove: (task: Task) => void;
  reopen: (task: Task) => void;
  reorder: (vars: { id: string; position: number }[]) => void;
  setScheduling: (task: Task | null) => void;
  setMenu: (task: Task | null) => void;
}

/** Which task the date sheet or the menu (TaskMenu, or SubtaskMenu for a subtask) is open for. */
export interface TaskListSheetState {
  scheduling: Task | null;
  menu: Task | null;
  setScheduling: (task: Task | null) => void;
  setMenu: (task: Task | null) => void;
  reschedule: ReturnType<typeof useTaskFlow>['reschedule'];
}

export function useTaskListModel() {
  const flow = useTaskFlow();
  const quickAdd = useQuickAdd();
  const prefs = usePersonalPrefs();
  const logicalDate = useLogicalTodayKey(prefs.dayStartHour);
  const dailyFocus = useDailyFocus(logicalDate);
  const index = useTaskIndex();
  const { children } = index;
  const { completedChildren, progress } = useSubtaskProgress();
  const { data: projects } = useProjects();
  const [scheduling, setScheduling] = useState<Task | null>(null);
  const [menu, setMenu] = useState<Task | null>(null);
  const expanded = useSyncExternalStore(subscribeExpanded, getExpandedSnapshot, getExpandedSnapshot);
  const projectNames = useMemo(() => new Map((projects ?? []).map((project) => [project.id, project.name])), [projects]);
  const open = useCallback((task: Task) => router.push({ pathname: '/task/[id]', params: { id: task.id } }), []);
  const toggleSubtasks = useCallback((task: Task) => {
    toggleExpandedParent(task.id);
  }, []);
  const addSubtask = useCallback((task: Task) => {
    quickAdd.open({ parentTaskId: task.id });
  }, [quickAdd]);
  const { create, complete, postpone, remove, reopen, reorder, reschedule } = flow;
  const createSubtask = useCallback((parent: Task, title: string, siblings: Task[]) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    create({
      input: {
        title: trimmed,
        parent_task_id: parent.id,
        timezone: parent.timezone,
        position: nextPosition(siblings),
      },
    });
  }, [create]);
  const { isMit, isEvening } = dailyFocus;
  const model = useMemo<TaskListModel>(() => ({
    children, completedChildren, progress, projectNames, expanded, isMit, isEvening,
    open, toggleSubtasks, addSubtask, createSubtask, complete, postpone, remove, reopen, reorder, setScheduling, setMenu,
  }), [
    children, completedChildren, progress, projectNames, expanded, isMit, isEvening,
    open, toggleSubtasks, addSubtask, createSubtask, complete, postpone, remove, reopen, reorder,
  ]);
  const sheets = useMemo<TaskListSheetState>(
    () => ({ scheduling, menu, setScheduling, setMenu, reschedule }),
    [scheduling, menu, reschedule],
  );
  return { model, sheets, flow, index, dailyFocus };
}

/**
 * The date sheet, the task menu and AI로 쪼개기 for lists driven by `useTaskListModel`; renders nothing while all are
 * closed. A subtask's menu is always `SubtaskMenu` (UX law 3), whoever asked for it (a row, the keyboard).
 */
export function TaskListSheets({ sheets, onStartSelect }: { sheets: TaskListSheetState; onStartSelect?: (task: Task) => void }) {
  const { scheduling, menu, setScheduling, setMenu, reschedule } = sheets;
  const { sheetDuration } = useMotion();
  const { children } = useTaskIndex();
  const tagNames = useTagNames();
  const [breakdown, setBreakdown] = useState<Task | null>(null);
  const deferTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selection = useContext(TaskSelectionContext);
  const startSelect = onStartSelect ?? selection?.start;
  const subtaskMenu = menu?.parent_task_id ? menu : null;
  const taskMenu = menu && !menu.parent_task_id ? menu : null;

  useEffect(() => () => {
    if (deferTimer.current) {
      clearTimeout(deferTimer.current);
      deferTimer.current = null;
    }
  }, []);

  // Wait for TaskMenu's Modal to unmount before opening another Modal so Android never drops or freezes stacked Modals.
  const deferFromMenu = useCallback((openNext: () => void) => {
    if (deferTimer.current) {
      clearTimeout(deferTimer.current);
      deferTimer.current = null;
    }
    if (sheetDuration > 0) {
      deferTimer.current = setTimeout(() => {
        deferTimer.current = null;
        openNext();
      }, sheetDuration + 20);
    } else {
      requestAnimationFrame(openNext);
    }
  }, [sheetDuration]);

  const handleScheduleFromMenu = useCallback((task: Task) => {
    deferFromMenu(() => setScheduling(task));
  }, [deferFromMenu, setScheduling]);

  const handleBreakdownFromMenu = useCallback((task: Task) => {
    deferFromMenu(() => setBreakdown(task));
  }, [deferFromMenu]);

  const handleCopyFromMenu = useCallback((task: Task) => {
    copyTasksToClipboard([task], {
      tagsOf: (id) => tagNames.get(id) ?? [],
      childrenOf: (id) => children.get(id) ?? [],
    });
  }, [tagNames, children]);

  return (
    <>
      <ScheduleSheet task={scheduling} onClose={() => setScheduling(null)} onPick={reschedule} />
      <TaskMenu
        task={taskMenu} onClose={() => setMenu(null)} onSchedule={handleScheduleFromMenu}
        onStartSelect={startSelect} onBreakdown={handleBreakdownFromMenu} onCopy={handleCopyFromMenu} />
      <SubtaskMenu task={subtaskMenu} onClose={() => setMenu(null)} />
      {breakdown ? <AiBreakdownSheet task={breakdown} visible onClose={() => setBreakdown(null)} /> : null}
    </>
  );
}

const InlineSubtaskAdd = memo(function InlineSubtaskAdd({
  parentTask, openSubtasks, onSubmit, onFallbackModal, isLast,
}: {
  parentTask: Task;
  openSubtasks: Task[];
  onSubmit?: (parent: Task, title: string, siblings: Task[]) => void;
  onFallbackModal: (parent: Task) => void;
  isLast?: boolean;
}) {
  const { colors } = useTheme();
  const [draft, setDraft] = useState('');
  const inputRef = useRef<TextInputInstance>(null);
  const rowRef = useRef<ViewInstance>(null);
  // Each added subtask moves the field one row down.
  const { onFocus, onBlur } = useRevealInput(inputRef, rowRef, openSubtasks.length);

  const commit = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    haptic.tap();
    if (onSubmit) {
      onSubmit(parentTask, trimmed, openSubtasks);
    } else {
      onFallbackModal(parentTask);
    }
    setDraft('');
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  return (
    <View
      ref={rowRef}
      style={[
        styles.addSubRow,
        {
          borderBottomColor: colors.border,
          borderBottomWidth: isLast ? 0 : StyleSheet.hairlineWidth,
        },
      ]}>
      <Feather name="plus" size={14} color={colors.textFaint} />
      <TextInput
        ref={inputRef}
        onFocus={onFocus} onBlur={onBlur}
        value={draft}
        onChangeText={setDraft}
        placeholder="하위 작업 바로 추가..."
        placeholderTextColor={colors.textFaint}
        accessibilityLabel={parentTask.title + '에 하위 작업 추가'}
        returnKeyType="done"
        submitBehavior="submit"
        onSubmitEditing={commit}
        maxLength={300}
        style={[type.small as TextStyle, styles.addSubInput, { color: colors.text }]} />
      {draft.trim().length > 0 ? (
        <Pressable
          accessibilityRole="button" accessibilityLabel="하위 작업 저장" hitSlop={8} onPress={commit}
          style={({ pressed }) => [styles.addSubSubmit, { backgroundColor: colors.surfaceMuted, opacity: pressed ? 0.6 : 1 }]}>
          <Feather name="corner-down-left" size={13} color={colors.accentText} />
        </Pressable>
      ) : null}
    </View>
  );
});

export interface TaskRowsProps {
  model: TaskListModel;
  tasks: Task[];
  /** Multi-day calendars replace many whole sections at once. Keep row gestures, skip per-row layout work. */
  staticLayout?: boolean;
  /** Rows further down a screen of several lists, still waiting for their turn; see `useRowTurns`. */
  later?: boolean;
  hideStart?: boolean;
  hideDate?: boolean;
  /** Leaves the project name off each row, for lists already grouped by project. */
  hideProject?: boolean;
  /** Long-press rows to drag them into a new order (for lists sorted by position). */
  sortable?: boolean;
  onOrderChange?: (tasks: Task[]) => void;
  /**
   * Multi-select. Left out, the rows use the screen's `TaskSelectionContext` (if any). `onStartSelect` is the long
   * press (or a hold released in place on a sortable list): selection mode with that task selected.
   */
  selectedIds?: Set<string> | null;
  onToggleSelect?: (task: Task) => void;
  onStartSelect?: (task: Task) => void;
  /** Rows sit on a card (`colors.surface`) rather than on the page background. */
  onSurface?: boolean;
  /** Task currently highlighted by keyboard navigation. */
  focusedTaskId?: string | null;
  /** `today`: the quiet 오늘 row (title + time); see `TaskRow`. */
  variant?: 'default' | 'today' | 'matrix';
  /** 오늘's 지금 task: its row carries the `지금` badge, and the word 시작 unless it is being worked on. */
  badge?: (import('@/features/tasks/todayList').TodayBadge & { working?: boolean }) | null;
}

type TaskRowRendererProps = Pick<TaskRowsProps,
  'model' | 'hideStart' | 'hideDate' | 'hideProject' | 'selectedIds' | 'onToggleSelect' | 'onStartSelect' | 'onSurface' | 'focusedTaskId'
  | 'variant' | 'badge'> & {
  /** The rows sit in a `SortableList`, which turns a hold into its `onHold` (so the rows leave out their long press). */
  inSortable: boolean;
};

/**
 * How a task list draws a task row and its inline subtasks, shared by `TaskRows` and 오늘's mixed list (TodayList), so a
 * task row behaves the same wherever it is: tap, swipe, hold, subtasks.
 */
export function useTaskRowRenderers({
  model, hideStart, hideDate, hideProject, selectedIds: selectedProp, onToggleSelect: toggleProp, onStartSelect: startProp,
  onSurface, focusedTaskId, variant, badge, inSortable,
}: TaskRowRendererProps) {
  const { colors, taskTitleFace } = useTheme();
  const { widthClass } = useLayout();
  const { focusable } = useTaskKinds();
  const today = variant === 'today';
  const phoneToday = today && widthClass === 'compact';
  const selection = useContext(TaskSelectionContext);
  // Read the maps once per list so an updated chain or clock only invalidates the affected rows.
  const elapsed = useContext(TaskElapsedContext);
  const waitLabels = useContext(TaskWaitContext);
  const selectedIds = selectedProp !== undefined ? selectedProp : selection?.selectedIds ?? null;
  const onToggleSelect = toggleProp ?? selection?.toggle;
  const onStartSelect = startProp ?? selection?.start;
  const {
    children, completedChildren, progress, projectNames, expanded, isMit, isEvening,
    open, toggleSubtasks, addSubtask, createSubtask, complete, postpone, remove, reopen, setScheduling, setMenu,
  } = model;
  const [expandedDone, setExpandedDone] = useState<Set<string>>(() => new Set());
  const selecting = selectedIds !== null && selectedIds !== undefined;

  const toggleDoneSubtasks = useCallback((parentId: string) => {
    haptic.tap();
    setExpandedDone((current) => {
      const next = new Set(current);
      if (next.has(parentId)) next.delete(parentId);
      else next.add(parentId);
      return next;
    });
  }, []);

  // A long press: a subtask gets its own menu (never the parent's, never a delete); a task enters selection. Without a
  // selection on this screen the task menu is the fallback.
  const hold = useCallback((task: Task) => {
    if (task.parent_task_id || !onStartSelect) setMenu(task);
    else onStartSelect(task);
  }, [onStartSelect, setMenu]);

  const isExpandedRow = (task: Task) => {
    const hasAnySubtasks = (children.get(task.id)?.length ?? 0) + (completedChildren.get(task.id)?.length ?? 0) > 0;
    return !selecting && expanded.has(task.id) && hasAnySubtasks;
  };

  /** The row itself; in a sortable list this is the part a long press picks up. */
  const renderRow = (task: Task, isLastRow: boolean, nested = false) => {
    const doneSubtasks = completedChildren.get(task.id) ?? [];
    const hasAnySubtasks = (children.get(task.id)?.length ?? 0) + doneSubtasks.length > 0;
    const isExpanded = !nested && isExpandedRow(task);
    const projectId = hideProject ? null : task.project_id;
    return (
      <TaskRow
        task={task} hideStart={hideStart || !focusable.has(task.id)} elapsed={elapsed.has(task.id)} waitLabel={waitLabels.get(task.id)} hideDate={hideDate} isLast={isLastRow && !isExpanded}
        isMit={!nested && isMit ? isMit(task.id) : false}
        isEvening={!nested && isEvening ? isEvening(task.id) : false}
        badge={!nested && badge?.id === task.id ? badge.label : undefined}
        namedStart={!nested && badge?.id === task.id && !badge.working}
        projectName={projectId ? projectNames.get(projectId) : undefined}
        subtaskProgress={progress.get(task.id)}
        subtasksExpanded={isExpanded} onToggleSubtasks={!nested && !selecting && hasAnySubtasks ? toggleSubtasks : undefined}
        selectable={selecting && !nested} selected={selecting ? selectedIds.has(task.id) : false}
        onToggleSelect={onToggleSelect}
        onPress={open} onComplete={complete} onSchedule={setScheduling} onPostpone={postpone} onDelete={remove}
        onLongPress={inSortable && !nested ? undefined : hold}
        isSubtask={nested || !!task.parent_task_id} inlineSubtask={nested}
        swipeEnabled={!selecting && variant !== 'matrix'} onSurface={onSurface} focused={focusedTaskId === task.id} variant={variant} />
    );
  };

  /** A row's inline subtasks (when expanded): dragged with the row, but outside its long-press detector. */
  const renderSubtasks = (task: Task, isLastRow: boolean) => {
    if (!isExpandedRow(task)) return null;
    const openSubtasks = children.get(task.id) ?? [];
    const doneSubtasks = completedChildren.get(task.id) ?? [];
    const collapseDone = doneSubtasks.length > 2 && !expandedDone.has(task.id);
    return (
      <View style={{ marginLeft: phoneToday ? 24 : 28, borderLeftWidth: 1.5, borderLeftColor: colors.border }}>
        {openSubtasks.map((child) => (
          <View key={child.id}>{renderRow(child, false, true)}</View>
        ))}
        {collapseDone ? (
          <Pressable
            accessibilityRole="button" accessibilityLabel={`완료한 하위 작업 ${doneSubtasks.length}개 보기`}
            onPress={() => toggleDoneSubtasks(task.id)}
            style={({ pressed }) => [styles.doneToggleRow, { borderBottomColor: colors.border, opacity: pressed ? 0.6 : 1 }]}>
            <Feather name="chevron-down" size={14} color={colors.textFaint} />
            <Text style={[type.metaStrong as TextStyle, today && (type.smallStrong as TextStyle), { color: colors.textMuted }]}>완료 {doneSubtasks.length}개 보기</Text>
          </Pressable>
        ) : (
          <>
            {doneSubtasks.map((child) => (
              <SubtaskCheck
                key={child.id} checked label={child.title + ' 완료 해제'}
                onToggle={() => reopen(child)} onMenu={() => setMenu(child)}
                style={({ pressed }) => [styles.doneSubRow, { borderBottomColor: colors.border, opacity: pressed ? 0.6 : 1 }]}>
                <CheckMark checked done size={18} priority={child.priority} />
                <Text numberOfLines={1} style={[type.taskTitle as TextStyle, taskTitleFace, { color: colors.textFaint, textDecorationLine: 'line-through', flex: 1 }]}>
                  {child.title}
                </Text>
              </SubtaskCheck>
            ))}
            {doneSubtasks.length > 2 ? (
              <Pressable
                accessibilityRole="button" accessibilityLabel="완료한 하위 작업 접기"
                onPress={() => toggleDoneSubtasks(task.id)}
                style={({ pressed }) => [styles.doneToggleRow, { borderBottomColor: colors.border, opacity: pressed ? 0.6 : 1 }]}>
                <Feather name="chevron-up" size={14} color={colors.textFaint} />
                <Text style={[type.metaStrong as TextStyle, today && (type.smallStrong as TextStyle), { color: colors.textMuted }]}>완료 {doneSubtasks.length}개 접기</Text>
              </Pressable>
            ) : null}
          </>
        )}
        <InlineSubtaskAdd
          parentTask={task}
          openSubtasks={openSubtasks}
          onSubmit={createSubtask}
          onFallbackModal={addSubtask}
          isLast={isLastRow} />
      </View>
    );
  };

  return { renderRow, renderSubtasks, hold, selecting };
}

/** Rows a list mounts before 더 보기: hundreds at once stall the screen. Drag lists place every row, so they show all. */
export const ROWS_SHOWN = 50;

/** The rows of a task list without its sheets; see `useTaskListModel`. */
export const TaskRows = memo(function TaskRows({
  model, tasks, hideStart, hideDate, hideProject, sortable, onOrderChange, selectedIds, onToggleSelect, onStartSelect, onSurface,
  focusedTaskId, variant, badge, staticLayout, later,
}: TaskRowsProps) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const selection = useContext(TaskSelectionContext);
  const selecting = (selectedIds !== undefined ? selectedIds : selection?.selectedIds ?? null) !== null;
  const allowSort = (!!sortable || !!onOrderChange) && tasks.length > 1 && !selecting;
  const { renderRow, renderSubtasks, hold } = useTaskRowRenderers({
    model, hideStart, hideDate, hideProject, selectedIds, onToggleSelect, onStartSelect, onSurface, focusedTaskId, variant, badge,
    inSortable: allowSort,
  });
  const restingBackground = useRowBackground();
  const rowBackground = onSurface ? colors.surface : restingBackground;
  const { reorder } = model;
  const [limit, setLimit] = useState(ROWS_SHOWN);
  // A long list draws a screenful at once when it opens and the others right after, so a tab never waits for all.
  // 0: the first rows, or none while it is `later`. 1: all of them, put there without an animation. 2: as usual.
  const [stage, setStage] = useState(() => (later || tasks.length > ROWS_FIRST ? 0 : 2));
  useEffect(() => {
    if (stage < 2 && !later) startTransition(() => setStage(stage + 1));
  }, [stage, later]);
  const first = later ? 0 : ROWS_FIRST;
  const opening = stage === 0 && !selecting && !focusedTaskId && tasks.length > first;
  // Selecting shows every row (전체 선택 must never act on hidden ones), and the keyboard cursor pulls its row in.
  const cursorAt = focusedTaskId && tasks.length > limit ? tasks.findIndex((task) => task.id === focusedTaskId) : -1;
  const shown = opening ? tasks.slice(0, first)
    : selecting || tasks.length <= limit ? tasks : tasks.slice(0, Math.max(limit, cursorAt + 1));
  const more = !opening && tasks.length > shown.length ? (
    <Pressable
      accessibilityRole="button" onPress={() => setLimit(shown.length + ROWS_SHOWN)}
      style={({ pressed }) => [styles.more, { opacity: pressed ? 0.6 : 1 }]}>
      <Text style={[(variant === 'today' ? type.smallStrong : type.metaStrong) as TextStyle, { color: colors.accentText }]}>더 보기</Text>
    </Pressable>
  ) : null;

  const renderTask = (task: Task, isLastRow: boolean) => (
    <View key={task.id}>
      {renderRow(task, isLastRow)}
      {renderSubtasks(task, isLastRow)}
    </View>
  );

  if (allowSort) {
    return (
      <SortableList
        items={opening ? shown : tasks} keyOf={keyOfTask} enabled={!opening}
        renderItem={(task, index) => renderRow(task, index === tasks.length - 1)}
        renderDetail={(task, index) => renderSubtasks(task, index === tasks.length - 1)}
        onReorder={onOrderChange ?? ((ordered, moved) => reorder(positionsFor(ordered, moved)))} onHold={hold} />
    );
  }
  if (staticLayout) {
    return (
      <View style={{ backgroundColor: rowBackground }}>
        {shown.map((task, index) => renderTask(task, index === shown.length - 1))}
        {more}
      </View>
    );
  }
  return (
    <LayoutAnimationConfig skipEntering skipExiting>
      <View>
        {shown.map((task, index) => (
          <Animated.View
            key={task.id}
            layout={reduced ? undefined : ROW_LAYOUT}
            entering={reduced || stage < 2 ? undefined : ROW_ENTERING}
            exiting={reduced ? undefined : ROW_EXITING}
            style={{ backgroundColor: rowBackground }}>
            {renderTask(task, index === shown.length - 1)}
          </Animated.View>
        ))}
        {more}
      </View>
    </LayoutAnimationConfig>
  );
});

/**
 * Task rows with their gestures wired up: tap to open, swipe to complete (left to right) or reveal buttons (right to
 * left), long press for multi-select (a subtask: its menu), long press and move to reorder where sortable.
 */
export const TaskList = memo(function TaskList({
  tasks, hideStart, hideDate, hideProject, sortable, selectedIds, onToggleSelect, onStartSelect, focusedTaskId,
}: {
  tasks: Task[];
  hideStart?: boolean;
  hideDate?: boolean;
  hideProject?: boolean;
  sortable?: boolean;
  selectedIds?: Set<string> | null;
  onToggleSelect?: (task: Task) => void;
  onStartSelect?: (task: Task) => void;
  focusedTaskId?: string | null;
}) {
  const { model, sheets } = useTaskListModel();
  return (
    <View>
      <TaskRows
        model={model} tasks={tasks} hideStart={hideStart} hideDate={hideDate} hideProject={hideProject} sortable={sortable}
        selectedIds={selectedIds} onToggleSelect={onToggleSelect} onStartSelect={onStartSelect} focusedTaskId={focusedTaskId} />
      <TaskListSheets sheets={sheets} onStartSelect={onStartSelect} />
    </View>
  );
});

const styles = StyleSheet.create({
  doneSubRow: {
    flexDirection: 'row', alignItems: 'center', gap: space.md, paddingLeft: space.lg, paddingRight: space.lg,
    paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth,
  },
  doneToggleRow: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: space.lg, paddingRight: space.lg,
    paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth,
  },
  more: { padding: space.lg, alignItems: 'center' },
  addSubRow: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: space.lg, paddingRight: space.lg,
    minHeight: 38, paddingVertical: 5, borderBottomWidth: StyleSheet.hairlineWidth,
  },
  addSubInput: { flex: 1, paddingVertical: 4, textAlignVertical: 'center' },
  addSubSubmit: {
    width: 28, height: 28, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center',
  },
});
