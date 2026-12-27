import { router, useFocusEffect } from 'expo-router';
import { memo, useCallback, useMemo, useState } from 'react';
import { Pressable, type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native';
import Animated, { FadeIn, FadeOut, LayoutAnimationConfig } from 'react-native-reanimated';

import { Icon, SectionCard, Txt } from '@/components/ui';
import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { type DoneToday as Done, useTaskActions, useTaskIndex } from '@/data/tasks';
import { writePreference } from '@/features/settings/accountPreferences';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { onBack } from '@/lib/back';
import { deviceTimeZone, formatTime, sameInstant, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import { usePersistentState } from '@/lib/persist';
import type { Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { radius, space, useMotion, useTheme } from '@/theme';

import { CompletedInspectSheet } from './CompletedInspectSheet';
import { type CompletedEntry, completedEntryKey, CompletedTaskRow, useCompletedEntryActions } from './CompletedTaskRow';
import { type GroupedDoneItem, groupDoneToday, subtasksCompletedWithParent } from './doneGrouping';
import { useTaskFlow } from './useTaskFlow';

type Fold = 'open' | 'closed';
const isFold = (value: string): value is Fold => value === 'open' || value === 'closed';
const FOLD_KEY = 'dayframe-today-done';
/** Unfolds the section, wherever it is (하루 한눈에 leads to it). */
export const openDoneToday = () => { void writePreference(FOLD_KEY, 'open').catch(() => {}); };
const DONE_ENTERING = FadeIn.duration(160);
const DONE_EXITING = FadeOut.duration(100);

const entryOf = (item: Done): CompletedEntry => ({
  key: completedEntryKey(item.completion.task.id, item.completion.completed_at),
  task: item.completion.task,
  completedAt: item.completion.completed_at,
  isRecurring: !!item.completion.task.recurrence_rule,
});

interface DoneRow {
  group: GroupedDoneItem<Done>;
  entry: CompletedEntry;
  subs: { item: Done; entry: CompletedEntry }[];
}

/**
 * What was finished on the day shown, under the open tasks: one faint "완료한 일 N개" line, folded by default. Unfolded, the
 * rows are the shared 완료한 일 rows: the check (or a left-to-right swipe) takes a completion back, a tap shows the
 * record, a long press selects (Android back ends it), and right-to-left reveals [삭제]. Nothing is deleted without undo.
 */
export const DoneToday = memo(function DoneToday({ items, dayLabel = '오늘', isToday = true, style }: {
  style?: StyleProp<ViewStyle>;
  items: Done[];
  /** The day shown, as a word (오늘, 어제, 12월 3일), for screen-reader labels. */
  dayLabel?: string;
  /** Only today's repeating completions can be undone back to their occurrence without rewinding later days. */
  isToday?: boolean;
}) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const flow = useTaskFlow();
  const actions = useTaskActions();
  const { byId: openById } = useTaskIndex();
  const completed = useCompletedEntryActions();
  const { timeFormat } = usePersonalPrefs();
  const [fold, setFold] = usePersistentState<Fold>(FOLD_KEY, 'closed', isFold);
  const [expandedParents, setExpandedParents] = useState<Set<string>>(() => new Set());
  const [selectedKeys, setSelectedKeys] = useState<Set<string> | null>(null);
  const [inspecting, setInspecting] = useState<CompletedEntry | null>(null);
  const rows = useMemo<DoneRow[]>(() => groupDoneToday(items).map((group) => ({
    group, entry: entryOf(group.item), subs: group.subtasks.map((item) => ({ item, entry: entryOf(item) })),
  })), [items]);
  const open = fold === 'open';
  const selecting = open && selectedKeys !== null;

  // Selection belongs to this list: Android back ends it first, and leaving the tab ends it.
  useFocusEffect(useCallback(() => {
    if (!selecting) return undefined;
    return onBack(() => {
      setSelectedKeys(null);
      return true;
    });
  }, [selecting]));
  useFocusEffect(useCallback(() => () => setSelectedKeys(null), []));

  // On past days, a repeating task may already have been completed again since; only one-offs (and today's live repeats)
  // are safe to undo here so past-day views never show a false undoable check or rewind a series past later completions.
  const canUndoItem = useCallback((item: Done): boolean => {
    if (!item.undoable) return false;
    if (!item.completion.task.recurrence_rule) return true;
    if (!isToday) return false;
    const current = openById.get(item.completion.task.id);
    return !!current && !!item.completion.occurrence_due_at && !sameInstant(current.due_at, item.completion.occurrence_due_at);
  }, [isToday, openById]);

  const byKey = useMemo(() => {
    const map = new Map<string, { item: Done; subs: Done[] }>();
    for (const row of rows) {
      map.set(row.entry.key, { item: row.group.item, subs: subtasksCompletedWithParent(row.group) });
      for (const sub of row.subs) map.set(sub.entry.key, { item: sub.item, subs: [] });
    }
    return map;
  }, [rows]);

  const toggleSubs = useCallback((parentId: string) => {
    haptic.tap();
    setExpandedParents((prev) => {
      const next = new Set(prev);
      if (next.has(parentId)) next.delete(parentId);
      else next.add(parentId);
      return next;
    });
  }, []);

  const toggleSelect = useCallback((entry: CompletedEntry) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev ?? []);
      if (next.has(entry.key)) next.delete(entry.key);
      else next.add(entry.key);
      return next;
    });
  }, []);

  const handleStartSelect = useCallback((start: CompletedEntry) => {
    setSelectedKeys(new Set([start.key]));
  }, []);

  const closeInspect = useCallback(() => setInspecting(null), []);

  // Takes completions back (today's repeats return to the occurrence checked off), with subtasks finished alongside them;
  // one 실행 취소 checks them off again.
  const reopenEntries = useCallback((entries: readonly CompletedEntry[]) => {
    const restored: Done[] = [];
    const seenTaskIds = new Set<string>();
    for (const entry of entries) {
      const found = byKey.get(entry.key);
      if (!found || !canUndoItem(found.item)) continue;
      for (const candidate of [found.item, ...found.subs.filter(canUndoItem)]) {
        if (seenTaskIds.has(candidate.completion.task.id)) continue;
        seenTaskIds.add(candidate.completion.task.id);
        restored.push(candidate);
      }
    }
    if (!restored.length) return;
    for (const done of restored) flow.uncomplete(done.completion.task, done.completion.occurrence_due_at);
    haptic.tap();
    const message = entries.length === 1
      ? `‘${entries[0].task.title}’${josa(entries[0].task.title, '을/를')} 할 일로 되돌렸어요.`
      : `완료한 일 ${entries.length}개를 할 일로 되돌렸어요.`;
    showToast(message, {
      actionLabel: '실행 취소',
      onAction: () => {
        const openTasks = queryClient.getQueryData<Task[]>(keys.tasks) ?? [];
        for (const done of restored) {
          const current = openTasks.find((task) => task.id === done.completion.task.id);
          if (current) actions.complete(current, done.completion.completed_at);
        }
      },
    });
  }, [actions, byKey, canUndoItem, flow]);

  const reopen = useCallback((entry: CompletedEntry) => reopenEntries([entry]), [reopenEntries]);

  // A finished one-off parent takes the finished subtasks listed under it along (hidden, then deleted with it).
  const removeEntries = useCallback((entries: readonly CompletedEntry[]) => {
    const alsoHide = entries.flatMap((entry) => {
      const row = rows.find((item) => item.entry.key === entry.key);
      return row && !entry.isRecurring ? row.subs.map((sub) => sub.entry.task.id) : [];
    });
    completed.remove(entries, alsoHide);
  }, [completed, rows]);

  const handleDeleteOne = useCallback((target: CompletedEntry) => removeEntries([target]), [removeEntries]);

  if (!rows.length) return null;
  const zone = deviceTimeZone();

  const selectedEntries = selecting ? rows.filter((row) => selectedKeys.has(row.entry.key)).map((row) => row.entry) : [];
  const reopenableSelected = selectedEntries.filter((entry) => {
    const found = byKey.get(entry.key);
    return !!found && canUndoItem(found.item);
  });
  const allSelected = selecting && selectedEntries.length === rows.length;
  const timeOf = (entry: CompletedEntry) => {
    const at = Temporal.Instant.from(entry.completedAt).toZonedDateTimeISO(zone);
    return formatTime(at.hour * 60 + at.minute, timeFormat);
  };
  const inspectingFound = inspecting ? byKey.get(inspecting.key) : undefined;
  const inspectingUndoable = !!inspectingFound && canUndoItem(inspectingFound.item);

  const headerLine = (
    <View style={styles.foldRow}>
      {selecting ? (
        <>
          <View style={styles.selectedLead}>
            <Txt variant="smallStrong" tone="muted" tabular numberOfLines={1}>{selectedEntries.length}개</Txt>
          </View>
          <View style={styles.selectActions}>
            <Pressable
              accessibilityRole="button" accessibilityLabel={allSelected ? '모두 해제' : '모두 선택'} hitSlop={8}
              onPress={() => {
                haptic.tap();
                setSelectedKeys(allSelected ? new Set() : new Set(rows.map((row) => row.entry.key)));
              }}
              style={({ pressed }) => [styles.foldBtn, { opacity: pressed ? 0.6 : 1 }]}>
              <Txt variant="smallStrong" tone="muted" style={styles.strong}>{allSelected ? '모두 해제' : '모두 선택'}</Txt>
            </Pressable>
            <Pressable
              accessibilityRole="button" accessibilityLabel={`선택한 완료 기록 ${reopenableSelected.length}개 완료 취소`}
              disabled={reopenableSelected.length === 0} hitSlop={8}
              onPress={() => {
                const targets = [...reopenableSelected];
                setSelectedKeys(null);
                reopenEntries(targets);
              }}
              style={({ pressed }) => [
                styles.actionPill,
                { backgroundColor: colors.surfaceMuted, opacity: reopenableSelected.length === 0 ? 0.45 : pressed ? 0.7 : 1 },
              ]}>
              <Txt variant="smallStrong" tone="default" style={styles.strong}>완료 취소</Txt>
            </Pressable>
            <Pressable
              accessibilityRole="button" accessibilityLabel={`선택한 완료 기록 ${selectedEntries.length}개 삭제`}
              disabled={selectedEntries.length === 0} hitSlop={8}
              onPress={() => {
                const targets = [...selectedEntries];
                setSelectedKeys(null);
                removeEntries(targets);
              }}
              style={({ pressed }) => [
                styles.actionPill,
                { backgroundColor: colors.dangerSoft, opacity: selectedEntries.length === 0 ? 0.45 : pressed ? 0.7 : 1 },
              ]}>
              <Txt variant="smallStrong" tone="danger" style={styles.strong}>삭제</Txt>
            </Pressable>
            <Pressable
              accessibilityRole="button" accessibilityLabel="선택 끝내기" hitSlop={8}
              onPress={() => {
                haptic.tap();
                setSelectedKeys(null);
              }}
              style={({ pressed }) => [styles.foldBtn, { opacity: pressed ? 0.6 : 1 }]}>
              <Txt variant="smallStrong" tone="muted" style={styles.strong}>닫기</Txt>
            </Pressable>
          </View>
        </>
      ) : (
        <>
          <Pressable
            accessibilityRole="button" accessibilityLabel={`${dayLabel} 완료한 일 ${rows.length}개 ${open ? '접기' : '펼치기'}`}
            accessibilityState={{ expanded: open }}
            onPress={() => {
              haptic.tap();
              if (open) setSelectedKeys(null);
              setFold(open ? 'closed' : 'open');
            }}
            style={({ pressed }) => [styles.fold, { opacity: pressed ? 0.6 : 1 }]}>
            <Txt variant="smallStrong" tabular style={{ flex: 1 }}>완료한 일 {rows.length}개</Txt>
            <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textMuted} />
          </Pressable>
          {open ? (
            <Pressable
              accessibilityRole="button" accessibilityLabel="완료 기록 여러 개 선택" hitSlop={8}
              onPress={() => {
                haptic.tap();
                setSelectedKeys(new Set());
              }}
              style={({ pressed }) => [styles.foldBtn, { opacity: pressed ? 0.6 : 1 }]}>
              <Txt variant="smallStrong" tone="muted" style={styles.strong}>선택</Txt>
            </Pressable>
          ) : null}
        </>
      )}
    </View>
  );

  return (
    <SectionCard style={[style, !open && styles.folded]} header={headerLine} folded={!open}>
      {/* Fades in when unfolded, not when the screen mounts already unfolded. */}
      <LayoutAnimationConfig skipEntering>
        {open ? (
        <Animated.View entering={reduced ? undefined : DONE_ENTERING} exiting={reduced ? undefined : DONE_EXITING}>
          {rows.map(({ group, entry, subs }) => {
            const { task } = entry;
            const hasSubs = subs.length > 0;
            const subsOpen = hasSubs && !selecting && expandedParents.has(task.id);
            const rowUndoable = canUndoItem(group.item);
            return (
              <View key={entry.key}>
                <CompletedTaskRow
                  entry={entry} undoable={rowUndoable} reopensOccurrence={isToday}
                  selecting={selecting} selected={selecting && selectedKeys.has(entry.key)}
                  trailing={(
                    <View style={styles.trailing}>
                      {hasSubs && !selecting ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`하위 작업 ${subs.length}개 ${subsOpen ? '접기' : '펼치기'}`}
                          hitSlop={6}
                          onPress={() => toggleSubs(task.id)}
                          style={({ pressed }) => [styles.subBadge, { backgroundColor: colors.surfaceMuted, opacity: pressed ? 0.65 : 1 }]}>
                          <Txt variant="small" tone="muted" tabular>{subs.length}</Txt>
                          <Icon name={subsOpen ? 'chevron-up' : 'chevron-down'} size={11} color={colors.textFaint} />
                        </Pressable>
                      ) : null}
                      {entry.isRecurring ? <Icon name="repeat" size={12} color={colors.textFaint} /> : null}
                      <Txt variant="small" tone="muted" tabular>{timeOf(entry)}</Txt>
                    </View>
                  )}
                  onPress={setInspecting}
                  onToggleSelect={toggleSelect}
                  onStartSelect={handleStartSelect}
                  onReopen={reopen}
                  onDelete={handleDeleteOne} />
                {subsOpen ? subs.map((sub) => (
                  <CompletedTaskRow
                    key={sub.entry.key} entry={sub.entry} nested undoable={canUndoItem(sub.item)} reopensOccurrence={isToday}
                    onPress={setInspecting} onToggleSelect={toggleSelect} onReopen={reopen}
                    onDelete={handleDeleteOne} />
                )) : null}
              </View>
            );
          })}
          <Pressable
            accessibilityRole="button" accessibilityLabel="완료한 일 전체 보기"
            onPress={() => router.push('/completed')}
            style={({ pressed }) => [styles.allLink, { opacity: pressed ? 0.6 : 1 }]}>
            <Txt variant="smallStrong" tone="accent">완료한 일 전체 보기</Txt>
            <Icon name="chevron-right" size={14} color={colors.accentText} />
          </Pressable>
        </Animated.View>
        ) : null}
      </LayoutAnimationConfig>

      <CompletedInspectSheet
        entry={inspecting} undoable={inspectingUndoable} onClose={closeInspect}
        onReopen={reopen} onDelete={handleDeleteOne} />
    </SectionCard>
  );
});

const styles = StyleSheet.create({
  foldRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingRight: space.lg, minHeight: 48 },
  // Folded it is one more quiet line under the list.
  folded: { backgroundColor: 'transparent' },
  fold: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: space.lg, minHeight: 48 },
  selectedLead: { flex: 1, paddingLeft: space.lg, minWidth: 0 },
  selectActions: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexShrink: 1, flexWrap: 'wrap', justifyContent: 'flex-end' },
  foldBtn: { paddingHorizontal: 4, paddingVertical: 6 },
  strong: { fontWeight: '700' },
  actionPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  subBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.pill,
  },
  allLink: {
    flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: space.lg, paddingVertical: space.md,
  },
});
