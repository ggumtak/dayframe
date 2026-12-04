import { router, useSegments } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MonthCalendar } from '@/components/MonthCalendar';
import { Chip, Divider, Icon, type IconName, Row, Sheet, Txt } from '@/components/ui';
import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { hideTasks, unhideTasks, useProjects, useSections, useTaskActions, useTaskIndex, withDescendants } from '@/data/tasks';
import { AiBreakdownSheet } from '@/features/ai';
import { orderProjects } from '@/features/drawer/model';
import { useStartTaskFocus } from '@/features/focus/runtime';
import { KEY_PRIORITY, matchesCombo, useKeyHandler } from '@/features/keyboard';
import { useQuickAdd } from '@/features/quick-add/QuickAdd';
import { setTaskReminder } from '@/features/reminders/overrides';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { deviceTimeZone, dueMinutes, formatDurationMinutes, instantFor, logicalToday, type PlainDate, sameInstant, weekdayName } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import type { Priority, Task, TaskPatch } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { elevation, radius, space, useMotion, useTheme } from '@/theme';

import { changesAny, deletePlan, type FieldSnapshot, resolveSelected, snapshotFields } from './batchUndo';
import { completionPlan } from './completionPlan';
import { listColor } from './listColors';
import { deferDelete } from './pendingDeletes';
import { priorityLabel } from './priority';
import { PriorityPicker } from './PriorityPicker';
import { useProjectMetaMap } from './projectMeta';
import { ScheduleSheet } from './ScheduleSheet';
import type { TaskLink } from './taskChain';
import { taskLinks } from './taskLinks';
import { type TaskMoreAction, useTaskMoreActions } from './useTaskMoreActions';
import { schedulePatch, useTaskFlow } from './useTaskFlow';
import type { TaskSelection } from './useTaskSelection';

type SheetKind = null | 'schedule' | 'duration' | 'priority' | 'move' | 'more';

const batchDurationChoices: { minutes: number | null; label: string }[] = [
  { minutes: 15, label: '15분' },
  { minutes: 30, label: '30분' },
  { minutes: 60, label: '1시간' },
  { minutes: null, label: '지우기' },
];

function BatchButton({ icon, label, accessibilityLabel, color, disabled, onPress }: {
  icon: IconName; label: string; accessibilityLabel?: string; color?: string; disabled?: boolean; onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled: !!disabled }}
      disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.btn, { opacity: disabled ? 0.4 : pressed ? 0.6 : 1 }]}>
      <Icon name={icon} size={18} color={color ?? colors.textMuted} />
      <Txt variant="caption" numberOfLines={1} style={{ color: color ?? colors.text }}>{label}</Txt>
    </Pressable>
  );
}

/** Puts every task in `snapshot` back as it was (the undo of a batch field change). */
function restore(update: (id: string, patch: TaskPatch) => void, snapshot: readonly FieldSnapshot[]) {
  for (const entry of snapshot) update(entry.id, entry.patch);
}

