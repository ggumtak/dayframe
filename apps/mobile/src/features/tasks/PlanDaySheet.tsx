import { router } from 'expo-router';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, type ScrollViewInstance, StyleSheet, useWindowDimensions, View } from 'react-native';

import { AiIcon } from '@/components/AiIcon';
import { Checkbox } from '@/components/Checkbox';
import { Button, Chip, Icon, Segmented, Sheet, Txt } from '@/components/ui';
import { AI_ROUTES } from '@/features/ai/routes';
import { KEY_PRIORITY, matchesCombo, useKeyHandler, useListCursor } from '@/features/keyboard';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useMinute } from '@/lib/clock';
import { deviceTimeZone, dueDate, dueMinutes, formatDate, formatDurationMinutes, formatTime, logicalToday, type PlainDate, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import { nextOccurrence, type Task } from '@/lib/shared';
import { type BalancedProposal, planBalancedReschedule, type SubtaskProgress, suggestForToday } from '@/lib/smart';
import { showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

import { useOverdueDelete } from './DeleteOverdueSheet';
import { OverdueDeleteActions } from './OverdueBar';
import { placementClock, placementFits, redistributionDate } from './placement';
import { PriorityMark } from './PriorityMark';
import { planAutoTimeSlots } from './todayList';
import { usePlacementGuard } from './usePlacementGuard';
import { useTaskSelectionContext } from './useTaskSelection';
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
 * 오늘 정리, the local daily planner: spreads 지난 일 over the coming days without overloading any of them, shows the
 * day it proposes for each one (that day opens the others), and suggests what to take on today. Every move is one toast
 * with one undo, and the undo moves a repeating task's occurrence back without touching its series.
 */
export function PlanDaySheet(props: PlanDaySheetProps) {
  const selecting = !!useTaskSelectionContext()?.selecting;
  const { deleteAll, pick, layer } = useOverdueDelete(props.overdue, props.visible && !selecting);
  const deletes = selecting ? null : (
    <OverdueDeleteActions count={props.overdue.length} onPick={pick} style={{ marginTop: space.md, marginBottom: space.xs }}
      onDeleteAll={() => { deleteAll(); props.onClose(); }} />
  );
  return (
    <>
      <Sheet visible={props.visible} onClose={props.onClose}
        title={props.initialTab === 'overdue' && props.overdue.length ? '여러 날로 나누기' : '오늘 정리'}>
        {props.visible ? <PlanDaySheetInner {...props} deletes={deletes} /> : null}
      </Sheet>
      {layer}
    </>
  );
}

function PlanDaySheetInner({
  visible, onClose, overdue, allOpen, openRoots, subtaskProgress, initialTab, deletes,
}: PlanDaySheetProps & { deletes: ReactNode }) {
  const { colors } = useTheme();
  const flow = useTaskFlow();
  const { dayStartHour, timeFormat } = usePersonalPrefs();
  const { width, height, fontScale } = useWindowDimensions();
  // Large text on a small screen: the day goes under the title.
  const narrow = width / Math.max(1, fontScale) < 260;
  // Half of a split screen: only the two that delete stay below the list, or no task would be left in view.
  const short = height < 480 || height / fontScale < 330;
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [choosing, setChoosing] = useState<string | null>(null);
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
    showToast(`‘${task.title}’${josa(task.title, '을/를')} ${label}${josa(label, '으로/로')} 옮겼어요.`, {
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
      showToast('시간이나 먼저 끝낼 일이 바뀌었어요. 다시 확인해 주세요.', { why: 'blocked' });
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
    const undo = flow.moveOverdueToday(overdue);
    showToast(`지난 할 일 ${overdue.length}개를 모두 오늘로 옮겼어요.`, {
      actionLabel: '실행 취소',
      onAction: undo,
    });
    onClose();
  };

  const applyAutoSlots = () => {
    if (!autoSlotPlan.length) return;
    const instant = Temporal.Now.instant();
    if (placementClock(now, zone, dayStartHour, instant) === null || autoSlotPlan.some(item =>
      !mayPlace(item.task, now) || !placementFits(now, item.minutes, item.duration, item.task.timezone, dayStartHour, instant))) {
      showToast('시간이나 먼저 끝낼 일이 바뀌었어요. 다시 확인해 주세요.', { why: 'blocked' });
      return;
    }
    haptic.success();
    const undos = autoSlotPlan.map((item) => flow.reschedule(item.task, now, item.minutes, { silent: true, occurrenceOnly: true }));
    showToast(`오늘 할 일 ${autoSlotPlan.length}개를 빈 시간에 넣었어요.`, {
      actionLabel: '실행 취소',
      onAction: runAll(undos),
    });
    onClose();
  };

  const addSuggestionToToday = (task: Task) => {
    haptic.success();
    const undo = flow.reschedule(task, now, undefined, { silent: true });
    showToast(`‘${task.title}’${josa(task.title, '을/를')} 오늘로 옮겼어요.`, {
      actionLabel: '실행 취소',
      onAction: undo,
    });
  };

  const moveLabel = `${balanced.size}개 나눠 옮기기`;
  const tomorrow = now.add({ days: 1 });
  const nextMonday = now.add({ days: 8 - now.dayOfWeek });
  const activeTab = overdue.length === 0 ? 'suggest' : tab;
  const activeItems: readonly { task: Task }[] = activeTab === 'overdue' ? proposals : suggestions;
  const cursor = useListCursor(activeItems, itemTaskId, { enabled: visible });
  // The real places of the rows: they grow with the text and with the days of the open one, and x completes the row
  // the cursor is on, which must be in view.
  const rowTops = useRef(new Map<string, number>());
  const focusedId = cursor.focusedId;
  useEffect(() => {
    const top = focusedId === null ? undefined : rowTops.current.get(focusedId);
    if (top !== undefined) scrollRef.current?.scrollTo({ y: Math.max(0, top - space.xl), animated: true });
  }, [focusedId, activeTab]);

  useKeyHandler(
    (event) => {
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

  const tabs = overdue.length > 0 ? (
    <View style={{ marginBottom: space.md }}>
      <Segmented<'overdue' | 'suggest'>
        value={activeTab} onChange={setTab}
        options={[
          { value: 'overdue', label: `지난 일 ${overdue.length}` },
          { value: 'suggest', label: `추천 ${suggestions.length}` },
        ]} />
    </View>
  ) : null;
  const moves = (
    <View style={styles.move}>
      <Half beside="모두 오늘로">
        <Button label={moveLabel} disabled={!balanced.size} onPress={applyBalanced} style={styles.action} />
      </Half>
      <Half beside={moveLabel}>
        <Button label="모두 오늘로" kind="secondary" onPress={applyAllToday} style={styles.action} />
      </Half>
    </View>
  );

  return (
    <>
      {short ? null : tabs}

      <ScrollView ref={scrollRef} style={styles.scroll} contentContainerStyle={activeTab === 'suggest' && styles.suggestList}>
        {short ? tabs : null}
        {activeTab === 'overdue' ? (
          <>
            {short ? moves : null}
            {proposals.map(({ task }, index) => {
              const targetDate = balanced.get(task.id);
              const targetLabel = targetDate ? formatDate(targetDate, now) : '직접 선택';
              const open = choosing === task.id;
              const choices: { label: string; date: PlainDate | null }[] = [
                { label: '오늘', date: now }, { label: '내일', date: tomorrow }, { label: '다음 주', date: nextMonday }, { label: '날짜 없음', date: null },
              ];
              if (targetDate && !choices.some(({ date }) => date?.equals(targetDate))) choices.splice(2, 0, { label: targetLabel, date: targetDate });
              const perLine = narrow ? 2 : choices.length > 4 ? 3 : 4;
              return (
                <View
                  key={task.id}
                  onLayout={(event) => { rowTops.current.set(task.id, event.nativeEvent.layout.y); }}
                  style={[
                    index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
                    cursor.focusedId === task.id && { backgroundColor: colors.accentSoft, borderRadius: radius.sm },
                  ]}>
                  <View style={styles.item}>
                    <Checkbox checked={false} size={20} priority={task.priority} label={task.title + ' 완료'} hitSlop={12}
                      onPress={() => {
                        haptic.success();
                        flow.complete(task);
                      }} />
                    <View style={narrow ? styles.itemStacked : styles.itemLine}>
                      <Pressable
                        accessibilityRole="button" accessibilityLabel={task.title + ' 자세히 보기'}
                        onPress={() => openTask(task)}
                        style={({ pressed }) => [styles.itemTitle, !narrow && { flex: 1 }, { opacity: pressed ? 0.6 : 1 }]}>
                        <Txt variant="taskTitle" numberOfLines={2}>
                          <PriorityMark priority={task.priority} />
                          {task.title}
                        </Txt>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button" accessibilityState={{ expanded: open }}
                        accessibilityLabel={targetDate ? `${task.title}, ${targetLabel} 추천, 다른 날짜 선택` : `${task.title}, 날짜 직접 선택`}
                        onPress={() => {
                          haptic.tap();
                          setChoosing(open ? null : task.id);
                        }}
                        style={({ pressed }) => [styles.itemDay, { opacity: pressed ? 0.6 : 1 }]}>
                        <Txt variant="smallStrong" tone={targetDate ? 'accent' : 'muted'}>{targetLabel}</Txt>
                        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textFaint} />
                      </Pressable>
                    </View>
                  </View>
                  {open ? (
                    <View style={styles.choices}>
                      {Array.from({ length: Math.ceil(choices.length / perLine) }, (_, line) => (
                        <View key={line} style={styles.choiceLine}>
                          {choices.slice(line * perLine, (line + 1) * perLine).map(({ label, date }) => (
                            <Chip key={label} label={label} selected={!!date && !!targetDate?.equals(date)} style={styles.choice}
                              onPress={() => {
                                if (date) {
                                  rescheduleWithUndo(task, date, label);
                                  return;
                                }
                                haptic.tap();
                                flow.reschedule(task, null);
                              }} />
                          ))}
                        </View>
                      ))}
                    </View>
                  ) : null}
                </View>
              );
            })}
          </>
        ) : (
          <>
            {plannedMinutes > 0 ? (
              <Txt variant="small" tone="muted" tabular>{`오늘 예정 ${formatDurationMinutes(plannedMinutes)}`}</Txt>
            ) : null}
            {autoSlotPlan.length > 0 ? (
              <View style={[styles.banner, { backgroundColor: colors.surfaceMuted }]}>
                <View style={styles.bannerHeader}>
                  <Txt variant="smallStrong" style={{ flex: 1 }}>빈 시간에 넣기</Txt>
                  <Txt variant="small" tone="faint" tabular>{autoSlotPlan.length}개</Txt>
                </View>
                <View style={{ gap: 3 }}>
                  {autoSlotPlan.slice(0, 3).map((item) => (
                    <View key={item.task.id} style={styles.slotPreviewRow}>
                      <Txt variant="small" tone="muted" tabular style={{ minWidth: 68 }}>
                        {formatTime(item.minutes, timeFormat)}
                      </Txt>
                      <Txt variant="small" numberOfLines={1} style={{ flex: 1 }}>
                        {item.task.title}
                      </Txt>
                    </View>
                  ))}
                  {autoSlotPlan.length > 3 ? (
                    <Txt variant="small" tone="faint" tabular>
                      +{autoSlotPlan.length - 3}
                    </Txt>
                  ) : null}
                </View>
                <Button label="자동으로 넣기" onPress={applyAutoSlots} style={[styles.action, { marginTop: space.xs }]} />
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
                  const meta = [dateLabel, durationLabel, progressLabel].filter(Boolean).join(' · ');
                  return (
                    <View
                      key={task.id}
                      onLayout={(event) => { rowTops.current.set(task.id, event.nativeEvent.layout.y); }}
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
                        {meta ? <Txt variant="small" tone="muted" tabular>{meta}</Txt> : null}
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
                <Txt variant="bodyStrong">추천 할 일이 없어요.</Txt>
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
      {activeTab === 'overdue' ? (
        <>
          {short ? null : moves}
          {deletes}
        </>
      ) : (
        <Button
          label="AI 하루 계획" leading={<AiIcon size={16} color={colors.text} />} kind="secondary" style={[styles.action, { marginTop: space.md }]}
          onPress={() => {
            onClose();
            router.push(AI_ROUTES.plan);
          }} />
      )}
    </>
  );
}

/** As wide as the longer of the two labels, so both halves stay equal and go under each other together (`OverdueBar`). */
function Half({ beside, children }: { beside: string; children: ReactNode }) {
  return (
    <View style={styles.half}>
      {children}
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.beside}><Txt variant="bodyStrong">{beside}</Txt></View>
    </View>
  );
}

const styles = StyleSheet.create({
  // It gives way to the buttons below, which are always in view.
  scroll: { maxHeight: 460, flexShrink: 1 },
  suggestList: { gap: space.md, paddingBottom: space.sm },
  banner: { borderRadius: radius.md, padding: space.md, gap: space.sm },
  bannerHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  slotPreviewRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  item: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56, paddingHorizontal: space.xs },
  itemLine: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  itemStacked: { flex: 1, minWidth: 0, paddingVertical: space.xs },
  itemTitle: { minHeight: 48, justifyContent: 'center' },
  itemDay: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 48, paddingLeft: space.xs },
  choices: { gap: space.sm, paddingHorizontal: space.xs, paddingBottom: space.md },
  choiceLine: { flexDirection: 'row', gap: space.sm },
  choice: { flex: 1, minHeight: 44, justifyContent: 'center', paddingHorizontal: space.xs, borderRadius: radius.md },
  // The same shape as 선택 삭제 and 모두 삭제 below, so the four stand in one grid.
  move: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md, marginTop: space.md },
  half: { flexGrow: 1 },
  beside: { height: 0, overflow: 'hidden', opacity: 0, paddingHorizontal: space.sm },
  action: { minHeight: 52, borderRadius: radius.md, paddingHorizontal: space.sm },
  suggestRow: {
    flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.xs, paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  suggestLead: { flex: 1, gap: 2, minHeight: 44, justifyContent: 'center' },
  emptySuggest: { paddingVertical: space.xl, alignItems: 'center', gap: space.sm },
  addPill: {
    flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, minHeight: 44, borderRadius: radius.md,
  },
});
