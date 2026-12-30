import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, type ScrollViewInstance, StyleSheet, View } from 'react-native';
import { RefreshControl, ScrollView } from 'react-native-gesture-handler';

import { QuadrantIcon } from '@/components/QuadrantIcon';
import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { Chip, Icon, IconButton, Txt } from '@/components/ui';
import { type HardwareKeyEvent, matchesCombo, useListCursor, useTaskShortcuts } from '@/features/keyboard';
import { FAB_CLEARANCE, useQuickAdd } from '@/features/quick-add/QuickAdd';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { SelectionBatchBar } from '@/features/tasks/BatchBar';
import { useBatchBarSpace } from '@/features/tasks/batchBarSpace';
import { TaskListSheets, TaskRows, useTaskListModel } from '@/features/tasks/TaskList';
import { type TaskSelection, TaskSelectionContext, useTaskSelection } from '@/features/tasks/useTaskSelection';
import { onBack } from '@/lib/back';
import { useMinute } from '@/lib/clock';
import { deviceTimeZone, dueDate, logicalToday, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { usePersistentState } from '@/lib/persist';
import type { Task } from '@/lib/shared';
import { bySmartRank, classifyEisenhower, type EisenhowerQuadrant, type SubtaskProgress } from '@/lib/smart';
import { CARD_GAP, CARD_INSET, quadrantTone, radius, space, useTheme } from '@/theme';

type MatrixScope = 'near' | 'all';
const isMatrixScope = (value: string): value is MatrixScope => value === 'near' || value === 'all';
const QUADRANT_KEYS: readonly EisenhowerQuadrant[] = ['q1', 'q2', 'q3', 'q4'];
const taskId = (task: Task) => task.id;
/** Rows a quadrant card shows in the 2×2 grid; the rest are one tap away in the enlarged quadrant. */
const CARD_ROWS = 4;

interface QuadrantMeta {
  key: EisenhowerQuadrant;
  /** One word on screen (DESIGN.md rule 15); the icon's filled cell shows where the quadrant sits. */
  title: string;
  /** What screen readers hear: the word plus what puts a task there. */
  a11y: string;
  quickAddText: string;
  dueToday: boolean;
}

const QUADRANTS: QuadrantMeta[] = [
  { key: 'q1', title: '먼저', a11y: '먼저 (중요하고 오늘까지)', quickAddText: '오늘 p1 ', dueToday: true },
  { key: 'q2', title: '계획', a11y: '계획 (중요, 여유 있음)', quickAddText: 'p2 ', dueToday: false },
  { key: 'q3', title: '오늘', a11y: '오늘 (오늘까지)', quickAddText: '오늘 ', dueToday: true },
  { key: 'q4', title: '나중에', a11y: '나중에', quickAddText: '', dueToday: false },
];

/**
 * The Eisenhower matrix: every open root task in 4 quadrants, drawn as a 2×2 grid of cards in the priority colours
 * (먼저 = 높음 red, 계획 = 중간 amber, 오늘 = 낮음 blue, 나중에 = its own green; src/theme/tokens.ts `quadrantTone`). A card
 * shows its first rows; its header opens the quadrant on its own, full width, with a back button (Android back and Esc
 * too). Rows keep everything a task row does: tap, check, swipe, long press into multi-select with the batch bar.
 */
export function EisenhowerView({
  roots, subtaskProgress, refreshing, onRefresh, keyboardActive = false, selection: externalSelection,
}: {
  roots: Task[];
  subtaskProgress: Map<string, SubtaskProgress>;
  refreshing: boolean;
  onRefresh: () => void;
  keyboardActive?: boolean;
  /** Shared multi-select state from the host screen (so its ⋯ menu can toggle selection in matrix view). */
  selection?: TaskSelection;
}) {
  const batchBarSpace = useBatchBarSpace();
  const { colors } = useTheme();
  const quickAdd = useQuickAdd();
  const { dayStartHour } = usePersonalPrefs();
  const { model, sheets } = useTaskListModel();
  // Long press on a task or ⋯ → 여러 개 선택: multi-select within the matrix (Android back, a view switch or leaving the tab end it).
  const ownSelection = useTaskSelection();
  const selection = externalSelection ?? ownSelection;
  const { clear: clearSelection } = selection;
  const nowMs = useMinute() * 60_000;
  const [scope, setScope] = usePersistentState<MatrixScope>('dayframe-matrix-scope', 'near', isMatrixScope);
  // The quadrant opened on its own, or null for the grid. Not persisted: the matrix always opens as the grid.
  const [enlarged, setEnlarged] = useState<EisenhowerQuadrant | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);

  const changeScope = useCallback((next: MatrixScope) => {
    clearSelection();
    setScope(next);
  }, [clearSelection, setScope]);

  const scopedRoots = useMemo(() => {
    if (scope === 'all') return roots;
    const tz = deviceTimeZone();
    const todayRef = logicalToday(tz, dayStartHour, Temporal.Instant.fromEpochMilliseconds(nowMs));
    return roots.filter((task) => {
      if (task.priority <= 2 && !task.due_at) return true;
      const d = dueDate(task);
      if (!d) return false;
      const delta = todayRef.until(d).days;
      return delta <= 7;
    });
  }, [roots, scope, nowMs, dayStartHour]);

  const grouped = useMemo(() => {
    const map: Record<EisenhowerQuadrant, Task[]> = { q1: [], q2: [], q3: [], q4: [] };
    for (const task of scopedRoots) {
      map[classifyEisenhower(task, nowMs, dayStartHour)].push(task);
    }
    for (const key of QUADRANT_KEYS) {
      map[key].sort((a, b) => bySmartRank(a, b, { nowMs, subtaskProgress, dayStartHour }));
    }
    return map;
  }, [scopedRoots, subtaskProgress, nowMs, dayStartHour]);

  // Visible rows on screen in reading order (keyboard cursor follows only rendered rows).
  const visibleTasks = useMemo(
    () => (enlarged ? grouped[enlarged] : QUADRANTS.flatMap((q) => grouped[q.key].slice(0, CARD_ROWS))),
    [enlarged, grouped],
  );

  // All tasks in the current matrix view so BatchBar's 전체 선택 never skips rows beyond CARD_ROWS.
  const allScopedTasks = useMemo(
    () => (enlarged ? grouped[enlarged] : QUADRANTS.flatMap((q) => grouped[q.key])),
    [enlarged, grouped],
  );

  const enlarge = useCallback((key: EisenhowerQuadrant) => {
    haptic.tap();
    clearSelection();
    setEnlarged(key);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [clearSelection]);
  const backToGrid = useCallback(() => {
    haptic.tap();
    clearSelection();
    setEnlarged(null);
  }, [clearSelection]);

  // Android back clears an active selection first (via useTaskSelection), then leaves the enlarged quadrant.
  useFocusEffect(useCallback(() => {
    if (!enlarged || selection.selecting) return undefined;
    return onBack(() => {
      setEnlarged(null);
      return true;
    });
  }, [enlarged, selection.selecting]));

  const cursor = useListCursor(visibleTasks, taskId, {
    enabled: keyboardActive,
    scrollRef,
    estimatedRowHeight: 64,
  });

  const handleAddSubtask = useCallback((task: Task) => {
    quickAdd.open({ parentTaskId: task.id });
  }, [quickAdd]);
  const addTo = useCallback((meta: QuadrantMeta) => {
    // Undated Q4 tasks are filtered out in 'near' (이번 주) scope, so reveal 'all' before opening QuickAdd.
    if (meta.key === 'q4' && scope === 'near') {
      changeScope('all');
    }
    quickAdd.open({ initialText: meta.quickAddText, dueToday: meta.dueToday });
  }, [quickAdd, scope, changeScope]);

  const handleBeforeKey = useCallback((event: HardwareKeyEvent): boolean => {
    if (event.editing || event.modal) return false;
    if (enlarged && !selection.selecting && matchesCombo(event, 'escape')) {
      if (!event.repeat) backToGrid();
      return true;
    }
    if (matchesCombo(event, 'shift+a')) {
      if (!event.repeat) {
        haptic.tap();
        changeScope(scope === 'near' ? 'all' : 'near');
      }
      return true;
    }
    return false;
  }, [enlarged, scope, selection.selecting, backToGrid, changeScope]);

  useTaskShortcuts(cursor, {
    enabled: keyboardActive && !sheets.scheduling && !sheets.menu,
    selecting: selection.selecting,
    onToggleSelect: selection.toggle,
    onStartSelect: selection.start,
    onSchedule: sheets.setScheduling,
    onOpenMenu: sheets.setMenu,
    onAddSubtask: handleAddSubtask,
    onBefore: handleBeforeKey,
  });

  return (
    <TaskSelectionContext.Provider value={selection}>
      <ScreenKeyboardAvoid scroll={scrollRef}><ScrollView
        ref={scrollRef}
        contentContainerStyle={{ paddingTop: space.xs, paddingBottom: selection.selecting ? batchBarSpace : FAB_CLEARANCE }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} colors={[colors.accent]} />}>
        <View style={styles.scopeRow}>
          <Chip
            label="이번 주" accessibilityLabel="이번 주 할 일만 보기" selected={scope === 'near'}
            onPress={() => changeScope('near')} />
          <Chip
            label="전체" accessibilityLabel="전체 할 일 보기" selected={scope === 'all'}
            onPress={() => changeScope('all')} />
        </View>

        {enlarged ? (() => {
          const meta = QUADRANTS.find((q) => q.key === enlarged)!;
          const tone = quadrantTone(colors, meta.key);
          const items = grouped[meta.key];
          return (
            <View style={[styles.enlarged, { backgroundColor: colors.surface, borderColor: colors.border }, items.length > 0 && styles.cardBottomPad]}>
              <View style={[styles.cardHead, { backgroundColor: tone.soft }]}>
                <IconButton name="arrow-left" label="우선순위표로 돌아가기" size={20} color={tone.text} onPress={backToGrid} />
                <View style={styles.cardTitle} accessible accessibilityRole="header" accessibilityLabel={`${meta.a11y} ${items.length}개`}>
                  <QuadrantIcon quadrant={meta.key} color={tone.mark} />
                  <Txt variant="bodyStrong" style={[styles.headTitle, { color: tone.text }]}>{meta.title}</Txt>
                  <Txt variant="small" tone="muted" tabular>{items.length}</Txt>
                </View>
                <AddButton meta={meta} color={tone.text} onAdd={addTo} />
              </View>
              {items.length ? (
                <TaskRows model={model} tasks={items} focusedTaskId={cursor.focusedId} onSurface />
              ) : (
                <Txt variant="small" tone="faint" style={styles.empty}>할 일이 없어요.</Txt>
              )}
            </View>
          );
        })() : (
          <View style={styles.grid}>
            {[QUADRANTS.slice(0, 2), QUADRANTS.slice(2)].map((pair) => (
              <View key={pair[0].key} style={styles.gridRow}>
                {pair.map((meta) => {
                  const tone = quadrantTone(colors, meta.key);
                  const items = grouped[meta.key];
                  const shown = items.slice(0, CARD_ROWS);
                  const more = items.length - shown.length;
                  return (
                    <View
                      key={meta.key}
                      style={[
                        styles.card,
                        { backgroundColor: colors.surface, borderColor: colors.border },
                        shown.length > 0 && more === 0 && styles.cardBottomPad,
                      ]}>
                      <View style={[styles.cardHead, { backgroundColor: tone.soft }]}>
                        <Pressable
                          accessibilityRole="button" accessibilityLabel={`${meta.a11y} ${items.length}개, 크게 보기`}
                          onPress={() => enlarge(meta.key)}
                          style={({ pressed }) => [styles.cardTitle, styles.cardTitlePad, { opacity: pressed ? 0.6 : 1 }]}>
                          <QuadrantIcon quadrant={meta.key} size={16} color={tone.mark} />
                          <Txt variant="bodyStrong" numberOfLines={1} style={[styles.headTitle, { color: tone.text, flexShrink: 1 }]}>{meta.title}</Txt>
                          <Txt variant="small" tone="muted" tabular>{items.length}</Txt>
                        </Pressable>
                        <AddButton meta={meta} color={tone.text} onAdd={addTo} />
                      </View>
                      {shown.length ? (
                        <TaskRows model={model} tasks={shown} focusedTaskId={cursor.focusedId} onSurface hideProject variant="matrix" />
                      ) : (
                        <Txt variant="small" tone="faint" style={styles.empty}>할 일이 없어요.</Txt>
                      )}
                      {more > 0 ? (
                        <Pressable
                          accessibilityRole="button" accessibilityLabel={`${meta.a11y} 나머지 ${more}개 보기`}
                          onPress={() => enlarge(meta.key)}
                          style={({ pressed }) => [styles.more, { borderTopColor: colors.border, opacity: pressed ? 0.6 : 1 }]}>
                          <Txt variant="smallStrong" style={{ color: tone.text }} tabular>{`+${more}개 더`}</Txt>
                          <Icon name="chevron-right" size={14} color={tone.text} />
                        </Pressable>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            ))}
          </View>
        )}
      </ScrollView></ScreenKeyboardAvoid>
      <SelectionBatchBar selection={selection} inView={allScopedTasks} />
      <TaskListSheets sheets={sheets} />
    </TaskSelectionContext.Provider>
  );
}

function AddButton({ meta, color, onAdd }: { meta: QuadrantMeta; color: string; onAdd: (meta: QuadrantMeta) => void }) {
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={meta.title + ' 칸에 할 일 추가'} hitSlop={10}
      onPress={() => onAdd(meta)}
      style={({ pressed }) => [styles.addBtn, { opacity: pressed ? 0.6 : 1 }]}>
      <Icon name="plus" size={17} color={color} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  scopeRow: { flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, paddingBottom: space.sm },
  grid: { paddingHorizontal: CARD_INSET, gap: CARD_GAP },
  gridRow: { flexDirection: 'row', gap: CARD_GAP },
  card: { flex: 1, minWidth: 0, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth },
  cardBottomPad: { paddingBottom: 6 },
  enlarged: { marginHorizontal: CARD_INSET, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth },
  cardHead: {
    flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: 44, paddingRight: 4,
    borderTopLeftRadius: radius.card, borderTopRightRadius: radius.card,
  },
  cardTitle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 },
  cardTitlePad: { paddingLeft: space.md },
  headTitle: { fontWeight: '700' },
  addBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  empty: { paddingHorizontal: space.md, paddingVertical: space.lg, textAlign: 'center' },
  more: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2, minHeight: 40, borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomLeftRadius: radius.card, borderBottomRightRadius: radius.card,
  },
});
