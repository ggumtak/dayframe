import { router } from 'expo-router';
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, type ScrollViewInstance, StyleSheet, View } from 'react-native';

import { AiIcon } from '@/components/AiIcon';
import { Button, Chip, Icon, Segmented, Sheet, Txt } from '@/components/ui';
import { useTaskActions } from '@/data/tasks';
import { AI_ROUTES } from '@/features/ai/routes';
import { KEY_PRIORITY, matchesCombo, useKeyHandler, useListCursor } from '@/features/keyboard';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useMinute } from '@/lib/clock';
import { deviceTimeZone, dueDate, dueMinutes, formatDate, formatDurationMinutes, formatTime, logicalToday, type PlainDate, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import { nextOccurrence, type Task } from '@/lib/shared';
import { type BalancedProposal, planBalancedReschedule, type SubtaskProgress, suggestForToday } from '@/lib/smart';
import { endUndo, showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

import { DeleteOverdueList, useOverduePlan } from './DeleteOverdueSheet';
import { OverdueDeleteActions } from './OverdueBar';
import { overdueDeleteCopy } from './overdueDeleteCopy';
import { placementClock, placementFits, redistributionDate } from './placement';
import { PriorityMark } from './PriorityMark';
import { deleteOverdue } from './taskRemoval';
import { planAutoTimeSlots } from './todayList';
import { usePlacementGuard } from './usePlacementGuard';
import { useTaskFlow } from './useTaskFlow';

const itemTaskId = (item: { task: Task }) => item.task.id;

const runAll = (undos: (() => void)[]) => () => {
  for (const undo of undos) undo();
};

interface PlanDaySheetProps {
  visible: boolean;
  onClose: () => void;
  overdue: Task[];
  allOpen: Task[];
  openRoots: Task[];
  subtaskProgress: Map<string, SubtaskProgress>;
  initialTab?: 'overdue' | 'suggest';
}

/**
 * 오늘 정리, the local daily planner: spreads 지난 일 over the coming days without overloading any of them, triages
 * each one in a tap, and suggests what to take on today. Every move is one toast with one undo, and the undo moves a
 * repeating task's occurrence back without touching its series.
 */
export function PlanDaySheet(props: PlanDaySheetProps) {
  // 지난 할 일 삭제 is a page of this sheet: Back returns to the plan, deleting closes both.
  const [picking, setPicking] = useState(false);
  const closing = useRef(false);
  useLayoutEffect(() => { closing.current = !props.visible; }, [props.visible, picking]);
  const leave = () => {
    closing.current = true;
    setPicking(false);
  };
  const close = () => {
    leave();
    props.onClose();
  };
  const pick = () => { if (!closing.current) setPicking(true); };
  return (
    <Sheet visible={props.visible} onClose={close} onBack={picking ? leave : undefined}
      title={picking ? overdueDeleteCopy.title : props.initialTab === 'overdue' && props.overdue.length ? '일정 분산' : '오늘 정리'}>
      {!props.visible ? null : picking ? <DeleteOverdueList overdue={props.overdue} open={props.allOpen} closing={closing} onClose={close} />
        : <PlanDaySheetInner {...props} closing={closing} onClose={close} onPickDelete={pick} />}
    </Sheet>
  );
}

function PlanDaySheetInner({
  visible, onClose, onPickDelete, closing, overdue: listed, allOpen, openRoots, subtaskProgress, initialTab,
}: PlanDaySheetProps & { onPickDelete: () => void; closing: RefObject<boolean> }) {
  const { colors } = useTheme();
  const flow = useTaskFlow();
  const actions = useTaskActions();
  const plan = useOverduePlan(listed, allOpen);
  const overdue = plan.tasks;
  const { dayStartHour, timeFormat } = usePersonalPrefs();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const nowMs = useMinute() * 60_000;
  const zone = deviceTimeZone();
  const nowInstant = useMemo(() => Temporal.Instant.fromEpochMilliseconds(nowMs), [nowMs]);
  const now = useMemo(() => logicalToday(zone, dayStartHour, nowInstant), [zone, dayStartHour, nowInstant]);
  const nowIso = now.toString();
  const nowMinutes = placementClock(now, zone, dayStartHour, nowInstant);
  const mayPlace = usePlacementGuard();

  const [tab, setTab] = useState<'overdue' | 'suggest'>(() => {
    const target = initialTab ?? (overdue.length > 0 ? 'overdue' : 'suggest');
    return target === 'overdue' && overdue.length === 0 ? 'suggest' : target;
  });
  const wasVisible = useRef(visible);

  useEffect(() => {
    if (visible && !wasVisible.current) {
      const target = initialTab ?? (overdue.length > 0 ? 'overdue' : 'suggest');
      setTab(target === 'overdue' && overdue.length === 0 ? 'suggest' : target);
    }
    wasVisible.current = visible;
  }, [visible, initialTab, overdue.length]);

  const freshProposals = useMemo(
    () => planBalancedReschedule(overdue, allOpen, now, nextOccurrence, { horizonDays: 7, dailyCap: 5 }),
    [overdue, allOpen, now],
  );
  // Hold the initial balanced plan while the sheet stays open so triaging one overdue task does not make the
  // remaining rows' proposed dates jump under the user's finger; refresh whenever the sheet reopens or the day turns.
  const [cachedPlan, setCachedPlan] = useState<{
    dayIso: string;
    entries: Map<string, { targetDate: PlainDate; reason: string; order: number }>;
  } | null>(null);
  const [planOpen, setPlanOpen] = useState(false);
  if (visible && (!planOpen || !cachedPlan || cachedPlan.dayIso !== nowIso)) {
    const entries = new Map<string, { targetDate: PlainDate; reason: string; order: number }>();
    freshProposals.forEach((proposal, index) => {
      entries.set(proposal.task.id, { targetDate: proposal.targetDate, reason: proposal.reason, order: index });
    });
    if (!planOpen) setPlanOpen(true);
    setCachedPlan({ dayIso: nowIso, entries });
  } else if (!visible && planOpen) {
    setPlanOpen(false);
  }

  const proposals = useMemo(() => {
    if (!cachedPlan || cachedPlan.dayIso !== nowIso) return freshProposals;
    const freshById = new Map(freshProposals.map((item) => [item.task.id, item]));
    const items: { proposal: BalancedProposal; order: number }[] = [];
    let fallbackOrder = cachedPlan.entries.size;
    for (const task of overdue) {
      const cached = cachedPlan.entries.get(task.id);
      if (cached) {
        items.push({ proposal: { task, targetDate: cached.targetDate, reason: cached.reason }, order: cached.order });
      } else {
        const fresh = freshById.get(task.id);
        if (fresh) items.push({ proposal: fresh, order: fallbackOrder++ });
      }
    }
    return items.sort((a, b) => a.order - b.order).map((item) => item.proposal);
  }, [cachedPlan, nowIso, freshProposals, overdue]);

  const balanced = useMemo(() => {
    const dates = new Map<string, PlainDate>();
    if (visible && tab === 'overdue') {
      for (const { task, targetDate } of proposals) {
        const date = redistributionDate(task, targetDate, dayStartHour, nowInstant);
        if (date && mayPlace(task, date)) dates.set(task.id, date);
      }
    }
    return dates;
  }, [visible, tab, proposals, dayStartHour, nowInstant, mayPlace]);

  const suggestions = useMemo(
    () => suggestForToday(openRoots, subtaskProgress, nowMs, 8, dayStartHour),
    [openRoots, subtaskProgress, nowMs, dayStartHour],
  );

  const { autoSlotPlan, plannedMinutes } = useMemo(() => {
    const allDayToday: Task[] = [];
    const timedBlocks: { start: number; duration: number }[] = [];
    let totalMinutes = 0;
    for (const task of openRoots) {
      const d = dueDate(task);
      if (!d || Temporal.PlainDate.compare(d, now) !== 0) continue;
      if (task.duration_minutes) totalMinutes += task.duration_minutes;
      // An all-day repeat cannot be timed for one day only (useTaskFlow.timeChangeScope): it stays all-day.
      if (task.all_day) {
        if (!task.recurrence_rule && mayPlace(task, now)) allDayToday.push(task);
      } else {
        const start = dueMinutes(task);
        if (start !== null) timedBlocks.push({ start, duration: task.duration_minutes ?? 30 });
      }
    }
    return {
      autoSlotPlan: nowMinutes === null ? [] : planAutoTimeSlots(allDayToday, timedBlocks, nowMinutes)
        .filter(item => placementFits(now, item.minutes, item.duration, item.task.timezone, dayStartHour, nowInstant)),
      plannedMinutes: totalMinutes,
    };
  }, [openRoots, now, nowMinutes, dayStartHour, nowInstant, mayPlace]);

  const openTask = (task: Task) => {
    haptic.tap();
    onClose();
    router.push({ pathname: '/task/[id]', params: { id: task.id } });
  };

  const rescheduleWithUndo = (task: Task, targetDate: PlainDate, label: string) => {
    haptic.tap();
    const undo = flow.reschedule(task, targetDate, undefined, { silent: true });
    showToast(`‘${task.title}’${josa(task.title, '을/를')} ${label}${josa(label, '으로/로')} 옮겼습니다.`, {
      actionLabel: '실행 취소',
      onAction: undo,
    });
  };

  const applyBalanced = () => {
    const eligible = proposals.flatMap(({ task }) => {
      const targetDate = balanced.get(task.id);
      return targetDate ? [{ task, targetDate }] : [];
    });
    if (!eligible.length) return;
    const instant = Temporal.Now.instant();
    if (eligible.some(({ task, targetDate }) => !mayPlace(task, targetDate)
      || !redistributionDate(task, targetDate, dayStartHour, instant)?.equals(targetDate))) {
      showToast('시간이나 시작 조건이 바뀌었어요. 다시 확인해 주세요.', { why: 'blocked' });
      return;
    }
    haptic.success();
    const undos = eligible.map((item) => flow.reschedule(item.task, item.targetDate, undefined, { silent: true }));
    showToast(`지난 할 일 ${eligible.length}개를 옮겼어요.`, {
      actionLabel: '실행 취소',
      onAction: runAll(undos),
    });
    onClose();
  };

  const applyAllToday = () => {
    if (!overdue.length) return;
    haptic.success();
    endUndo();
    const undo = flow.moveOverdueToday(overdue);
    showToast(`기한이 지난 할 일 ${overdue.length}개를 모두 오늘로 옮겼습니다.`, {
      actionLabel: '실행 취소',
      onAction: undo,
    });
    onClose();
  };

  const deleteAll = () => {
    if (closing.current) return;
    deleteOverdue(actions, plan, true);
    onClose();
  };

  const applyAutoSlots = () => {
    if (!autoSlotPlan.length) return;
    const instant = Temporal.Now.instant();
    if (placementClock(now, zone, dayStartHour, instant) === null || autoSlotPlan.some(item =>
      !mayPlace(item.task, now) || !placementFits(now, item.minutes, item.duration, item.task.timezone, dayStartHour, instant))) {
      showToast('시간이나 시작 조건이 바뀌었어요. 다시 확인해 주세요.', { why: 'blocked' });
      return;
    }
    haptic.success();
    const undos = autoSlotPlan.map((item) => flow.reschedule(item.task, now, item.minutes, { silent: true, occurrenceOnly: true }));
    showToast(`오늘 할 일 ${autoSlotPlan.length}개를 빈 시간에 배치했습니다.`, {
      actionLabel: '실행 취소',
      onAction: runAll(undos),
    });
    onClose();
  };

  const addSuggestionToToday = (task: Task) => {
    haptic.success();
    const undo = flow.reschedule(task, now, undefined, { silent: true });
    showToast(`‘${task.title}’${josa(task.title, '을/를')} 오늘로 옮겼습니다.`, {
      actionLabel: '실행 취소',
      onAction: undo,
    });
  };

  const tomorrow = now.add({ days: 1 });
  const nextMonday = now.add({ days: 8 - now.dayOfWeek });
  const activeTab = overdue.length === 0 ? 'suggest' : tab;
  const activeItems: readonly { task: Task }[] = activeTab === 'overdue' ? proposals : suggestions;
  const cursor = useListCursor(activeItems, itemTaskId, {
    enabled: visible,
    scrollRef,
    estimatedRowHeight: activeTab === 'overdue' ? 96 : 60,
  });

  useKeyHandler(
    (event) => {
      if (closing.current) return false;
      if (matchesCombo(event, 'escape')) {
        onClose();
        return true;
      }

      if (event.editing) return false;

      if (matchesCombo(event, 'tab')) {
        if (overdue.length > 0) {
          setTab((cur) => (cur === 'overdue' ? 'suggest' : 'overdue'));
        }
        return true;
      }

      if (matchesCombo(event, 'j') || matchesCombo(event, 'arrowdown')) {
        cursor.move(1);
        return true;
      }
      if (matchesCombo(event, 'k') || matchesCombo(event, 'arrowup')) {
        cursor.move(-1);
        return true;
      }

      if (activeTab === 'overdue') {
        if (matchesCombo(event, 'mod+enter') || matchesCombo(event, 'a')) {
          applyBalanced();
          return true;
        }
        if (matchesCombo(event, 'shift+t')) {
          applyAllToday();
          return true;
        }
        const item = cursor.focusedItem;
        if (item) {
          if (matchesCombo(event, 't')) {
            rescheduleWithUndo(item.task, now, '오늘');
            return true;
          }
          if (matchesCombo(event, 'w')) {
            rescheduleWithUndo(item.task, tomorrow, '내일');
            return true;
          }
          if (matchesCombo(event, 'x') || matchesCombo(event, 'space')) {
            haptic.success();
            flow.complete(item.task);
            return true;
          }
        }
      } else {
        const item = cursor.focusedItem;
        if (item && (matchesCombo(event, 'enter') || matchesCombo(event, 'space'))) {
          addSuggestionToToday(item.task);
          return true;
        }
      }

      return true;
    },
    { priority: KEY_PRIORITY.sheet, enabled: visible },
  );

  return (
    <>
      {plannedMinutes > 0 ? (
        <View style={[styles.plannedPill, { backgroundColor: colors.surfaceMuted }]}>
          <Icon name="clock" size={13} color={colors.textFaint} />
          <Txt variant="caption" tone="muted" tabular>{`예정 ${formatDurationMinutes(plannedMinutes)}`}</Txt>
        </View>
      ) : null}
      {overdue.length > 0 ? (
        <View style={{ marginBottom: space.md }}>
          <Segmented<'overdue' | 'suggest'>
            value={activeTab} onChange={setTab}
            options={[
              { value: 'overdue', label: `지난 일 ${overdue.length}`, icon: 'alert-circle' },
              { value: 'suggest', label: `추천 ${suggestions.length}`, icon: 'star' },
            ]} />
        </View>
      ) : null}

      <ScrollView ref={scrollRef} style={{ maxHeight: 460 }} contentContainerStyle={{ gap: space.md, paddingBottom: space.sm }}>
        {activeTab === 'overdue' ? (
          <>
            <View style={[styles.banner, { backgroundColor: colors.surfaceMuted }]}>
              <View style={styles.bannerHeader}>
                <Icon name="zap" size={14} color={colors.textMuted} />
                <Txt variant="smallStrong" style={{ flex: 1 }}>자동 분산</Txt>
              </View>
              <View style={styles.bannerActions}>
                <Button label={`${balanced.size}개 날짜 옮기기`} disabled={!balanced.size} onPress={applyBalanced} style={{ flexGrow: 1, minHeight: 44 }} />
                <Button label="모두 오늘로" kind="secondary" onPress={applyAllToday} style={{ flexGrow: 1, minHeight: 44 }} />
              </View>
            </View>

            {proposals.map(({ task }) => {
              const targetDate = balanced.get(task.id);
              const targetLabel = targetDate ? formatDate(targetDate, now) : '직접 선택';
              const showProposedChip = targetDate && Temporal.PlainDate.compare(targetDate, now) !== 0
                && Temporal.PlainDate.compare(targetDate, tomorrow) !== 0;
              const showNextMondayChip = !targetDate || !showProposedChip || Temporal.PlainDate.compare(targetDate, nextMonday) !== 0;
              return (
                <View
                  key={task.id}
                  style={[
                    styles.item,
                    { borderBottomColor: colors.border },
                    cursor.focusedId === task.id && { backgroundColor: colors.accentSoft, borderRadius: radius.sm },
                  ]}>
                  <Pressable
                    accessibilityRole="button" accessibilityLabel={task.title + ' 자세히 보기'}
                    onPress={() => openTask(task)}
                    style={({ pressed }) => [styles.itemHeader, { opacity: pressed ? 0.6 : 1 }]}>
                    <Txt variant="taskTitle" numberOfLines={1} style={{ flex: 1 }}>
                      <PriorityMark priority={task.priority} />
                      {task.title}
                    </Txt>
                    <Txt variant="smallStrong" tone={targetDate ? 'default' : 'muted'}>
                      → {targetLabel}
                    </Txt>
                  </Pressable>
                  <View style={styles.chipRow}>
                    <Chip
                      icon="sun" label="오늘"
                      onPress={() => rescheduleWithUndo(task, now, '오늘')} />
                    <Chip
                      icon="sunrise" label="내일"
                      onPress={() => rescheduleWithUndo(task, tomorrow, '내일')} />
                    {showProposedChip ? (
                      <Chip
                        icon="zap" label={targetLabel} tone="set"
                        onPress={() => rescheduleWithUndo(task, targetDate, targetLabel)} />
                    ) : null}
                    {showNextMondayChip ? (
                      <Chip
                        icon="arrow-right" label="다음 주"
                        onPress={() => rescheduleWithUndo(task, nextMonday, '다음 주')} />
                    ) : null}
                    <Chip
                      icon="inbox" label="날짜 없음"
                      onPress={() => {
                        haptic.tap();
                        flow.reschedule(task, null);
                      }} />
                    <Chip
                      icon="check" label="완료"
                      onPress={() => {
                        haptic.success();
                        flow.complete(task);
                      }} />
                  </View>
                </View>
              );
            })}
          </>
        ) : (
          <>
            {autoSlotPlan.length > 0 ? (
              <View style={[styles.banner, { backgroundColor: colors.surfaceMuted }]}>
                <View style={styles.bannerHeader}>
                  <Icon name="clock" size={14} color={colors.textMuted} />
                  <Txt variant="smallStrong" style={{ flex: 1 }}>빈 시간 배치</Txt>
                  <Txt variant="caption" tone="faint" tabular>{autoSlotPlan.length}개</Txt>
                </View>
                <View style={{ gap: 3 }}>
                  {autoSlotPlan.slice(0, 3).map((item) => (
                    <View key={item.task.id} style={styles.slotPreviewRow}>
                      <Txt variant="caption" tone="accent" tabular style={{ minWidth: 56 }}>
                        {formatTime(item.minutes, timeFormat)}
                      </Txt>
                      <Txt variant="caption" tone="muted" numberOfLines={1} style={{ flex: 1 }}>
                        {item.task.title}
                      </Txt>
                    </View>
                  ))}
                  {autoSlotPlan.length > 3 ? (
                    <Txt variant="caption" tone="faint" tabular>
                      +{autoSlotPlan.length - 3}
                    </Txt>
                  ) : null}
                </View>
                <Button label="자동 배치" icon="clock" onPress={applyAutoSlots} style={{ minHeight: 38, marginTop: 2 }} />
              </View>
            ) : null}

            {suggestions.length > 0 ? (
              <>
                {suggestions.map(({ task }) => {
                  const taskDate = dueDate(task);
                  const dateLabel = taskDate ? formatDate(taskDate, now) : null;
                  const progress = subtaskProgress.get(task.id);
                  const progressLabel = progress && progress.completed > 0
                    ? `${progress.completed}/${progress.total}`
                    : null;
                  const durationLabel = task.duration_minutes ? formatDurationMinutes(task.duration_minutes) : null;
                  const hasMeta = !!(dateLabel || progressLabel || durationLabel);
                  return (
                    <View
                      key={task.id}
                      style={[
                        styles.suggestRow,
                        { borderColor: colors.border },
                        cursor.focusedId === task.id && { backgroundColor: colors.accentSoft, borderRadius: radius.sm },
                      ]}>
                      <Pressable
                        accessibilityRole="button" accessibilityLabel={task.title + ' 자세히 보기'}
                        onPress={() => openTask(task)}
                        style={({ pressed }) => [styles.suggestLead, { opacity: pressed ? 0.6 : 1 }]}>
                        <Txt variant="taskTitle" numberOfLines={1}>
                          <PriorityMark priority={task.priority} />
                          {task.title}
                        </Txt>
                        {hasMeta ? (
                          <View style={styles.suggestMeta}>
                            {dateLabel ? (
                              <View style={styles.metaChip}>
                                <Icon name="calendar" size={11} color={colors.textFaint} />
                                <Txt variant="caption" tone="muted">{dateLabel}</Txt>
                              </View>
                            ) : null}
                            {durationLabel ? (
                              <View style={styles.metaChip}>
                                <Icon name="clock" size={11} color={colors.textFaint} />
                                <Txt variant="caption" tone="muted" tabular>{durationLabel}</Txt>
                              </View>
                            ) : null}
                            {progressLabel ? (
                              <View style={styles.metaChip}>
                                <Icon name="check-square" size={11} color={colors.textFaint} />
                                <Txt variant="caption" tone="muted" tabular>{progressLabel}</Txt>
                              </View>
                            ) : null}
                          </View>
                        ) : null}
                      </Pressable>
                      <Pressable
                        accessibilityRole="button" accessibilityLabel={task.title + ' 오늘로 옮기기'}
                        onPress={() => addSuggestionToToday(task)}
                        style={({ pressed }) => [styles.addPill, { backgroundColor: colors.surfaceMuted, opacity: pressed ? 0.6 : 1 }]}>
                        <Icon name="plus" size={14} color={colors.textMuted} />
                        <Txt variant="smallStrong">오늘</Txt>
                      </Pressable>
                    </View>
                  );
                })}
              </>
            ) : autoSlotPlan.length === 0 ? (
              <View style={styles.emptySuggest}>
                <Icon name="check-circle" size={24} color={colors.textFaint} />
                <Txt variant="bodyStrong">추천 할 일 없음</Txt>
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
      {activeTab === 'overdue' ? (
        <OverdueDeleteActions count={overdue.length} onDeleteAll={deleteAll} onPick={onPickDelete} style={{ marginTop: space.md }} />
      ) : null}
      <Button
        label="AI 하루 계획" leading={<AiIcon size={16} color={colors.text} />} kind="secondary" style={{ marginTop: activeTab === 'overdue' ? space.md : space.sm }}
        onPress={() => {
          onClose();
          router.push(AI_ROUTES.plan);
        }} />
    </>
  );
}

const styles = StyleSheet.create({
  plannedPill: {
    flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start',
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill, marginBottom: space.sm,
  },
  banner: { borderRadius: radius.md, padding: space.md, gap: space.sm },
  bannerHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  bannerActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  slotPreviewRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  item: { borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: space.xs, paddingTop: space.xs, paddingBottom: space.md, gap: space.sm },
  itemHeader: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  suggestRow: {
    flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.xs, paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  suggestLead: { flex: 1, gap: 3 },
  suggestMeta: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  metaChip: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  emptySuggest: { paddingVertical: space.xl, alignItems: 'center', gap: space.sm },
  addPill: {
    flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, height: 34, borderRadius: radius.pill,
  },
});
