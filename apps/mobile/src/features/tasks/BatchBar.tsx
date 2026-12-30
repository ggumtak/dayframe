import { copyTaskApps } from '@/features/appLink/taskApps';
import { isHiddenTag } from '@/features/tasks/taskKind';
import { kindCopy } from '@/features/tasks/taskKindCopy';
import { copySources, kindReader, useTaskKinds } from '@/features/tasks/useTaskKinds';
import * as Clipboard from 'expo-clipboard';
import { router, useSegments } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, type ScrollViewInstance, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MonthCalendar } from '@/components/MonthCalendar';
import { Button, Chip, Divider, Icon, IconButton, type IconName, Row, Segmented, Sheet, Txt } from '@/components/ui';
import { afterWrite } from '@/data/afterWrite';
import { claimedAccountId, queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import {
  hideTasks, nextPosition, openFamily, unhideTasks, useProjectActions, useProjects, useSectionActions, useSections,
  useCompletedTasks, useSubtaskProgress, useTagActions, useTagNames, useTags, useTaskActions, useTaskIndex, useTaskTags,
} from '@/data/tasks';
import { withDescendants, withOpenDescendants } from '@/data/taskTree';
import { copyTasksToClipboard } from '@/features/clipboard/itemClipboard';
import { orderProjects } from '@/features/drawer/model';
import { useStartTaskFocus } from '@/features/focus/runtime';
import { KEY_PRIORITY, matchesCombo, useKeyHandler } from '@/features/keyboard';
import { useQuickAdd } from '@/features/quick-add/QuickAdd';
import { setTaskReminder, useReminderOverrides } from '@/features/reminders/overrides';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { showCopied } from '@/lib/copiedToast';
import {
  describeRecurrence, deviceTimeZone, dueBucket, dueDate, dueMinutes, formatDurationMinutes, formatTime, instantFor,
  logicalToday, type PlainDate, sameInstant,
} from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { josa, withJosa } from '@/lib/josa';
import type { Priority, RecurrenceMode, Task, TaskPatch } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { elevation, fontFamily, radius, space, type, useMotion, useTheme } from '@/theme';

import {
  batchGroupTargets, batchTagCoverage, formatTasksAsChecklist, groupedChildInput, sharedDestination,
  sharedParentDefaults, shiftedPlusOneDay,
} from './batchGroup';
import { batchSkip, patchCachedOccurrenceAt } from './batchSkip';
import { changesAny, deletePlan, type FieldSnapshot, resolveSelected, snapshotFields } from './batchUndo';
import { completionPlan } from '../../../../../packages/shared/completionPlan';
import { listColor } from './listColors';
import { MAX_MIT_COUNT } from './mit';
import { useDailyFocus } from './mitStore';
import { deferDelete } from './pendingDeletes';
import { priorityLabel } from './priority';
import { PriorityPicker } from './PriorityPicker';
import { useProjectMetaMap } from './projectMeta';
import { RepeatPicker, repeatPatch } from './RepeatSheet';
import { QuickDays, ScheduleSheet } from './ScheduleSheet';
import { promotedSubtaskInput, rootSiblingsIn } from './subtaskPromotion';
import type { TaskLink } from './taskChain';
import { taskLinks } from './taskLinks';
import { setBatchBarHeight } from './batchBarSpace';
import { PageHead, Tile, Tiles } from './Tiles';
import { type TaskMoreKey, useTaskMoreActions } from './useTaskMoreActions';
import { restoredSchedule, seriesPatches } from './scheduleUndo';
import { schedulePatch, useTaskFlow } from './useTaskFlow';
import type { TaskSelection } from './useTaskSelection';

type SheetKind = null | 'schedule' | 'duration' | 'priority' | 'move' | 'more' | 'group' | 'tags' | 'repeat';
/** 더 보기 opens on `main`; the others are one step in, on the same sheet. */
type MorePage = 'main' | 'copy' | 'fields';
type GroupTab = 'parent' | 'list' | 'section';
type BatchTimeChoice = 'keep' | 'all_day' | number;

const batchDurationChoices: { minutes: number | null; label: string }[] = [
  { minutes: 15, label: '15분' },
  { minutes: 30, label: '30분' },
  { minutes: 45, label: '45분' },
  { minutes: 60, label: '1시간' },
  { minutes: 120, label: '2시간' },
  { minutes: null, label: '지우기' },
];

const batchTimeChoices: BatchTimeChoice[] = ['keep', 'all_day', 9 * 60, 14 * 60, 19 * 60];

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function BatchButton({ icon, label, accessibilityLabel, color, disabled, onPress }: {
  icon: IconName; label: string; accessibilityLabel?: string; color?: string; disabled?: boolean; onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled: !!disabled }}
      disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.btn, { opacity: disabled ? 0.4 : pressed ? 0.6 : 1 }]}>
      <Icon name={icon} size={20} color={color ?? colors.textMuted} />
      <Txt variant="smallStrong" numberOfLines={1} style={{ color: color ?? colors.text }}>{label}</Txt>
    </Pressable>
  );
}

/** Puts every task in `snapshot` back as it was (the undo of a batch field change). */
function restore(update: (id: string, patch: TaskPatch) => void, snapshot: readonly FieldSnapshot[]) {
  for (const entry of snapshot) update(entry.id, entry.patch);
}

/**
 * The bottom bar of multi-select, the same for one task and for several: 완료 · 일정 · 우선순위 · 옮기기 · 더 보기 · 삭제.
 * Every change has a 1-tap 실행 취소 undo in its toast; delete hides at once and deletes when the toast goes.
 * Above the buttons: ✕ · "N개 선택됨" · 모두 선택/모두 해제.
 */
