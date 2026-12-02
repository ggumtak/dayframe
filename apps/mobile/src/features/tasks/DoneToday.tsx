import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LayoutAnimationConfig } from 'react-native-reanimated';

import { Icon, SectionCard, Txt } from '@/components/ui';
import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { type DoneToday as Done, useTaskActions } from '@/data/tasks';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { deviceTimeZone, formatTime, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import { usePersistentState } from '@/lib/persist';
import type { Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

import { CompletedInspectSheet } from './CompletedInspectSheet';
import { type CompletedEntry, completedEntryKey, CompletedTaskRow, useCompletedEntryActions } from './CompletedTaskRow';
import { type GroupedDoneItem, groupDoneToday, subtasksCompletedWithParent } from './doneGrouping';
import { useTaskFlow } from './useTaskFlow';

type Fold = 'open' | 'closed';
const isFold = (value: string): value is Fold => value === 'open' || value === 'closed';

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
 * What was finished today, under the open tasks: one faint "완료 N" line, folded by default. Unfolded, the rows are the
 * shared 완료한 일 rows: the check (or a left-to-right swipe) takes a completion back, a tap shows the record, a long
 * press selects (Android back ends it), and right-to-left reveals [삭제]. Nothing is deleted without an undo.
 */
export function DoneToday({ items }: { items: Done[] }) {
  const { colors } = useTheme();
  const flow = useTaskFlow();
  const actions = useTaskActions();
  const completed = useCompletedEntryActions();
  const { timeFormat } = usePersonalPrefs();
  const [fold, setFold] = usePersistentState<Fold>('dayframe-today-done', 'closed', isFold);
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
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      setSelectedKeys(null);
      return true;
    });
    return () => back.remove();
  }, [selecting]));
  useFocusEffect(useCallback(() => () => setSelectedKeys(null), []));

  if (!rows.length) return null;
  const zone = deviceTimeZone();
  const byKey = new Map<string, { item: Done; subs: Done[] }>();
  for (const row of rows) {
    byKey.set(row.entry.key, { item: row.group.item, subs: subtasksCompletedWithParent(row.group) });
    for (const sub of row.subs) byKey.set(sub.entry.key, { item: sub.item, subs: [] });
  }

  const toggleSubs = (parentId: string) => {
    haptic.tap();
    setExpandedParents((prev) => {
      const next = new Set(prev);
      if (next.has(parentId)) next.delete(parentId);
      else next.add(parentId);
      return next;
    });
  };

  const toggleSelect = (entry: CompletedEntry) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev ?? []);
      if (next.has(entry.key)) next.delete(entry.key);
      else next.add(entry.key);
      return next;
    });
  };

  // Takes the completion back (a repeat returns to the occurrence it was checked off on), with the subtasks that were
  // finished together with it; the toast's undo checks them off again.
  const reopen = (entry: CompletedEntry) => {
    const found = byKey.get(entry.key);
    if (!found || !found.item.undoable) return;
    const restored = [found.item, ...found.subs.filter((sub) => sub.undoable)];
    for (const done of restored) flow.uncomplete(done.completion.task, done.completion.occurrence_due_at);
    haptic.tap();
    const { title } = entry.task;
    showToast(`‘${title}’${josa(title, '을/를')} 할 일로 되돌렸습니다.`, {
      actionLabel: '실행 취소',
      onAction: () => {
        const openTasks = queryClient.getQueryData<Task[]>(keys.tasks) ?? [];
        for (const done of restored) {
          const current = openTasks.find((task) => task.id === done.completion.task.id);
          if (current) actions.complete(current);
        }
      },
    });
  };

  // A finished one-off parent takes the finished subtasks listed under it along (hidden, then deleted with it).
  const removeEntries = (entries: readonly CompletedEntry[]) => {
    const alsoHide = entries.flatMap((entry) => {
      const row = rows.find((item) => item.entry.key === entry.key);
      return row && !entry.isRecurring ? row.subs.map((sub) => sub.entry.task.id) : [];
    });
    completed.remove(entries, alsoHide);
  };

  const selectedEntries = selecting ? rows.filter((row) => selectedKeys.has(row.entry.key)).map((row) => row.entry) : [];
  const allSelected = selecting && selectedEntries.length === rows.length;
  const timeOf = (entry: CompletedEntry) => {
    const at = Temporal.Instant.from(entry.completedAt).toZonedDateTimeISO(zone);
    return formatTime(at.hour * 60 + at.minute, timeFormat);
  };

  return (
    <SectionCard>
      <View style={styles.foldRow}>
        <Pressable
          accessibilityRole="button" accessibilityLabel={`오늘 완료한 일 ${rows.length}개 ${open ? '접기' : '펼치기'}`}
          accessibilityState={{ expanded: open }}
          onPress={() => {
            haptic.tap();
            if (open) setSelectedKeys(null);
            setFold(open ? 'closed' : 'open');
          }}
          style={({ pressed }) => [styles.fold, { opacity: pressed ? 0.6 : 1 }]}>
          <Txt variant="small" tone="faint" tabular>완료 {rows.length}</Txt>
          <Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} color={colors.textFaint} />
        </Pressable>
        <View style={{ flex: 1 }} />
        {open ? (
          selecting ? (
            <View style={styles.selectActions}>
              <Txt variant="caption" tone="muted" tabular>{selectedEntries.length}개 선택됨</Txt>
              <Pressable
                accessibilityRole="button" accessibilityLabel={allSelected ? '전체 해제' : '전체 선택'} hitSlop={8}
                onPress={() => {
                  haptic.tap();
                  setSelectedKeys(allSelected ? new Set() : new Set(rows.map((row) => row.entry.key)));
                }}
                style={({ pressed }) => [styles.foldBtn, { opacity: pressed ? 0.6 : 1 }]}>
                <Txt variant="caption" tone="muted" style={styles.strong}>{allSelected ? '전체 해제' : '전체 선택'}</Txt>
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
                  styles.deletePill,
                  { backgroundColor: colors.dangerSoft, opacity: selectedEntries.length === 0 ? 0.5 : pressed ? 0.7 : 1 },
                ]}>
                <Txt variant="caption" tone="danger" style={styles.strong}>삭제</Txt>
              </Pressable>
              <Pressable
                accessibilityRole="button" accessibilityLabel="선택 끝내기" hitSlop={8}
                onPress={() => {
                  haptic.tap();
                  setSelectedKeys(null);
                }}
                style={({ pressed }) => [styles.foldBtn, { opacity: pressed ? 0.6 : 1 }]}>
                <Txt variant="caption" tone="muted" style={styles.strong}>닫기</Txt>
              </Pressable>
            </View>
          ) : (
            <Pressable
              accessibilityRole="button" accessibilityLabel="완료 기록 여러 개 선택" hitSlop={8}
              onPress={() => {
                haptic.tap();
                setSelectedKeys(new Set());
              }}
              style={({ pressed }) => [styles.foldBtn, { opacity: pressed ? 0.6 : 1 }]}>
              <Txt variant="caption" tone="faint" style={styles.strong}>선택</Txt>
            </Pressable>
          )
        ) : null}
      </View>

      {/* Fades in when unfolded, not when the screen mounts already unfolded. */}
      <LayoutAnimationConfig skipEntering>
        {open ? (
        <Animated.View entering={FadeIn.duration(160)} exiting={FadeOut.duration(100)}>
          {rows.map(({ group, entry, subs }) => {
            const { task } = entry;
            const hasSubs = subs.length > 0;
            const subsOpen = hasSubs && !selecting && expandedParents.has(task.id);
            return (
              <View key={entry.key}>
                <CompletedTaskRow
                  entry={entry} undoable={group.item.undoable} reopensOccurrence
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
                          <Txt variant="meta" tone="muted" tabular>{subs.length}</Txt>
                          <Icon name={subsOpen ? 'chevron-up' : 'chevron-down'} size={11} color={colors.textFaint} />
                        </Pressable>
                      ) : null}
                      {entry.isRecurring ? <Icon name="repeat" size={12} color={colors.textFaint} /> : null}
                      <Txt variant="meta" tone="faint" tabular>{timeOf(entry)}</Txt>
                    </View>
                  )}
                  onPress={setInspecting}
                  onToggleSelect={toggleSelect}
                  onStartSelect={(start) => setSelectedKeys(new Set([start.key]))}
                  onReopen={reopen}
                  onDelete={(target) => removeEntries([target])} />
                {subsOpen ? subs.map((sub) => (
                  <CompletedTaskRow
                    key={sub.entry.key} entry={sub.entry} nested undoable={sub.item.undoable} reopensOccurrence
                    onPress={setInspecting} onToggleSelect={toggleSelect} onReopen={reopen}
                    onDelete={(target) => removeEntries([target])} />
                )) : null}
              </View>
            );
          })}
          <Pressable
            accessibilityRole="button" accessibilityLabel="완료한 일 전체 기록 보기"
            onPress={() => router.push('/completed')}
            style={({ pressed }) => [styles.allLink, { opacity: pressed ? 0.6 : 1 }]}>
            <Txt variant="smallStrong" tone="accent">완료 기록 전체 보기</Txt>
            <Icon name="chevron-right" size={14} color={colors.accentText} />
          </Pressable>
        </Animated.View>
        ) : null}
      </LayoutAnimationConfig>

      <CompletedInspectSheet
        entry={inspecting} onClose={() => setInspecting(null)}
        onReopen={(entry) => reopen(entry)} onDelete={(entry) => removeEntries([entry])} />
    </SectionCard>
  );
}

const styles = StyleSheet.create({
  foldRow: { flexDirection: 'row', alignItems: 'center', paddingRight: space.lg, minHeight: 40 },
  fold: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: space.lg, paddingRight: space.sm, minHeight: 40 },
  selectActions: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  foldBtn: { paddingHorizontal: 4, paddingVertical: 6 },
  strong: { fontWeight: '700' },
  deletePill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  subBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.pill,
  },
  allLink: {
    flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: space.lg, paddingVertical: space.md,
  },
});