/**
 * The bottom bar of multi-select. Two layouts by count:
 * - one task: 집중 · 일정 (the full date sheet) · 우선순위 · 이동 · ⋯ (TaskMenu's secondary actions: 완료, 소요 시간,
 *   오늘의 핵심, 오늘 저녁, 하위 작업 추가, AI로 쪼개기, 반복 건너뛰기, 체크 초기화, 복제, 복사, 자세히 보기) · 삭제
 * - none or several: 완료 · 일정 · 소요 · 우선순위 · 이동 · 삭제
 * Every change has an undo in its toast; delete hides at once and deletes when the toast goes. Each action ends the
 * selection. Above the buttons: "N개 선택됨" · 전체 선택/선택 해제 · 닫기.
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
  const segments = useSegments() as readonly string[];
  const inTabs = insideTabs ?? segments[0] === '(tabs)';
  const { dayStartHour } = usePersonalPrefs();
  const projectMeta = useProjectMetaMap();
  const { setFabHidden } = useQuickAdd();
  const flow = useTaskFlow();
  const actions = useTaskActions();
  const startTaskFocus = useStartTaskFocus();
  const { data: projects } = useProjects();
  const { data: sections } = useSections();
  const [sheet, setSheet] = useState<SheetKind>(null);
  const [scheduling, setScheduling] = useState<Task | null>(null);
  const [breakdown, setBreakdown] = useState<Task | null>(null);
  const deferTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  useEffect(() => {
    setFabHidden(true);
    return () => setFabHidden(false);
  }, [setFabHidden]);

  const count = selected.length;
  const single = count === 1 ? selected[0] : null;
  const everything = allSelected ?? (count > 0 && count === totalCount);
  const movable = selected.filter((task) => !task.parent_task_id);
  const now = logicalToday(deviceTimeZone(), dayStartHour);
  const tomorrow = now.add({ days: 1 });
  const isWeekendToday = now.dayOfWeek >= 6;
  const weekend = now.add({ days: (6 - now.dayOfWeek + 7) % 7 || 7 });
  const weekendLabel = `${isWeekendToday ? '다음 주말' : '이번 주말'} · ${weekdayName(weekend)}`;
  const monday = now.add({ days: 8 - now.dayOfWeek });
  /** "할 일 3개" or, for one task, its quoted title. */
  const subject = single ? `‘${single.title}’` : `할 일 ${count}개`;

  const closeSheet = useCallback(() => setSheet(null), []);
  const openBreakdownDeferred = useCallback((task: Task) => {
    deferFromSheet(() => setBreakdown(task));
  }, [deferFromSheet]);
  const more = useTaskMoreActions(single, { close: closeSheet, onBreakdown: openBreakdownDeferred });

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
    showToast(plan.carried > 0 ? `할 일 ${count}개를 하위 작업 ${plan.carried}개와 함께 완료했습니다.` : `할 일 ${count}개를 완료했습니다.`, {
      actionLabel: '실행 취소',
      onAction: () => {
        for (const task of plan.complete) flow.uncomplete(task, task.due_at);
        for (const child of plan.reopen) actions.complete(child);
      },
    });
    onCancel();
  };

  const batchReschedule = (date: PlainDate | null) => {
    if (!count) return;
    haptic.success();
    const snapshot = selected.map((task) => {
      const previous = {
        due_at: task.due_at,
        all_day: task.all_day,
        recurrence_rule: task.recurrence_rule,
        recurrence_mode: task.recurrence_mode,
        recurrence_local_time: task.recurrence_local_time,
        occurrence_at: task.occurrence_at,
      };
      let usedPreserve = false;
      let movedDueAt: string | null = null;
      if (date && task.recurrence_rule && task.due_at) {
        usedPreserve = true;
        const currentMinutes = dueMinutes(task);
        movedDueAt = task.recurrence_local_time
          ? date.toZonedDateTime({ timeZone: task.timezone, plainTime: task.recurrence_local_time }).toInstant().toString()
          : instantFor(date, currentMinutes, task.timezone);
        actions.update(task.id, { due_at: movedDueAt, expected_due_at: task.due_at, preserve_recurrence: true });
      } else {
        actions.update(task.id, schedulePatch(task, date));
      }
      return { id: task.id, previous, usedPreserve, movedDueAt };
    });
    setSheet(null);
    showToast(date ? `할 일 ${count}개의 일정을 바꿨습니다.` : `할 일 ${count}개의 날짜를 지웠습니다.`, {
      actionLabel: '실행 취소',
      onAction: () => {
        const cached = queryClient.getQueryData<Task[]>(keys.tasks) ?? [];
        for (const entry of snapshot) {
          if (entry.usedPreserve && entry.previous.due_at) {
            const current = cached.find((item) => item.id === entry.id);
            actions.update(entry.id, {
              due_at: entry.previous.due_at,
              expected_due_at: current?.due_at ?? entry.movedDueAt ?? entry.previous.due_at,
              preserve_recurrence: true,
            });
            setTimeout(() => {
              queryClient.setQueryData<Task[]>(keys.tasks, (list) => list?.map((item) => (
                item.id === entry.id && sameInstant(item.due_at, entry.previous.due_at)
                  ? { ...item, occurrence_at: entry.previous.occurrence_at ?? null }
                  : item
              )));
            }, 0);
          } else {
            const revertPatch: TaskPatch = {
              due_at: entry.previous.due_at,
              all_day: entry.previous.all_day,
              recurrence_rule: entry.previous.recurrence_rule,
              recurrence_mode: entry.previous.recurrence_mode,
              recurrence_local_time: entry.previous.recurrence_local_time,
            };
            actions.update(entry.id, revertPatch);
            if (entry.previous.occurrence_at) {
              setTimeout(() => {
                queryClient.setQueryData<Task[]>(keys.tasks, (list) => list?.map((item) => (
                  item.id === entry.id && sameInstant(item.due_at, entry.previous.due_at)
                    ? { ...item, occurrence_at: entry.previous.occurrence_at }
                    : item
                )));
              }, 0);
            }
          }
        }
      },
    });
    onCancel();
  };

  const batchDuration = (minutes: number | null) => {
    if (!count) return;
    haptic.tap();
    const snapshot = snapshotFields(selected, ['duration_minutes']);
    for (const task of selected) actions.update(task.id, { duration_minutes: minutes });
    setSheet(null);
    const label = minutes ? formatDurationMinutes(minutes) : null;
    showToast(
      label
        ? `${subject}의 소요 시간을 ${label}${josa(label, '으로/로')} 설정했습니다.`
        : `${subject}의 소요 시간을 지웠습니다.`,
      { actionLabel: '실행 취소', onAction: () => restore(actions.update, snapshot) },
    );
    onCancel();
  };

  const batchPriority = (priority: Priority) => {
    if (!count) return;
    haptic.tap();
    const snapshot = snapshotFields(selected, ['priority']);
    for (const task of selected) actions.update(task.id, { priority });
    setSheet(null);
    if (changesAny(snapshot, { priority })) {
      showToast(`${subject}의 우선순위를 ‘${priorityLabel(priority)}’으로 바꿨습니다.`, {
        actionLabel: '실행 취소',
        onAction: () => restore(actions.update, snapshot),
      });
    }
    onCancel();
  };

  const batchMove = (projectId: string | null, sectionId: string | null, label: string) => {
    if (!movable.length) return;
    haptic.success();
    // A subtask stays under its parent (it has no list of its own), so only top-level tasks move.
    const snapshot = snapshotFields(movable, ['project_id', 'section_id']);
    for (const task of movable) actions.update(task.id, { project_id: projectId, section_id: sectionId });
    setSheet(null);
    const what = single ? subject : `할 일 ${movable.length}개`;
    showToast(`${what}${josa(what, '을/를')} ${label}${josa(label, '으로/로')} 옮겼습니다.`, {
      actionLabel: '실행 취소',
      onAction: () => restore(actions.update, snapshot),
    });
    onCancel();
  };

  const batchDelete = () => {
    if (!count) return;
    haptic.warning();
    const allOpen = queryClient.getQueryData<Task[]>(keys.tasks) ?? [];
    const { rootIds, hiddenIds } = deletePlan(selected, (id) => withDescendants(allOpen, id));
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
        ? (nested > 0 ? `하위 작업 ${nested}개와 함께 삭제했습니다.` : '삭제했습니다.')
        : `${count}개 삭제했습니다.`,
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
    if (!single) return;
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

  const runMore = (item: TaskMoreAction) => {
    item.run();
    // AI로 쪼개기 opens its sheet here, so the selection (and this bar) stays until that sheet closes.
    if (item.key === 'breakdown') return;
    setSheet(null);
    onCancel();
  };

  useKeyHandler(
    (event) => {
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
          else setSheet('schedule');
          return true;
        }
        if (matchesCombo(event, 'd')) {
          setSheet('duration');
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
        if (single && matchesCombo(event, '.')) {
          setSheet('more');
          return true;
        }
        if (matchesCombo(event, 'delete') || matchesCombo(event, 'backspace')) {
          batchDelete();
          return true;
        }
      }
      return false;
    },
    { priority: KEY_PRIORITY.screen + 10, enabled: sheet === null && !scheduling && !breakdown },
  );

  useKeyHandler(
    (event) => {
      if (matchesCombo(event, 'escape')) {
        setSheet(null);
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
          batchDuration(60);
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

  return (
    <>
      <View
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
          <Txt variant="smallStrong" tabular>{count}개 선택됨</Txt>
          <View style={{ flex: 1 }} />
          <Pressable accessibilityRole="button" hitSlop={8} onPress={onSelectAll}>
            <Txt variant="smallStrong" tone="muted">{everything ? '선택 해제' : '전체 선택'}</Txt>
          </Pressable>
          <Pressable accessibilityRole="button" hitSlop={8} onPress={onCancel} style={{ marginLeft: space.md }}>
            <Txt variant="smallStrong">닫기</Txt>
          </Pressable>
        </View>
        <View style={[styles.actions, { borderTopColor: colors.border, opacity: count ? 1 : 0.45 }]} pointerEvents={count ? 'auto' : 'none'}>
          {single ? (
            <>
              <BatchButton icon="play" label="집중" accessibilityLabel="집중 시작" onPress={focus} />
              <BatchButton icon="calendar" label="일정" accessibilityLabel="날짜·시간" onPress={() => setScheduling(single)} />
              <BatchButton icon="flag" label="우선순위" onPress={() => setSheet('priority')} />
              <BatchButton icon="folder" label="이동" disabled={!movable.length} onPress={() => setSheet('move')} />
              <BatchButton icon="more-horizontal" label="더보기" accessibilityLabel="더 많은 작업" onPress={() => setSheet('more')} />
              <BatchButton icon="trash-2" label="삭제" color={colors.danger} onPress={batchDelete} />
            </>
          ) : (
            <>
              <BatchButton icon="check-circle" label="완료" onPress={batchComplete} />
              <BatchButton icon="calendar" label="일정" onPress={() => setSheet('schedule')} />
              <BatchButton icon="clock" label="소요" accessibilityLabel="소요 시간" onPress={() => setSheet('duration')} />
              <BatchButton icon="flag" label="우선순위" onPress={() => setSheet('priority')} />
              <BatchButton icon="folder" label="이동" disabled={count > 0 && !movable.length} onPress={() => setSheet('move')} />
              <BatchButton icon="trash-2" label="삭제" color={colors.danger} onPress={batchDelete} />
            </>
          )}
        </View>
      </View>

      <Sheet visible={sheet === 'schedule'} onClose={() => setSheet(null)} title={`할 일 ${count}개 일정 변경`}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginBottom: space.md }}>
          <Chip icon="sun" label={`오늘 · ${weekdayName(now)}`} onPress={() => batchReschedule(now)} />
          <Chip icon="sunrise" label={`내일 · ${weekdayName(tomorrow)}`} onPress={() => batchReschedule(tomorrow)} />
          <Chip icon="coffee" label={weekendLabel} onPress={() => batchReschedule(weekend)} />
          <Chip icon="arrow-right" label={`다음 주 · ${weekdayName(monday)}`} onPress={() => batchReschedule(monday)} />
          <Chip icon="slash" label="날짜 없음" onPress={() => batchReschedule(null)} />
        </View>
        <MonthCalendar initial={now} today={now} onSelect={batchReschedule} />
      </Sheet>

      <Sheet visible={sheet === 'duration'} onClose={() => setSheet(null)} title={single ? '소요 시간' : `할 일 ${count}개 소요 시간 변경`}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          {batchDurationChoices.map((choice) => (
            <Chip
              key={choice.label}
              icon={choice.minutes === null ? 'slash' : 'clock'}
              label={choice.label}
              onPress={() => batchDuration(choice.minutes)}
              style={{ flexGrow: 1, justifyContent: 'center' }} />
          ))}
        </View>
      </Sheet>

      <Sheet visible={sheet === 'priority'} onClose={() => setSheet(null)} title={single ? '우선순위' : `할 일 ${count}개 우선순위 변경`}>
        <PriorityPicker layout="list" value={single?.priority ?? null} onChange={batchPriority} />
      </Sheet>

      <Sheet visible={sheet === 'move'} onClose={() => setSheet(null)} title={single ? '옮길 목록' : `옮길 목록 선택 (${movable.length}개)`}>
        <ScrollView style={{ maxHeight: 380 }}>
          <Row icon="inbox" label="미분류" onPress={() => batchMove(null, null, '미분류')} />
          {orderProjects(projects ?? [], projectMeta).map((project) => {
            const projSections = (sections ?? []).filter((s) => s.project_id === project.id).sort((a, b) => a.position - b.position);
            const meta = projectMeta[project.id];
            return (
              <View key={project.id}>
                <Row
                  leading={<Icon name={meta?.icon ?? 'hash'} size={20} color={listColor(meta?.color, isDark) ?? colors.textMuted} />}
                  label={project.name}
                  onPress={() => batchMove(project.id, null, '#' + project.name)} />
                {projSections.map((section) => (
                  <View key={section.id} style={{ paddingLeft: space.xl }}>
                    <Row
                      icon="bookmark" label={section.name}
                      onPress={() => batchMove(project.id, section.id, `#${project.name} · ${section.name}`)} />
                  </View>
                ))}
              </View>
            );
          })}
        </ScrollView>
      </Sheet>

      <Sheet visible={sheet === 'more' && !!single} onClose={() => setSheet(null)}>
        {single ? (
          <>
            <Txt variant="heading" numberOfLines={2} style={{ marginBottom: space.sm }}>{single.title}</Txt>
            <ScrollView style={{ maxHeight: 460 }}>
              <Row icon="check" label="완료" onPress={batchComplete} />
              <Row icon="maximize-2" label="자세히 보기" onPress={openDetail} />
              <Row
                icon="clock" label="소요 시간"
                detail={single.duration_minutes ? formatDurationMinutes(single.duration_minutes) : '없음'}
                onPress={() => {
                  setSheet(null);
                  deferFromSheet(() => setSheet('duration'));
                }} />
              <Divider style={{ marginVertical: space.xs }} />
              {more.map((item) => (
                <Row
                  key={item.key} icon={item.icon} label={item.label} onPress={() => runMore(item)}
                  trailing={item.active ? <Icon name="check" size={18} color={colors.accentText} /> : undefined} />
              ))}
            </ScrollView>
          </>
        ) : null}
      </Sheet>

      <ScheduleSheet
        task={scheduling}
        onClose={() => setScheduling(null)}
        onPick={(task, date, minutes, options) => {
          flow.reschedule(task, date, minutes, options);
          onCancel();
        }} />

      {breakdown ? (
        <AiBreakdownSheet
          task={breakdown} visible
          onClose={() => {
            setBreakdown(null);
            onCancel();
          }} />
      ) : null}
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
  topRow: {
    flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: 10,
  },
  actions: {
    flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8,
  },
  btn: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 3, paddingVertical: 4 },
});