export function BatchBar({
  selected, totalCount, allSelected, onSelectAll, onCancel, insideTabs,
}: {
  selected: Task[];
  totalCount: number;
  /** Everything in view is selected (defaults to `selected.length === totalCount`). */
  allSelected?: boolean;
  onSelectAll: () => void;
  onCancel: () => void;
  /** True when rendered inside `(tabs)`, where the tab bar already absorbs `insets.bottom`. Auto-detected if omitted. */
  insideTabs?: boolean;
}) {
  const { colors, isDark } = useTheme();
  const { sheetDuration } = useMotion();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const segments = useSegments() as readonly string[];
  const inTabs = insideTabs ?? segments[0] === '(tabs)';
  const { dayStartHour, timeFormat } = usePersonalPrefs();
  const projectMeta = useProjectMetaMap();
  const { setFabHidden } = useQuickAdd();
  const flow = useTaskFlow();
  const actions = useTaskActions();
  const projectActions = useProjectActions();
  const sectionActions = useSectionActions();
  const tagActions = useTagActions();
  const { focusable } = useTaskKinds();
  const startTaskFocus = useStartTaskFocus();
  const { tasks: allOpenTasks, children } = useTaskIndex();
  const { data: completedTasks } = useCompletedTasks();
  const { completedChildren } = useSubtaskProgress();
  const tagNames = useTagNames();
  const reminderOverrides = useReminderOverrides();
  const { data: projects } = useProjects();
  const { data: sections } = useSections();
  const { data: tags } = useTags();
  const { data: taskTags } = useTaskTags();
  const [sheet, setSheet] = useState<SheetKind>(null);
  const [scheduling, setScheduling] = useState<Task | null>(null);
  const [morePage, setMorePage] = useState<MorePage>('main');
  const [batchTime, setBatchTime] = useState<BatchTimeChoice>('keep');
  const [timeOpen, setTimeOpen] = useState(false);
  const scheduleScroll = useRef<ScrollViewInstance>(null);
  const [groupTab, setGroupTab] = useState<GroupTab>('parent');
  const [groupParentTitle, setGroupParentTitle] = useState('');
  const [newListName, setNewListName] = useState('');
  const [newSectionName, setNewSectionName] = useState('');
  const [sectionProjectId, setSectionProjectId] = useState<string | null>(null);
  const [newTag, setNewTag] = useState('');
  const deferTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A new list, section or tag can come back after this bar is gone: the tasks still follow, but the next selection stays.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => () => {
    if (deferTimer.current) {
      clearTimeout(deferTimer.current);
      deferTimer.current = null;
    }
  }, []);

  const deferFromSheet = useCallback((openNext: () => void) => {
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

  const switchSheet = useCallback((next: Exclude<SheetKind, null>) => {
    setSheet(null);
    deferFromSheet(() => setSheet(next));
  }, [deferFromSheet]);

  useEffect(() => {
    setFabHidden(true);
    return () => setFabHidden(false);
  }, [setFabHidden]);

  const count = selected.length;
  const single = count === 1 ? selected[0] : null;
  const everything = allSelected ?? (count > 0 && count === totalCount);
  const movable = useMemo(() => selected.filter((task) => !task.parent_task_id), [selected]);
  const selectedIds = useMemo(() => selected.map((task) => task.id), [selected]);
  const orderedProjects = useMemo(() => orderProjects(projects ?? [], projectMeta), [projects, projectMeta]);
  const projectNameById = useMemo(
    () => new Map((projects ?? []).map((project) => [project.id, project.name])),
    [projects],
  );
  const now = logicalToday(deviceTimeZone(), dayStartHour);
  const dailyFocus = useDailyFocus(now.toString());
  const tomorrow = now.add({ days: 1 });
  const weekend = now.add({ days: (6 - now.dayOfWeek + 7) % 7 || 7 });
  const monday = now.add({ days: 8 - now.dayOfWeek });
  /** "할 일 3개" or, for one task, its quoted title. */
  const subject = single ? `‘${single.title}’` : `할 일 ${count}개`;

  const groupTargets = useMemo(
    () => batchGroupTargets(selected, allOpenTasks, completedTasks),
    [selected, allOpenTasks, completedTasks],
  );
  const parentDefaults = useMemo(
    () => sharedParentDefaults(groupTargets.roots),
    [groupTargets.roots],
  );
  const currentDest = useMemo(() => sharedDestination(movable), [movable]);

  const eligibleDailyRoots = useMemo(
    () => movable.filter((task) => {
      const bucket = dueBucket(task, dayStartHour);
      return dailyFocus.isMit(task.id) || dailyFocus.isEvening(task.id) || bucket === 'today' || bucket === 'overdue';
    }),
    [movable, dayStartHour, dailyFocus],
  );
  const allEligibleMit = eligibleDailyRoots.length > 0 && eligibleDailyRoots.every((task) => dailyFocus.isMit(task.id));
  const allEligibleEvening = eligibleDailyRoots.length > 0 && eligibleDailyRoots.every((task) => dailyFocus.isEvening(task.id));
  const recurringSelected = useMemo(
    () => selected.filter((task) => !!task.recurrence_rule && !!task.due_at),
    [selected],
  );
  const selectedSubtasks = useMemo(
    () => selected.filter((task) => !!task.parent_task_id),
    [selected],
  );

  // Shared current duration / recurrence / tag count summaries for sheet headers and details.
  const sharedDuration = useMemo(() => {
    if (!count) return undefined;
    const first = selected[0].duration_minutes;
    return selected.every((task) => task.duration_minutes === first) ? first : undefined;
  }, [count, selected]);
  const sharedRepeat = useMemo<{ rule: string | null; mode: RecurrenceMode }>(() => {
    if (!count) return { rule: null, mode: 'schedule' };
    const firstRule = selected[0].recurrence_rule;
    const firstMode = selected[0].recurrence_mode ?? 'schedule';
    const same = selected.every((task) => task.recurrence_rule === firstRule && (task.recurrence_mode ?? 'schedule') === firstMode);
    return same ? { rule: firstRule, mode: firstMode } : { rule: null, mode: 'schedule' };
  }, [count, selected]);
  const singleTagSummary = useMemo(() => {
    if (!single) return undefined;
    const list = tagNames.get(single.id) ?? [];
    if (!list.length) return '없음';
    return list.length === 1 ? `@${list[0]}` : `@${list[0]} 외 ${list.length - 1}`;
  }, [single, tagNames]);
  const groupTabs = useMemo<{ value: GroupTab; label: string; icon: IconName }[]>(() => {
    const list: { value: GroupTab; label: string; icon: IconName }[] = [
      { value: 'parent', label: '상위 할 일', icon: 'layers' },
    ];
    if (movable.length > 0) {
      list.push({ value: 'list', label: '새 목록', icon: 'folder-plus' });
      if (orderedProjects.length > 0) {
        list.push({ value: 'section', label: '새 섹션', icon: 'bookmark' });
      }
    }
    return list;
  }, [movable.length, orderedProjects.length]);
  const effectiveGroupTab: GroupTab = groupTabs.some((tab) => tab.value === groupTab) ? groupTab : 'parent';
  const effectiveSectionProjectId = sectionProjectId && orderedProjects.some((p) => p.id === sectionProjectId)
    ? sectionProjectId
    : (currentDest?.projectId ?? orderedProjects[0]?.id ?? null);

  const openScheduleSheet = useCallback(() => {
    setBatchTime('keep');
    setTimeOpen(false);
    setSheet('schedule');
  }, []);

  const openMore = useCallback(() => {
    setMorePage('main');
    setSheet('more');
  }, []);

  const openGroupSheet = useCallback((initialTab: GroupTab = 'parent', fromSheet = false) => {
    setGroupParentTitle('');
    setNewListName('');
    setNewSectionName('');
    setGroupTab(initialTab);
    setSectionProjectId(currentDest?.projectId ?? orderedProjects[0]?.id ?? null);
    if (fromSheet) switchSheet('group');
    else setSheet('group');
  }, [currentDest?.projectId, orderedProjects, switchSheet]);

  const openTagsSheet = useCallback((fromSheet = false) => {
    setNewTag('');
    if (fromSheet) switchSheet('tags');
    else setSheet('tags');
  }, [switchSheet]);

  const openDurationSheet = useCallback((fromSheet = false) => {
    if (fromSheet) switchSheet('duration');
    else setSheet('duration');
  }, [switchSheet]);

  const openRepeatSheet = useCallback((fromSheet = false) => {
    if (fromSheet) switchSheet('repeat');
    else setSheet('repeat');
  }, [switchSheet]);

  const closeSheet = useCallback(() => setSheet(null), []);
  const more = useTaskMoreActions(single, { close: closeSheet });

  const batchComplete = () => {
    if (!count) return;
    haptic.success();
    if (single) {
      // One task: the full completion (its open subtasks too, the next repeat, the toast naming what comes next).
      flow.complete(single);
      onCancel();
      return;
    }
    // As for one task (flow.complete): one-off parents take their open subtasks along, repeating checklists reset theirs,
    // and one 실행 취소 puts every part of it back.
    const plan = completionPlan(
      [...selected], queryClient.getQueryData<Task[]>(keys.tasks) ?? [], queryClient.getQueryData<Task[]>(keys.completedTasks) ?? [],
    );
    for (const task of plan.complete) actions.complete(task);
    for (const child of plan.reopen) actions.reopen(child);
    showToast(plan.carried > 0 ? `할 일 ${count}개를 하위 작업 ${plan.carried}개와 함께 완료했어요.` : `할 일 ${count}개를 완료했어요.`, {
      cheer: true,
      actionLabel: '실행 취소',
      onAction: () => {
        for (const task of plan.complete) flow.uncomplete(task, task.due_at);
        for (const child of plan.reopen) actions.complete(child);
      },
    });
    onCancel();
  };

  const applyBatchSchedule = (
    targetDateForTask: (task: Task) => PlainDate | null,
    timeChoice: BatchTimeChoice,
    toastMessage: (changedCount: number) => string,
  ) => {
    if (!count) return;
    const minutesOverride = timeChoice === 'keep' ? undefined : timeChoice === 'all_day' ? null : timeChoice;
    interface ScheduleEntry {
      id: string;
      previous: {
        due_at: string | null;
        all_day: boolean;
        recurrence_rule: string | null;
        recurrence_mode: RecurrenceMode;
        recurrence_local_time: string | null;
        occurrence_at: string | null;
      };
      patch: TaskPatch;
      usedPreserve: boolean;
      movedDueAt: string | null;
    }

    const entries: ScheduleEntry[] = [];
    for (const task of selected) {
      const targetDate = targetDateForTask(task);
      const previous = {
        due_at: task.due_at,
        all_day: task.all_day,
        recurrence_rule: task.recurrence_rule,
        recurrence_mode: task.recurrence_mode,
        recurrence_local_time: task.recurrence_local_time,
        occurrence_at: task.occurrence_at,
      };

      if (!targetDate) {
        if (!task.due_at && !task.recurrence_rule && !task.all_day) continue;
        entries.push({
          id: task.id,
          previous,
          patch: schedulePatch(task, null),
          usedPreserve: false,
          movedDueAt: null,
        });
        continue;
      }

      if (task.recurrence_rule && task.due_at && minutesOverride === undefined) {
        const currentMinutes = dueMinutes(task);
        const movedDueAt = task.recurrence_local_time
          ? targetDate.toZonedDateTime({ timeZone: task.timezone, plainTime: task.recurrence_local_time }).toInstant().toString()
          : instantFor(targetDate, currentMinutes, task.timezone);
        if (sameInstant(task.due_at, movedDueAt)) continue;
        entries.push({
          id: task.id,
          previous,
          patch: { due_at: movedDueAt, expected_due_at: task.due_at, preserve_recurrence: true },
          usedPreserve: true,
          movedDueAt,
        });
        continue;
      }

      const nextPatch = schedulePatch(task, targetDate, minutesOverride);
      const nextDueAt = 'due_at' in nextPatch ? (nextPatch.due_at ?? null) : null;
      const nextAllDay = 'all_day' in nextPatch ? !!nextPatch.all_day : false;
      const nextLocalTime = 'recurrence_local_time' in nextPatch
        ? (nextPatch.recurrence_local_time ?? null)
        : (task.recurrence_local_time ?? null);
      const unchanged = sameInstant(task.due_at, nextDueAt)
        && task.all_day === nextAllDay
        && (!task.recurrence_rule || (task.recurrence_local_time ?? null) === nextLocalTime);
      if (unchanged) continue;

      entries.push({
        id: task.id,
        previous,
        patch: nextPatch,
        usedPreserve: false,
        movedDueAt: nextDueAt,
      });
    }

    setSheet(null);
    if (!entries.length) {
      onCancel();
      return;
    }

    haptic.success();
    for (const entry of entries) {
      const task = selected.find((item) => item.id === entry.id)!;
      for (const patch of seriesPatches(task, entry.patch)) actions.update(entry.id, patch);
    }
    showToast(toastMessage(entries.length), {
      actionLabel: '실행 취소',
      onAction: () => {
        const cached = queryClient.getQueryData<Task[]>(keys.tasks) ?? [];
        for (const entry of entries) {
          if (entry.usedPreserve && entry.previous.due_at) {
            const current = cached.find((item) => item.id === entry.id);
            actions.update(entry.id, {
              due_at: entry.previous.due_at,
              expected_due_at: current?.due_at ?? entry.movedDueAt ?? entry.previous.due_at,
              preserve_recurrence: true,
            });
            patchCachedOccurrenceAt(entry.id, entry.previous.occurrence_at ?? null, entry.previous.due_at);
          } else {
            for (const patch of restoredSchedule(entry.previous)) actions.update(entry.id, patch);
          }
        }
      },
    });
    onCancel();
  };

  const batchReschedule = (date: PlainDate | null) => {
    applyBatchSchedule(
      () => date,
      date ? batchTime : 'keep',
      (n) => (date ? `할 일 ${n}개의 일정을 바꿨어요.` : `할 일 ${n}개의 날짜를 지웠어요.`),
    );
  };

  const batchPostponeOneDay = () => {
    applyBatchSchedule(
      (task) => shiftedPlusOneDay(task, logicalToday(task.timezone, dayStartHour)),
      batchTime,
      (n) => `할 일 ${n}개를 하루 미뤘어요.`,
    );
  };

  const batchApplyTimeOnly = () => {
    if (batchTime === 'keep') return;
    const chosen = batchTime;
    applyBatchSchedule(
      (task) => dueDate(task) ?? logicalToday(task.timezone, dayStartHour),
      chosen,
      (n) => (chosen === 'all_day' ? `할 일 ${n}개를 종일로 바꿨어요.` : `할 일 ${n}개의 시간을 바꿨어요.`),
    );
  };

  const batchDuration = (minutes: number | null) => {
    if (!count) return;
    const snapshot = snapshotFields(selected, ['duration_minutes']);
    setSheet(null);
    if (changesAny(snapshot, { duration_minutes: minutes })) {
      haptic.tap();
      for (const task of selected) actions.update(task.id, { duration_minutes: minutes });
      const label = minutes ? formatDurationMinutes(minutes) : null;
      showToast(
        label
          ? `${subject}의 소요 시간을 ${label}${josa(label, '으로/로')} 설정했어요.`
          : `${subject}의 소요 시간을 지웠어요.`,
        { actionLabel: '실행 취소', onAction: () => restore(actions.update, snapshot) },
      );
    }
    onCancel();
  };

  const batchRepeat = (rule: string | null, mode: RecurrenceMode) => {
    if (!count) return;
    const entries: {
      id: string;
      patch: TaskPatch;
      previous: {
        due_at: string | null;
        all_day: boolean;
        recurrence_rule: string | null;
        recurrence_mode: RecurrenceMode;
        recurrence_local_time: string | null;
        occurrence_at: string | null;
      };
    }[] = [];

    for (const task of selected) {
      const patch = repeatPatch(task, rule, mode, dayStartHour);
      if (!patch) continue;
      entries.push({
        id: task.id,
        patch,
        previous: {
          due_at: task.due_at,
          all_day: task.all_day,
          recurrence_rule: task.recurrence_rule,
          recurrence_mode: task.recurrence_mode,
          recurrence_local_time: task.recurrence_local_time,
          occurrence_at: task.occurrence_at,
        },
      });
    }

    setSheet(null);
    if (!entries.length) {
      onCancel();
      return;
    }

    haptic.tap();
    for (const entry of entries) actions.update(entry.id, entry.patch);
    const what = single ? subject : `할 일 ${entries.length}개`;
    const desc = describeRecurrence(rule, mode);
    showToast(
      rule
        ? `${what}에 ‘${desc ?? '반복'}’ 반복을 설정했어요.`
        : `${what}의 반복을 해제했어요.`,
      {
        actionLabel: '실행 취소',
        onAction: () => {
          for (const entry of entries) {
            for (const patch of restoredSchedule(entry.previous)) actions.update(entry.id, patch);
          }
        },
      },
    );
    onCancel();
  };

  const batchPriority = (priority: Priority) => {
    if (!count) return;
    haptic.tap();
    const snapshot = snapshotFields(selected, ['priority']);
    setSheet(null);
    if (changesAny(snapshot, { priority })) {
      for (const task of selected) actions.update(task.id, { priority });
      showToast(`${subject}의 우선순위를 ‘${priorityLabel(priority)}’으로 바꿨어요.`, {
        actionLabel: '실행 취소',
        onAction: () => restore(actions.update, snapshot),
      });
    }
    onCancel();
  };

  const batchMove = (projectId: string | null, sectionId: string | null, label: string) => {
    if (!movable.length) return;
    // A subtask stays under its parent (it has no list of its own), so only top-level tasks move.
    const snapshot = snapshotFields(movable, ['project_id', 'section_id']);
    setSheet(null);
    if (changesAny(snapshot, { project_id: projectId, section_id: sectionId })) {
      haptic.success();
      for (const task of movable) actions.update(task.id, { project_id: projectId, section_id: sectionId });
      const what = single ? subject : `할 일 ${movable.length}개`;
      showToast(`${what}${josa(what, '을/를')} ${label}${josa(label, '으로/로')} 옮겼어요.`, {
        actionLabel: '실행 취소',
        onAction: () => restore(actions.update, snapshot),
      });
    }
    onCancel();
  };

  /**
   * Clones `roots` (plus every open descendant, tags, reminder overrides, and taskLinks) under `targetParentId`,
   * hides & defers deletion of originals, and provides 1-tap 실행 취소.
   */
  const adoptIntoParent = (
    kindOf: NonNullable<ReturnType<typeof kindReader>>,
    roots: readonly Task[],
    targetParentId: string,
    startPosition: number,
    createdParentId: string | null,
    baseToastMessage: string,
  ) => {
    const open = copySources() ?? [];
    const completed = queryClient.getQueryData<Task[]>(keys.completedTasks) ?? [];
    const idMap = new Map<string, string>();
    const clonedTopIds: string[] = [];

    const cloneDescendants = (oldParentId: string, newParentId: string, copyOf: string) => {
      const directChildren = open
        .filter((item) => item.parent_task_id === oldParentId)
        .sort((a, b) => a.position - b.position);
      for (const child of directChildren) {
        const clonedChildId = actions.create({
          input: groupedChildInput(child, newParentId, child.position),
          taskKind: kindOf(child.id), tagNames: tagNames.get(child.id), copyOf, notesOf: child.id,
        });
        idMap.set(child.id, clonedChildId);
        cloneDescendants(child.id, clonedChildId, copyOf);
      }
    };

    roots.forEach((root, index) => {
      const clonedId = actions.create({
        input: groupedChildInput(root, targetParentId, startPosition + index * 1024),
        taskKind: kindOf(root.id), tagNames: tagNames.get(root.id), copyOf: root.id, notesOf: root.id,
      });
      clonedTopIds.push(clonedId);
      idMap.set(root.id, clonedId);
      cloneDescendants(root.id, clonedId, root.id);
    });

    copyTaskApps(idMap);
    const copiedReminders: string[] = [];
    for (const [oldId, newId] of idMap.entries()) {
      const ownReminder = reminderOverrides.tasks[oldId];
      if (ownReminder !== undefined) {
        setTaskReminder(newId, ownReminder);
        copiedReminders.push(newId);
      }
    }

    const prevLinksSnapshot = taskLinks.get();
    const migratedIncomingOwners: { ownerId: string; prev: TaskLink }[] = [];
    const migratedOutgoingNewIds: string[] = [];
    taskLinks.set((previous) => {
      let changed = false;
      const next: Record<string, TaskLink> = { ...previous };
      for (const [oldId, newId] of idMap.entries()) {
        const outgoing = previous[oldId];
        if (outgoing) {
          const mappedTarget = outgoing.kind === 'task' && idMap.has(outgoing.id)
            ? { kind: 'task' as const, id: idMap.get(outgoing.id)! }
            : outgoing;
          if (mappedTarget.kind !== 'task' || mappedTarget.id !== newId) {
            next[newId] = mappedTarget;
            migratedOutgoingNewIds.push(newId);
            changed = true;
          }
        }
      }
      for (const [ownerId, link] of Object.entries(previous)) {
        if (idMap.has(ownerId)) continue;
        if (link.kind === 'task' && idMap.has(link.id)) {
          migratedIncomingOwners.push({ ownerId, prev: link });
          next[ownerId] = { kind: 'task', id: idMap.get(link.id)! };
          changed = true;
        }
      }
      return changed ? next : previous;
    });

    const pool = [...open, ...completed];
    const allFamilyIds = new Set<string>();
    for (const root of roots) {
      for (const id of withDescendants(pool, root.id)) allFamilyIds.add(id);
    }
    const completedNestedCount = completed.filter(
      (item) => !idMap.has(item.id) && allFamilyIds.has(item.id),
    ).length;

    const { rootIds, hiddenIds } = deletePlan(roots, (id) => withOpenDescendants(open, completed, id));
    hideTasks(hiddenIds);
    const pending = deferDelete(rootIds, actions.remove);

    setSheet(null);
    const message = completedNestedCount > 0
      ? `${baseToastMessage} (완료된 하위 작업 ${completedNestedCount}개 제외)`
      : baseToastMessage;
    showToast(message, {
      actionLabel: '실행 취소',
      onAction: () => {
        pending.undo();
        unhideTasks(hiddenIds);
        if (createdParentId) {
          actions.remove(createdParentId);
        } else {
          for (const clonedId of clonedTopIds) actions.remove(clonedId);
        }
        for (const newId of copiedReminders) setTaskReminder(newId, null);
        if (migratedOutgoingNewIds.length > 0 || migratedIncomingOwners.length > 0) {
          taskLinks.set((current) => {
            const restored = { ...current };
            for (const newId of migratedOutgoingNewIds) delete restored[newId];
            for (const { ownerId, prev } of migratedIncomingOwners) restored[ownerId] = prev;
            for (const oldId of idMap.keys()) {
              if (prevLinksSnapshot[oldId]) restored[oldId] = prevLinksSnapshot[oldId];
            }
            return restored;
          });
        }
      },
      onDismiss: () => {
        pending.commit();
      },
    });
    onCancel();
  };

  const groupIntoNewParent = () => {
    const kindOf = kindReader(groupTargets.roots, 'open');
    if (!kindOf) return;
    const trimmed = groupParentTitle.trim();
    const roots = groupTargets.roots;
    if (!trimmed || !roots.length) return;
    haptic.success();
    const open = queryClient.getQueryData<Task[]>(keys.tasks) ?? [];
    const siblings = rootSiblingsIn(open, parentDefaults.project_id);
    const parentId = actions.create({
      input: {
        title: trimmed,
        priority: parentDefaults.priority,
        timezone: roots[0]?.timezone ?? deviceTimeZone(),
        position: nextPosition(siblings),
        project_id: parentDefaults.project_id,
        section_id: parentDefaults.section_id,
        ...(parentDefaults.due_at ? { due_at: parentDefaults.due_at, all_day: parentDefaults.all_day } : {}),
      },
    });
    const what = roots.length === 1 ? `‘${roots[0].title}’` : `할 일 ${roots.length}개`;
    adoptIntoParent(
      kindOf, roots,
      parentId,
      1024,
      parentId,
      `${what}${josa(what, '을/를')} ‘${trimmed}’ 아래로 묶었어요.`,
    );
  };

  const groupUnderExistingParent = (target: Task) => {
    const kindOf = kindReader(groupTargets.roots, 'open');
    if (!kindOf) return;
    const roots = groupTargets.roots;
    if (!roots.length) return;
    haptic.success();
    const existingSubs = children.get(target.id) ?? [];
    const what = roots.length === 1 ? `‘${roots[0].title}’` : `할 일 ${roots.length}개`;
    adoptIntoParent(
      kindOf, roots,
      target.id,
      nextPosition(existingSubs),
      null,
      `${what}${josa(what, '을/를')} ‘${target.title}’의 하위 작업으로 옮겼어요.`,
    );
  };

  const groupIntoNewList = () => {
    const trimmed = newListName.trim();
    if (!trimmed || !movable.length || projectActions.creating) return;
    if ((projects ?? []).some((project) => sameName(project.name, trimmed))) {
      haptic.warning();
      showToast('같은 이름의 목록이 이미 있어요.', { tone: 'error' });
      return;
    }
    const targets = [...movable];
    const snapshot = snapshotFields(targets, ['project_id', 'section_id']);
    const what = single ? subject : `할 일 ${targets.length}개`;
    afterWrite(projectActions.createAsync({ name: trimmed }), claimedAccountId, (created) => {
      haptic.success();
      for (const task of targets) {
        actions.update(task.id, { project_id: created.id, section_id: null });
      }
      if (mounted.current) setSheet(null);
      showToast(`${what}${josa(what, '을/를')} #${created.name} 목록으로 묶었어요.`, {
        actionLabel: '실행 취소',
        onAction: () => restore(actions.update, snapshot),
      });
      if (mounted.current) onCancel();
    });
  };

  const groupIntoNewSection = () => {
    const trimmed = newSectionName.trim();
    const targetProjectId = effectiveSectionProjectId;
    if (!trimmed || !targetProjectId || !movable.length || sectionActions.creating) return;
    const projSections = (sections ?? []).filter((section) => section.project_id === targetProjectId);
    if (projSections.some((section) => sameName(section.name, trimmed))) {
      haptic.warning();
      showToast('같은 이름의 섹션이 이미 있어요.', { tone: 'error' });
      return;
    }
    const nextPos = projSections.reduce((max, s) => Math.max(max, s.position), 0) + 1024;
    const targets = [...movable];
    const snapshot = snapshotFields(targets, ['project_id', 'section_id']);
    const what = single ? subject : `할 일 ${targets.length}개`;
    const projectLabel = projectNameById.get(targetProjectId);
    afterWrite(sectionActions.createAsync({ project_id: targetProjectId, name: trimmed, position: nextPos }), claimedAccountId, (created) => {
      haptic.success();
      for (const task of targets) {
        actions.update(task.id, { project_id: created.project_id, section_id: created.id });
      }
      if (mounted.current) setSheet(null);
      const destLabel = projectLabel ? `#${projectLabel} · ${created.name}` : `‘${created.name}’ 섹션`;
      showToast(`${what}${josa(what, '을/를')} ${destLabel}${josa(destLabel, '으로/로')} 묶었어요.`, {
        actionLabel: '실행 취소',
        onAction: () => restore(actions.update, snapshot),
      });
      if (mounted.current) onCancel();
    });
  };

  const toggleBatchTag = (tagId: string, tagName: string) => {
    if (!count) return;
    const coverage = batchTagCoverage(selectedIds, taskTags ?? [], tagId);
    haptic.tap();
    if (coverage.state === 'all') {
      const targetIds = [...selectedIds];
      for (const taskId of targetIds) actions.setTags({ taskId, attach: [], detach: [tagId] });
      showToast(`${subject}에서 @${tagName} 태그를 뺐어요.`, {
        actionLabel: '실행 취소',
        onAction: () => {
          for (const taskId of targetIds) actions.setTags({ taskId, attach: [tagId], detach: [] });
        },
      });
      return;
    }
    const missing = [...coverage.missingIds];
    for (const taskId of missing) actions.setTags({ taskId, attach: [tagId], detach: [] });
    showToast(`${subject}에 @${tagName} 태그를 붙였어요.`, {
      actionLabel: '실행 취소',
      onAction: () => {
        for (const taskId of missing) actions.setTags({ taskId, attach: [], detach: [tagId] });
      },
    });
  };

  const addBatchTag = () => {
    const name = newTag.trim().replace(/^@/, '');
    if (isHiddenTag(name)) return showToast(kindCopy.reserved, { why: 'blocked' });
    if (!name || !count) return;
    setNewTag('');
    const existing = (tags ?? []).find((tag) => sameName(tag.name, name));
    if (existing) {
      const coverage = batchTagCoverage(selectedIds, taskTags ?? [], existing.id);
      if (coverage.missingIds.length === 0) {
        haptic.tap();
        showToast(`이미 @${existing.name} 태그가 붙어 있어요.`, { why: 'blocked' });
        return;
      }
      haptic.tap();
      const missing = [...coverage.missingIds];
      for (const taskId of missing) actions.setTags({ taskId, attach: [existing.id], detach: [] });
      showToast(`${subject}에 @${existing.name} 태그를 붙였어요.`, {
        actionLabel: '실행 취소',
        onAction: () => {
          for (const taskId of missing) actions.setTags({ taskId, attach: [], detach: [existing.id] });
        },
      });
      return;
    }
    const targetIds = [...selectedIds];
    const currentSubject = subject;
    afterWrite(tagActions.createAsync(name), claimedAccountId, (created) => {
      haptic.tap();
      for (const taskId of targetIds) actions.setTags({ taskId, attach: [created.id], detach: [] });
      showToast(`${currentSubject}에 @${created.name} 태그를 붙였어요.`, {
        actionLabel: '실행 취소',
        onAction: () => {
          for (const taskId of targetIds) actions.setTags({ taskId, attach: [], detach: [created.id] });
        },
      });
    });
  };

  const batchToggleMit = () => {
    if (!eligibleDailyRoots.length) return;
    if (allEligibleMit) {
      const ids = eligibleDailyRoots.map((task) => task.id);
      const undo = dailyFocus.undoOf('mitIds', ids);
      for (const id of ids) dailyFocus.toggleMit(id);
      haptic.tap();
      setSheet(null);
      showToast(`할 일 ${ids.length}개를 오늘의 핵심에서 해제했어요.`, {
        actionLabel: '실행 취소',
        onAction: undo,
      });
      onCancel();
      return;
    }
    const toPin = eligibleDailyRoots.filter((task) => !dailyFocus.isMit(task.id));
    const remaining = MAX_MIT_COUNT - dailyFocus.mitIds.length;
    if (remaining <= 0) {
      haptic.warning();
      showToast(`오늘의 핵심은 최대 ${MAX_MIT_COUNT}개까지 지정할 수 있어요.`, { why: 'blocked' });
      return;
    }
    const pinned = toPin.slice(0, remaining).map((task) => task.id);
    const undo = dailyFocus.undoOf('mitIds', pinned);
    for (const id of pinned) dailyFocus.toggleMit(id);
    haptic.tap();
    setSheet(null);
    const trimmedNotice = pinned.length < toPin.length ? ` (최대 ${MAX_MIT_COUNT}개)` : '';
    showToast(`할 일 ${pinned.length}개를 오늘의 핵심으로 지정했어요.${trimmedNotice}`, {
      actionLabel: '실행 취소',
      onAction: undo,
    });
    onCancel();
  };

  const batchToggleEvening = () => {
    if (!eligibleDailyRoots.length) return;
    const unsetting = allEligibleEvening;
    const targetIds = unsetting
      ? eligibleDailyRoots.map((task) => task.id)
      : eligibleDailyRoots.filter((task) => !dailyFocus.isEvening(task.id)).map((task) => task.id);
    if (!targetIds.length) return;
    const undo = dailyFocus.undoOf('eveningIds', targetIds);
    for (const id of targetIds) dailyFocus.toggleEvening(id);
    haptic.tap();
    setSheet(null);
    showToast(
      unsetting
        ? `할 일 ${targetIds.length}개를 오늘 저녁에서 해제했어요.`
        : `할 일 ${targetIds.length}개를 오늘 저녁으로 옮겼어요.`,
      {
        actionLabel: '실행 취소',
        onAction: undo,
      },
    );
    onCancel();
  };

  const batchSkipRecurrence = () => {
    if (!recurringSelected.length) return;
    const skipped = batchSkip(recurringSelected, actions);
    setSheet(null);
    if (skipped.count) {
      haptic.tap();
      showToast(`반복 할 일 ${skipped.count}개의 이번 일정을 건너뛰었어요.`, {
        actionLabel: '실행 취소',
        onAction: skipped.undo,
      });
    }
    onCancel();
  };

  const batchPromoteSubtasks = () => {
    const kindOf = kindReader(selectedSubtasks, 'open');
    if (!kindOf) return;
    if (!selectedSubtasks.length) return;
    const open = copySources() ?? [];
    const completed = queryClient.getQueryData<Task[]>(keys.completedTasks) ?? [];
    // If nested subtasks are both selected, promote only the top-most selected subtask so descendants follow it.
    const toPromote = batchGroupTargets(selectedSubtasks, open, completed).roots;
    if (!toPromote.length) return;

    haptic.success();
    const byIdAll = new Map<string, Task>();
    for (const item of completed) byIdAll.set(item.id, item);
    for (const item of open) byIdAll.set(item.id, item);

    const nextPosByProject = new Map<string, number>();
    const createdRootIds: string[] = [];
    const idMap = new Map<string, string>();

    const cloneDescendants = (oldParentId: string, newParentId: string, copyOf: string) => {
      const directChildren = open
        .filter((item) => item.parent_task_id === oldParentId)
        .sort((a, b) => a.position - b.position);
      for (const child of directChildren) {
        const clonedChildId = actions.create({
          input: groupedChildInput(child, newParentId, child.position),
          taskKind: kindOf(child.id), tagNames: tagNames.get(child.id), copyOf, notesOf: child.id,
        });
        idMap.set(child.id, clonedChildId);
        cloneDescendants(child.id, clonedChildId, copyOf);
      }
    };

    for (const sub of toPromote) {
      const owner = sub.parent_task_id ? byIdAll.get(sub.parent_task_id) : undefined;
      const targetProjectId = owner?.project_id ?? null;
      const bucketKey = targetProjectId ?? '__inbox__';
      const basePos = nextPosByProject.get(bucketKey)
        ?? nextPosition(rootSiblingsIn(open, targetProjectId));
      nextPosByProject.set(bucketKey, basePos + 1024);

      const input = {
        ...promotedSubtaskInput(sub, owner, []),
        position: basePos,
      };
      const copyId = actions.create({ input, taskKind: kindOf(sub.id), tagNames: tagNames.get(sub.id), copyOf: sub.id, notesOf: sub.id });
      createdRootIds.push(copyId);
      idMap.set(sub.id, copyId);
      cloneDescendants(sub.id, copyId, sub.id);
    }

    copyTaskApps(idMap);
    const copiedReminders: string[] = [];
    for (const [oldId, newId] of idMap.entries()) {
      const ownReminder = reminderOverrides.tasks[oldId];
      if (ownReminder !== undefined) {
        setTaskReminder(newId, ownReminder);
        copiedReminders.push(newId);
      }
    }

    const prevLinksSnapshot = taskLinks.get();
    const migratedIncomingOwners: { ownerId: string; prev: TaskLink }[] = [];
    const migratedOutgoingNewIds: string[] = [];
    taskLinks.set((previous) => {
      let changed = false;
      const next: Record<string, TaskLink> = { ...previous };
      for (const [oldId, newId] of idMap.entries()) {
        const outgoing = previous[oldId];
        if (outgoing) {
          const mappedTarget = outgoing.kind === 'task' && idMap.has(outgoing.id)
            ? { kind: 'task' as const, id: idMap.get(outgoing.id)! }
            : outgoing;
          next[newId] = mappedTarget;
          migratedOutgoingNewIds.push(newId);
          changed = true;
        }
      }
      for (const [ownerId, link] of Object.entries(previous)) {
        if (idMap.has(ownerId)) continue;
        if (link.kind === 'task' && idMap.has(link.id)) {
          migratedIncomingOwners.push({ ownerId, prev: link });
          next[ownerId] = { kind: 'task', id: idMap.get(link.id)! };
          changed = true;
        }
      }
      return changed ? next : previous;
    });

    const { rootIds, hiddenIds } = deletePlan(toPromote, openFamily);
    hideTasks(hiddenIds);
    const pending = deferDelete(rootIds, actions.remove);

    setSheet(null);
    const message = toPromote.length === 1
      ? `‘${toPromote[0].title}’${josa(toPromote[0].title, '을/를')} 일반 할 일로 뺐어요.`
      : `하위 작업 ${toPromote.length}개를 일반 할 일로 뺐어요.`;
    showToast(message, {
      actionLabel: '실행 취소',
      onAction: () => {
        pending.undo();
        unhideTasks(hiddenIds);
        for (const copyId of createdRootIds) actions.remove(copyId);
        for (const newId of copiedReminders) setTaskReminder(newId, null);
        if (migratedOutgoingNewIds.length > 0 || migratedIncomingOwners.length > 0) {
          taskLinks.set((current) => {
            const restored = { ...current };
            for (const newId of migratedOutgoingNewIds) delete restored[newId];
            for (const { ownerId, prev } of migratedIncomingOwners) restored[ownerId] = prev;
            for (const oldId of idMap.keys()) {
              if (prevLinksSnapshot[oldId]) restored[oldId] = prevLinksSnapshot[oldId];
            }
            return restored;
          });
        }
      },
      onDismiss: () => {
        pending.commit();
      },
    });
    onCancel();
  };

  const batchDuplicate = () => {
    // The copy below stops at finished subtasks, so an open one under them is a task of its own here.
    const targets = batchGroupTargets(selected, allOpenTasks).roots;
    const kindOf = kindReader(targets, id => [
      ...(children.get(id) ?? []), ...(completedChildren.get(id) ?? []),
    ]);
    if (!kindOf) return;
    if (!targets.length) return;
    haptic.success();
    const open = queryClient.getQueryData<Task[]>(keys.tasks) ?? [];
    const nextPosByBucket = new Map<string, number>();
    const createdRootIds: string[] = [];
    let totalSubs = 0;
    const copies: [from: string, to: string][] = [];

    const cloneSubtreeChildren = (oldParentId: string, newParentId: string) => {
      const openSubs = (children.get(oldParentId) ?? []);
      const doneSubs = (completedChildren.get(oldParentId) ?? []);
      let pos = 1024;
      for (const child of openSubs) {
        const clonedChildId = actions.create({
          input: groupedChildInput(child, newParentId, pos),
          taskKind: kindOf(child.id), tagNames: tagNames.get(child.id),
        });
        copies.push([child.id, clonedChildId]);
        pos += 1024;
        totalSubs += 1;
        cloneSubtreeChildren(child.id, clonedChildId);
      }
      for (const child of doneSubs) {
        copies.push([child.id, actions.create({
          input: groupedChildInput(child, newParentId, pos),
          taskKind: kindOf(child.id), tagNames: tagNames.get(child.id),
        })]);
        pos += 1024;
        totalSubs += 1;
      }
    };

    for (const task of targets) {
      const bucketKey = task.parent_task_id ? `sub:${task.parent_task_id}` : `root:${task.project_id ?? '__inbox__'}`;
      let pos = nextPosByBucket.get(bucketKey);
      if (pos === undefined) {
        const siblings = open.filter((item) => (task.parent_task_id
          ? item.parent_task_id === task.parent_task_id
          : !item.parent_task_id && item.project_id === task.project_id));
        pos = nextPosition(siblings);
      }
      nextPosByBucket.set(bucketKey, pos + 1024);

      const newId = actions.create({
        input: {
          title: task.title,
          notes: task.notes,
          priority: task.priority,
          timezone: task.timezone,
          position: pos,
          ...(task.parent_task_id ? { parent_task_id: task.parent_task_id, project_id: null, section_id: null } : {
            project_id: task.project_id,
            section_id: task.project_id ? task.section_id : null,
          }),
          ...(task.due_at ? { due_at: task.due_at, all_day: task.all_day } : {}),
          ...(task.recurrence_rule ? { recurrence_rule: task.recurrence_rule, recurrence_mode: task.recurrence_mode } : {}),
          ...(task.recurrence_local_time ? { recurrence_local_time: task.recurrence_local_time } : {}),
          ...(task.duration_minutes ? { duration_minutes: task.duration_minutes } : {}),
        },
        taskKind: kindOf(task.id), tagNames: tagNames.get(task.id),
      });
      createdRootIds.push(newId);
      copies.push([task.id, newId]);
      cloneSubtreeChildren(task.id, newId);
    }

    copyTaskApps(copies);
    setSheet(null);
    showToast(
      totalSubs > 0
        ? `할 일 ${targets.length}개와 하위 작업 ${totalSubs}개를 복제했어요.`
        : `할 일 ${targets.length}개를 복제했어요.`,
      {
        actionLabel: '실행 취소',
        onAction: () => {
          for (const id of createdRootIds) actions.remove(id);
        },
      },
    );
    onCancel();
  };

  const batchCopyToClipboard = () => {
    if (!count) return;
    setSheet(null);
    copyTasksToClipboard(selected, {
      tagsOf: (id) => tagNames.get(id) ?? [],
      childrenOf: (id) => children.get(id) ?? [],
    });
    onCancel();
  };

  const batchCopyChecklist = () => {
    if (!count) return;
    const payload = formatTasksAsChecklist(selected, children, completedChildren);
    setSheet(null);
    haptic.tap();
    void Clipboard.setStringAsync(payload)
      .then(() => showCopied('체크리스트를 복사했어요.'))
      .catch(() => showToast('복사하지 못했어요.', { tone: 'error' }));
    onCancel();
  };

  const batchDelete = () => {
    if (!count) return;
    haptic.warning();
    const { rootIds, hiddenIds } = deletePlan(selected, openFamily);
    const deletedSet = new Set(hiddenIds);
    hideTasks(hiddenIds);
    const pending = deferDelete(rootIds, actions.remove);
    const commitDelete = () => {
      pending.commit();
      taskLinks.set((previous) => {
        let changed = false;
        const next: Record<string, TaskLink> = {};
        for (const [ownerId, link] of Object.entries(previous)) {
          if (deletedSet.has(ownerId) || (link.kind === 'task' && deletedSet.has(link.id))) {
            changed = true;
            continue;
          }
          next[ownerId] = link;
        }
        return changed ? next : previous;
      });
      for (const id of hiddenIds) setTaskReminder(id, null);
    };
    setSheet(null);
    const nested = hiddenIds.length - rootIds.length;
    showToast(
      single
        ? (nested > 0 ? `하위 작업 ${nested}개와 함께 삭제했어요.` : '삭제했어요.')
        : `${count}개 삭제했어요.`,
      {
        actionLabel: '실행 취소',
        onAction: () => {
          pending.undo();
          unhideTasks(hiddenIds);
        },
        onDismiss: commitDelete,
      },
    );
    onCancel();
  };

  const focus = () => {
    if (!single || !focusable.has(single.id)) return;
    haptic.tap();
    startTaskFocus(single);
    onCancel();
  };

  const openDetail = () => {
    if (!single) return;
    setSheet(null);
    onCancel();
    router.push({ pathname: '/task/[id]', params: { id: single.id } });
  };

  const runMore = (key: TaskMoreKey) => {
    more.find((item) => item.key === key)?.run();
    setSheet(null);
    onCancel();
  };

  useKeyHandler(
    (event) => {
      // A sheet of the screen under the bar has the keys: 삭제 there must not delete what is selected behind it.
      if (event.modal) return false;
      if (matchesCombo(event, 'escape')) {
        onCancel();
        return true;
      }
      if (event.editing) return false;
      if (matchesCombo(event, 'mod+a')) {
        onSelectAll();
        return true;
      }
      if (count > 0) {
        if (matchesCombo(event, 'x')) {
          batchComplete();
          return true;
        }
        if (matchesCombo(event, 's')) {
          if (single) setScheduling(single);
          else openScheduleSheet();
          return true;
        }
        if (matchesCombo(event, 'd')) {
          openDurationSheet(false);
          return true;
        }
        if (matchesCombo(event, 'p')) {
          setSheet('priority');
          return true;
        }
        if (matchesCombo(event, 'm')) {
          if (movable.length) setSheet('move');
          return true;
        }
        if (single && matchesCombo(event, 'f')) {
          focus();
          return true;
        }
        if (matchesCombo(event, '.')) {
          openMore();
          return true;
        }
        if (matchesCombo(event, 'g')) {
          openGroupSheet('parent', false);
          return true;
        }
        if (matchesCombo(event, 't')) {
          openTagsSheet(false);
          return true;
        }
        if (matchesCombo(event, 'r')) {
          openRepeatSheet(false);
          return true;
        }
        if (matchesCombo(event, 'delete') || matchesCombo(event, 'backspace')) {
          batchDelete();
          return true;
        }
      }
      return false;
    },
    { priority: KEY_PRIORITY.screen + 10, enabled: sheet === null && !scheduling },
  );

  useKeyHandler(
    (event) => {
      if (matchesCombo(event, 'escape')) {
        if (sheet === 'more' && morePage !== 'main') setMorePage('main');
        else setSheet(null);
        return true;
      }
      if (event.editing) return false;

      if (sheet === 'priority') {
        if (
          matchesCombo(event, '1')
          || matchesCombo(event, '2')
          || matchesCombo(event, '3')
          || matchesCombo(event, '4')
        ) {
          batchPriority(Number(event.key) as Priority);
          return true;
        }
      } else if (sheet === 'duration') {
        if (matchesCombo(event, '1')) {
          batchDuration(15);
          return true;
        }
        if (matchesCombo(event, '2')) {
          batchDuration(30);
          return true;
        }
        if (matchesCombo(event, '3')) {
          batchDuration(45);
          return true;
        }
        if (matchesCombo(event, '4')) {
          batchDuration(60);
          return true;
        }
        if (matchesCombo(event, '5')) {
          batchDuration(120);
          return true;
        }
        if (matchesCombo(event, '0') || matchesCombo(event, 'delete') || matchesCombo(event, 'backspace')) {
          batchDuration(null);
          return true;
        }
      } else if (sheet === 'schedule') {
        if (matchesCombo(event, '1') || matchesCombo(event, 't')) {
          batchReschedule(now);
          return true;
        }
        if (matchesCombo(event, '2') || matchesCombo(event, 'w')) {
          batchReschedule(tomorrow);
          return true;
        }
        if (matchesCombo(event, '+') || matchesCombo(event, '=')) {
          batchPostponeOneDay();
          return true;
        }
        if (matchesCombo(event, '3')) {
          batchReschedule(weekend);
          return true;
        }
        if (matchesCombo(event, '4')) {
          batchReschedule(monday);
          return true;
        }
        if (matchesCombo(event, '0') || matchesCombo(event, 'delete') || matchesCombo(event, 'backspace')) {
          batchReschedule(null);
          return true;
        }
      }

      return true;
    },
    { priority: KEY_PRIORITY.sheet, enabled: sheet !== null },
  );

  const batchTimeLabel = (choice: BatchTimeChoice) => (
    choice === 'keep' ? '시간 유지' : choice === 'all_day' ? '종일' : formatTime(choice, timeFormat));
  const chevron = <Icon name="chevron-right" size={18} color={colors.textFaint} />;
  const toMain = () => setMorePage('main');
  const fieldsTitle = single ? '할 일 수정' : `할 일 ${count}개 수정`;
  const addSubtask = more.find((item) => item.key === 'addSubtask');
  const listMaxHeight = Math.min(440, Math.max(220, windowHeight * 0.54));
  const inputPlatformStyle = Platform.select({ web: { outlineStyle: 'none' } as object, default: {} });

  return (
    <>
      <View
        onLayout={(event) => setBatchBarHeight(event.nativeEvent.layout.height)}
        style={[
          styles.wrap,
          {
            backgroundColor: colors.surface,
            borderColor: colors.border,
            // Inside `(tabs)`, the bottom tab bar already absorbs `insets.bottom`; adding it again creates dead space.
            paddingBottom: inTabs ? space.sm : Math.max(insets.bottom, space.sm),
          },
          elevation(colors, 2),
        ]}>
        <View style={styles.topRow}>
          <IconButton name="x" label="닫기" color={colors.textMuted} onPress={onCancel} style={styles.close} />
          <Txt variant="bodyStrong" tabular>{count}개 선택됨</Txt>
          <Pressable
            accessibilityRole="button" onPress={onSelectAll}
            style={({ pressed }) => [styles.selectAll, pressed && { backgroundColor: colors.surfaceMuted }]}>
            <Txt variant="smallStrong" tone="muted">{everything ? '모두 해제' : '모두 선택'}</Txt>
          </Pressable>
        </View>
        <View style={{ opacity: count ? 1 : 0.45 }} pointerEvents={count ? 'auto' : 'none'}>
          <Tiles ruler="우선순위" columns={[6, 3, 2]} gap={0} pad={1}>
            <BatchButton icon="check-circle" label="완료" onPress={batchComplete} />
            <BatchButton
              icon="calendar" label="일정" accessibilityLabel={single ? '날짜·시간' : undefined}
              onPress={() => (single ? setScheduling(single) : openScheduleSheet())} />
            <BatchButton icon="flag" label="우선순위" onPress={() => setSheet('priority')} />
            <BatchButton icon="folder" label="옮기기" disabled={count > 0 && !movable.length} onPress={() => setSheet('move')} />
            <BatchButton icon="more-horizontal" label="더 보기" accessibilityLabel="더 많은 기능" onPress={openMore} />
            <BatchButton icon="trash-2" label="삭제" color={colors.danger} onPress={batchDelete} />
          </Tiles>
        </View>
      </View>

      <Sheet visible={sheet === 'schedule'} onClose={() => setSheet(null)} title={`할 일 ${count}개 일정 바꾸기`}>
        <ScrollView
          ref={scheduleScroll} style={{ maxHeight: Math.min(600, Math.max(300, windowHeight * 0.75)) }} showsVerticalScrollIndicator={false}
          onContentSizeChange={() => { if (timeOpen) scheduleScroll.current?.scrollToEnd(); }}>
          <View style={{ gap: space.md }}>
            <QuickDays
              now={now} onPick={batchReschedule}
              extra={[
                <Tile key="postpone" icon="chevrons-right" label="+1일 미루기" onPress={batchPostponeOneDay} />,
                <Tile key="none" icon="slash" label="날짜 없음" onPress={() => batchReschedule(null)} />,
              ]} />
            <MonthCalendar initial={now} today={now} onSelect={batchReschedule} />
            <View>
              <Row
                icon="clock" label="시간" detail={batchTimeLabel(batchTime)}
                trailing={<Icon name={timeOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textFaint} />}
                onPress={() => setTimeOpen((open) => !open)} />
              {timeOpen ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingVertical: space.sm }}>
                  {batchTimeChoices.map((choice) => (
                    <Chip key={String(choice)} label={batchTimeLabel(choice)} selected={batchTime === choice} onPress={() => setBatchTime(choice)} />
                  ))}
                </View>
              ) : null}
              {batchTime !== 'keep' ? (
                <Button
                  kind="secondary"
                  label={batchTime === 'all_day' ? '시간만 종일로 바꾸기' : `시간만 ${withJosa(formatTime(batchTime, timeFormat), '으로/로')} 바꾸기`}
                  onPress={batchApplyTimeOnly} />
              ) : null}
            </View>
          </View>
        </ScrollView>
      </Sheet>

      <Sheet visible={sheet === 'duration'} onClose={() => setSheet(null)} title={single ? '소요 시간' : `할 일 ${count}개 소요 시간 바꾸기`}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {batchDurationChoices.map((choice) => (
            <Chip
              key={choice.label}
              icon={choice.minutes === null ? 'slash' : 'clock'}
              label={choice.label}
              selected={choice.minutes !== null && sharedDuration === choice.minutes}
              onPress={() => batchDuration(choice.minutes)}
              style={{ flexGrow: 1, justifyContent: 'center' }} />
          ))}
        </View>
      </Sheet>

      <Sheet visible={sheet === 'priority'} onClose={() => setSheet(null)} title={single ? '우선순위' : `할 일 ${count}개 우선순위 바꾸기`}>
        <PriorityPicker layout="list" value={single?.priority ?? null} onChange={batchPriority} />
      </Sheet>

      <Sheet visible={sheet === 'move'} onClose={() => setSheet(null)} title={single ? '옮길 목록' : `옮길 목록 선택 (${movable.length}개)`}>
        <ScrollView style={{ maxHeight: listMaxHeight }} showsVerticalScrollIndicator={false}>
          <Row
            icon="inbox" label="미분류"
            trailing={currentDest && currentDest.projectId === null ? <Icon name="check" size={18} color={colors.accentText} /> : undefined}
            onPress={() => batchMove(null, null, '미분류')} />
          {orderedProjects.map((project) => {
            const projSections = (sections ?? []).filter((s) => s.project_id === project.id).sort((a, b) => a.position - b.position);
            const meta = projectMeta[project.id];
            const isCurrentProject = currentDest?.projectId === project.id && currentDest.sectionId === null;
            return (
              <View key={project.id}>
                <Row
                  leading={<Icon name={meta?.icon ?? 'hash'} size={20} color={listColor(meta?.color, isDark) ?? colors.textMuted} />}
                  label={project.name}
                  trailing={isCurrentProject ? <Icon name="check" size={18} color={colors.accentText} /> : undefined}
                  onPress={() => batchMove(project.id, null, '#' + project.name)} />
                {projSections.map((section) => {
                  const isCurrentSection = currentDest?.projectId === project.id && currentDest.sectionId === section.id;
                  return (
                    <View key={section.id} style={{ paddingLeft: space.xl }}>
                      <Row
                        icon="bookmark" label={section.name}
                        trailing={isCurrentSection ? <Icon name="check" size={18} color={colors.accentText} /> : undefined}
                        onPress={() => batchMove(project.id, section.id, `#${project.name} · ${section.name}`)} />
                    </View>
                  );
                })}
              </View>
            );
          })}
          <Divider style={{ marginVertical: space.xs }} />
          <Row
            icon="folder-plus" label="새 목록으로 묶기"
            onPress={() => openGroupSheet('list', true)} />
        </ScrollView>
      </Sheet>

      <Sheet
        visible={sheet === 'group'}
        onClose={() => setSheet(null)}
        title={`그룹으로 묶기 (${effectiveGroupTab === 'parent' ? groupTargets.roots.length : movable.length}개)`}>
        <View style={{ gap: space.md }}>
          {groupTabs.length > 1 ? (
            <Segmented<GroupTab> value={effectiveGroupTab} options={groupTabs} onChange={setGroupTab} />
          ) : null}

          {effectiveGroupTab === 'parent' ? (
            <View style={{ gap: space.md }}>
              <View style={styles.inlineFormRow}>
                <TextInput
                  value={groupParentTitle}
                  onChangeText={setGroupParentTitle}
                  placeholder="새 상위 할 일 이름"
                  placeholderTextColor={colors.textFaint}
                  maxLength={500}
                  returnKeyType="done"
                  onSubmitEditing={groupIntoNewParent}
                  accessibilityLabel="새 상위 할 일 이름"
                  style={[
                    type.body, styles.input,
                    { backgroundColor: colors.surfaceMuted, borderColor: colors.border, color: colors.text, flex: 1 },
                    inputPlatformStyle,
                  ]} />
                <Button
                  label="묶기"
                  kind="primary"
                  disabled={!groupParentTitle.trim() || !groupTargets.roots.length}
                  onPress={groupIntoNewParent}
                  style={styles.inlineSubmitBtn} />
              </View>

              <Divider />

              <View style={{ gap: space.xs }}>
                <Txt variant="eyebrow" tone="muted">기존 할 일의 하위 작업으로 넣기</Txt>
                {groupTargets.existingParents.length > 0 ? (
                  <ScrollView style={{ maxHeight: Math.min(240, Math.max(150, windowHeight * 0.3)) }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                    {groupTargets.existingParents.map((candidate) => {
                      const projName = candidate.project_id ? projectNameById.get(candidate.project_id) : undefined;
                      return (
                        <Row
                          key={candidate.id}
                          icon="corner-down-right"
                          label={candidate.title}
                          detail={projName ? '#' + projName : undefined}
                          onPress={() => groupUnderExistingParent(candidate)} />
                      );
                    })}
                  </ScrollView>
                ) : (
                  <Txt variant="small" tone="faint" style={{ paddingVertical: space.sm }}>선택할 상위 할 일이 없어요.</Txt>
                )}
              </View>
            </View>
          ) : effectiveGroupTab === 'list' ? (
            <View style={styles.inlineFormRow}>
              <TextInput
                value={newListName}
                onChangeText={setNewListName}
                placeholder="새 목록 이름"
                placeholderTextColor={colors.textFaint}
                maxLength={120}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={groupIntoNewList}
                accessibilityLabel="새 목록 이름"
                style={[
                  type.body, styles.input,
                  { backgroundColor: colors.surfaceMuted, borderColor: colors.border, color: colors.text, flex: 1 },
                  inputPlatformStyle,
                ]} />
              <Button
                label="묶기"
                kind="primary"
                loading={projectActions.creating}
                disabled={!newListName.trim() || !movable.length}
                onPress={groupIntoNewList}
                style={styles.inlineSubmitBtn} />
            </View>
          ) : (
            <View style={{ gap: space.sm }}>
              <ScrollView
                horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ gap: 6 }}>
                {orderedProjects.map((project) => {
                  const meta = projectMeta[project.id];
                  return (
                    <Chip
                      key={project.id}
                      icon={meta?.icon ?? 'hash'}
                      color={listColor(meta?.color, isDark)}
                      label={project.name}
                      selected={effectiveSectionProjectId === project.id}
                      onPress={() => setSectionProjectId(project.id)} />
                  );
                })}
              </ScrollView>
              <View style={styles.inlineFormRow}>
                <TextInput
                  value={newSectionName}
                  onChangeText={setNewSectionName}
                  placeholder="새 섹션 이름"
                  placeholderTextColor={colors.textFaint}
                  maxLength={120}
                  autoFocus
                  returnKeyType="done"
                  onSubmitEditing={groupIntoNewSection}
                  accessibilityLabel="새 섹션 이름"
                  style={[
                    type.body, styles.input,
                    { backgroundColor: colors.surfaceMuted, borderColor: colors.border, color: colors.text, flex: 1 },
                    inputPlatformStyle,
                  ]} />
                <Button
                  label="묶기"
                  kind="primary"
                  loading={sectionActions.creating}
                  disabled={!newSectionName.trim() || !effectiveSectionProjectId || !movable.length}
                  onPress={groupIntoNewSection}
                  style={styles.inlineSubmitBtn} />
              </View>
            </View>
          )}
        </View>
      </Sheet>

      <Sheet visible={sheet === 'tags'} onClose={() => setSheet(null)} title={single ? '태그 수정' : `태그 수정 (${count}개)`}>
        <View style={{ gap: space.md }}>
          {tags?.length ? (
            <ScrollView
              style={{ maxHeight: Math.min(260, Math.max(150, windowHeight * 0.34)) }}
              keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                {tags.map((tag) => {
                  const coverage = batchTagCoverage(selectedIds, taskTags ?? [], tag.id);
                  const label = coverage.state === 'some' ? `${tag.name} (${coverage.attachedCount}/${count})` : tag.name;
                  return (
                    <Chip
                      key={tag.id}
                      icon="tag"
                      label={label}
                      selected={coverage.state === 'all'}
                      tone={coverage.state === 'some' ? 'set' : undefined}
                      onPress={() => toggleBatchTag(tag.id, tag.name)} />
                  );
                })}
              </View>
            </ScrollView>
          ) : (
            <Txt variant="small" tone="muted">태그가 없어요.</Txt>
          )}
          <View style={styles.inlineFormRow}>
            <TextInput
              value={newTag}
              onChangeText={setNewTag}
              placeholder="새 태그 이름"
              placeholderTextColor={colors.textFaint}
              maxLength={120}
              autoCapitalize="none"
              returnKeyType="done"
              onSubmitEditing={addBatchTag}
              accessibilityLabel="새 태그 이름"
              style={[
                type.body, styles.input,
                { backgroundColor: colors.surfaceMuted, borderColor: colors.border, color: colors.text, flex: 1 },
                inputPlatformStyle,
              ]} />
            <Button
              label="추가"
              kind="secondary"
              disabled={!newTag.trim()}
              onPress={addBatchTag}
              style={styles.inlineSubmitBtn} />
          </View>
        </View>
      </Sheet>

      <Sheet visible={sheet === 'repeat'} onClose={() => setSheet(null)} title={single ? '반복 설정' : `할 일 ${count}개 반복 설정`}>
        <RepeatPicker
          currentRule={sharedRepeat.rule}
          currentMode={sharedRepeat.mode}
          dueAt={single?.due_at ?? null}
          timezone={single?.timezone ?? deviceTimeZone()}
          allDay={single?.all_day ?? true}
          localTime={single?.recurrence_local_time ?? null}
          onSelect={batchRepeat} />
      </Sheet>

      <Sheet visible={sheet === 'more' && count > 0} onClose={() => setSheet(null)} onBack={morePage === 'main' ? undefined : toMain}>
        <ScrollView style={{ maxHeight: Math.min(560, Math.max(240, windowHeight * 0.72)) }} showsVerticalScrollIndicator={false}>
          {morePage === 'main' ? (
            <>
              <Txt variant="heading" accessibilityRole="header" numberOfLines={2} style={{ marginBottom: space.md }}>
                {single ? single.title : `할 일 ${count}개`}
              </Txt>
              {eligibleDailyRoots.length > 0 ? (
                <View style={{ marginBottom: space.sm }}>
                  <Tiles ruler="오늘의 핵심" columns={[2]}>
                    <Tile
                      icon="star" label="오늘의 핵심" accessibilityLabel={allEligibleMit ? '오늘의 핵심 해제' : undefined}
                      selected={allEligibleMit} onPress={() => (single ? runMore('mit') : batchToggleMit())} />
                    <Tile
                      icon="moon" label="오늘 저녁" accessibilityLabel={allEligibleEvening ? '오늘 저녁 해제' : undefined}
                      selected={allEligibleEvening} onPress={() => (single ? runMore('evening') : batchToggleEvening())} />
                  </Tiles>
                </View>
              ) : null}
              {single ? (
                <>
                  <Row icon="maximize-2" label="자세히 보기" trailing={chevron} onPress={openDetail} />
                  {focusable.has(single.id) ? <Row icon="play" label="집중 시작" onPress={focus} /> : null}
                </>
              ) : null}
              <Row
                icon="sliders" label={fieldsTitle} detail={'태그 · 소요 시간 · 반복' + (addSubtask ? ' · 하위 작업' : '')} detailBelow
                trailing={chevron} onPress={() => setMorePage('fields')} />
              {recurringSelected.length > 0 ? (
                <Row
                  icon="skip-forward" label="이번만 건너뛰기"
                  onPress={() => (single ? runMore('skip') : batchSkipRecurrence())} />
              ) : null}
              <Row icon="layers" label="그룹으로 묶기" trailing={chevron} onPress={() => openGroupSheet('parent', true)} />
              {selectedSubtasks.length > 0 ? (
                <Row icon="corner-up-left" label="일반 할 일로 빼기" onPress={batchPromoteSubtasks} />
              ) : null}
              <Row icon="copy" label="복사 · 복제" trailing={chevron} onPress={() => setMorePage('copy')} />
            </>
          ) : morePage === 'copy' ? (
            <>
              <PageHead title="복사 · 복제" onBack={toMain} />
              <Row
                icon="copy" label={single ? '할 일 복사' : `할 일 ${count}개 복사`} detail="다른 날짜·목록에 붙여넣기" detailBelow
                onPress={batchCopyToClipboard} />
              <Row icon="plus-square" label={single ? '할 일 복제' : '복제'} onPress={() => (single ? runMore('duplicate') : batchDuplicate())} />
              <Row
                icon="clipboard" label={single ? more.find((item) => item.key === 'copy')?.label ?? '제목 복사' : '체크리스트로 복사'}
                onPress={() => (single ? runMore('copy') : batchCopyChecklist())} />
            </>
          ) : (
            <>
              <PageHead title={fieldsTitle} onBack={toMain} />
              <Row icon="tag" label="태그 수정" detail={singleTagSummary} trailing={chevron} onPress={() => openTagsSheet(true)} />
              <Row
                icon="clock" label="소요 시간" detail={sharedDuration ? formatDurationMinutes(sharedDuration) : single ? '없음' : undefined} trailing={chevron}
                onPress={() => openDurationSheet(true)} />
              <Row
                icon="repeat" label="반복 설정" detail={describeRecurrence(sharedRepeat.rule, sharedRepeat.mode) ?? (single ? '없음' : undefined)} trailing={chevron}
                onPress={() => openRepeatSheet(true)} />
              {addSubtask ? <Row icon="corner-down-right" label="하위 작업 추가" trailing={chevron} onPress={() => runMore('addSubtask')} /> : null}
            </>
          )}
        </ScrollView>
      </Sheet>

      <ScheduleSheet
        task={scheduling}
        onClose={() => setScheduling(null)}
        onPick={(task, date, minutes, options) => {
          flow.reschedule(task, date, minutes, options);
          onCancel();
        }} />

    </>
  );
}

/**
 * The BatchBar for a screen's `useTaskSelection`: resolves the selected ids to open tasks (gone ones drop out) and
 * toggles "전체 선택" over `inView`, the tasks the screen currently shows. Renders nothing outside selection mode.
 */
export function SelectionBatchBar({ selection, inView, insideTabs }: {
  selection: TaskSelection;
  inView: readonly Task[];
  insideTabs?: boolean;
}) {
  const { byId } = useTaskIndex();
  const { selectedIds, toggleAll, clear } = selection;
  if (!selectedIds) return null;
  const selected = resolveSelected(selectedIds, byId);
  const allSelected = inView.length > 0 && inView.every((task) => selectedIds.has(task.id));
  return (
    <BatchBar
      selected={selected} totalCount={inView.length} allSelected={allSelected}
      onSelectAll={() => toggleAll(inView)} onCancel={clear} insideTabs={insideTabs} />
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute', left: space.md, right: space.md, bottom: space.md,
    borderRadius: radius.lg, borderWidth: 1, overflow: 'hidden',
  },
  topRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', paddingHorizontal: space.xs },
  close: { width: 44, height: 44 },
  selectAll: { minHeight: 44, justifyContent: 'center', paddingHorizontal: space.md, marginLeft: 'auto', borderRadius: radius.sm },
  btn: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 52, paddingVertical: 4 },
  inlineFormRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  input: {
    fontFamily,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space.md,
    paddingVertical: 10,
    minHeight: 44,
  },
  inlineSubmitBtn: { minHeight: 44, paddingHorizontal: space.lg },
});
