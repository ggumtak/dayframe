import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, type TextStyle, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LayoutAnimationConfig } from 'react-native-reanimated';

import { Checkbox } from '@/components/Checkbox';
import { Icon, Txt } from '@/components/ui';
import { queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { type DoneToday as Done, hideTasks, unhideTasks, useTaskActions, withDescendants } from '@/data/tasks';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { deviceTimeZone, formatTime, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { usePersistentState } from '@/lib/persist';
import type { Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { radius, space, type, useTheme } from '@/theme';

import { completionDismissKey, dismissCompletions, restoreDismissedCompletions } from './dismissedCompletions';
import { type GroupedDoneItem, groupDoneToday, subtasksCompletedWithParent } from './doneGrouping';
import { SwipeDeleteRow } from './SwipeDeleteRow';
import { useTaskFlow } from './useTaskFlow';

type Fold = 'open' | 'closed';
const isFold = (value: string): value is Fold => value === 'open' || value === 'closed';

const doneEntryKey = (entry: Done) => `${entry.completion.task.id}|${entry.completion.completed_at}`;

/**
 * What was finished today, under the open tasks: one faint "완료 N" line, folded by default; unfolded, each finished
 * task can be undone, swiped right-to-left or long-pressed to delete, or multi-selected for batch deletion.
 */
export function DoneToday({ items }: { items: Done[] }) {
  const { colors } = useTheme();
  const flow = useTaskFlow();
  const actions = useTaskActions();
  const { timeFormat } = usePersonalPrefs();
  const [fold, setFold] = usePersistentState<Fold>('dayframe-today-done', 'closed', isFold);
  const [expandedParents, setExpandedParents] = useState<Set<string>>(() => new Set());
  const [selectedKeys, setSelectedKeys] = useState<Set<string> | null>(null);
  const grouped = useMemo(() => groupDoneToday(items), [items]);

  if (!grouped.length) return null;
  const open = fold === 'open';
  const selecting = open && selectedKeys !== null;
  const zone = deviceTimeZone();

  const toggleSubs = (parentId: string) => {
    haptic.tap();
    setExpandedParents((prev) => {
      const next = new Set(prev);
      if (next.has(parentId)) next.delete(parentId);
      else next.add(parentId);
      return next;
    });
  };

  const toggleSelectKey = (key: string) => {
    haptic.tap();
    setSelectedKeys((prev) => {
      const next = new Set(prev ?? []);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const deleteGroups = (targets: GroupedDoneItem<Done>[]) => {
    if (!targets.length) return;
    const oneOffRootIds: string[] = [];
    const oneOffHideIds = new Set<string>();
    const recurringKeys: string[] = [];
    const pool = [
      ...(queryClient.getQueryData<Task[]>(keys.tasks) ?? []),
      ...(queryClient.getQueryData<Task[]>(keys.completedTasks) ?? []),
    ];

    for (const group of targets) {
      const { task } = group.item.completion;
      if (task.recurrence_rule) {
        recurringKeys.push(completionDismissKey(task.id, group.item.completion.completed_at));
      } else {
        oneOffRootIds.push(task.id);
        for (const id of withDescendants(pool, task.id)) oneOffHideIds.add(id);
        for (const sub of group.subtasks) oneOffHideIds.add(sub.completion.task.id);
      }
    }

    const hideList = [...oneOffHideIds];
    if (hideList.length) hideTasks(hideList);
    if (recurringKeys.length) dismissCompletions(recurringKeys);

    const label = targets.length === 1
      ? '완료 기록을 삭제했습니다.'
      : `완료 기록 ${targets.length}개를 삭제했습니다.`;

    showToast(label, {
      actionLabel: '실행 취소',
      onAction: () => {
        if (hideList.length) unhideTasks(hideList);
        if (recurringKeys.length) restoreDismissedCompletions(recurringKeys);
      },
      onDismiss: () => {
        for (const id of oneOffRootIds) actions.remove(id);
      },
    });
  };

  const deleteSingleSub = (sub: Done) => {
    deleteGroups([{ item: sub, subtasks: [] }]);
  };

  const selectedGroups = selecting
    ? grouped.filter((g) => selectedKeys.has(doneEntryKey(g.item)))
    : [];
  const allSelected = selecting && selectedGroups.length === grouped.length;

  return (
    <View>
      <View style={styles.foldRow}>
        <Pressable
          accessibilityRole="button" accessibilityLabel={`오늘 완료한 일 ${grouped.length}개 ${open ? '접기' : '펼치기'}`}
          accessibilityState={{ expanded: open }}
          onPress={() => {
            haptic.tap();
            if (open) setSelectedKeys(null);
            setFold(open ? 'closed' : 'open');
          }}
          style={({ pressed }) => [styles.fold, { opacity: pressed ? 0.6 : 1 }]}>
          <Txt variant="small" tone="faint" tabular>완료 {grouped.length}</Txt>
          <Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} color={colors.textFaint} />
        </Pressable>
        <View style={{ flex: 1 }} />
        {open ? (
          selecting ? (
            <View style={styles.selectActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={allSelected ? '전체 해제' : '전체 선택'}
                hitSlop={8}
                onPress={() => {
                  haptic.tap();
                  setSelectedKeys(allSelected ? new Set() : new Set(grouped.map((g) => doneEntryKey(g.item))));
                }}
                style={({ pressed }) => [styles.foldBtn, { opacity: pressed ? 0.6 : 1 }]}>
                <Txt variant="caption" tone="muted" style={{ fontWeight: '600' }}>
                  {allSelected ? '전체 해제' : '전체 선택'}
                </Txt>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`선택한 완료 기록 ${selectedGroups.length}개 삭제`}
                disabled={selectedGroups.length === 0}
                hitSlop={8}
                onPress={() => {
                  haptic.warning();
                  const targets = [...selectedGroups];
                  setSelectedKeys(null);
                  deleteGroups(targets);
                }}
                style={({ pressed }) => [
                  styles.deletePill,
                  {
                    backgroundColor: selectedGroups.length > 0 ? colors.danger : colors.surfaceMuted,
                    opacity: selectedGroups.length === 0 ? 0.5 : pressed ? 0.78 : 1,
                  },
                ]}>
                <Txt
                  variant="caption"
                  style={{ color: selectedGroups.length > 0 ? colors.onDanger : colors.textFaint, fontWeight: '700' }}
                  tabular>
                  삭제 {selectedGroups.length}
                </Txt>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="선택 취소"
                hitSlop={8}
                onPress={() => {
                  haptic.tap();
                  setSelectedKeys(null);
                }}
                style={({ pressed }) => [styles.foldBtn, { opacity: pressed ? 0.6 : 1 }]}>
                <Txt variant="caption" tone="muted" style={{ fontWeight: '600' }}>취소</Txt>
              </Pressable>
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="완료 기록 여러 개 선택"
              hitSlop={8}
              onPress={() => {
                haptic.tap();
                setSelectedKeys(new Set());
              }}
              style={({ pressed }) => [styles.foldBtn, { opacity: pressed ? 0.6 : 1 }]}>
              <Txt variant="caption" tone="faint" style={{ fontWeight: '600' }}>선택</Txt>
            </Pressable>
          )
        ) : null}
      </View>

      {/* Fades in when unfolded, not when the screen mounts already unfolded. */}
      <LayoutAnimationConfig skipEntering>
        {open ? (
        <Animated.View entering={FadeIn.duration(160)} exiting={FadeOut.duration(100)}>
          {grouped.map((group) => {
            const { completion, undoable } = group.item;
            const { task } = completion;
            const entryKey = doneEntryKey(group.item);
            const selected = selecting && selectedKeys.has(entryKey);
            const at = Temporal.Instant.from(completion.completed_at).toZonedDateTimeISO(zone);
            const hasSubs = group.subtasks.length > 0;
            const subsOpen = hasSubs && expandedParents.has(task.id);
            return (
              <View key={entryKey}>
                <SwipeDeleteRow
                  enabled={!selecting}
                  label={task.title + ' 삭제'}
                  onDelete={() => deleteGroups([group])}>
                  <View style={[styles.row, { backgroundColor: selected ? colors.accentSoft : colors.background }]}>
                    {selecting ? (
                      <Pressable
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: selected }}
                        accessibilityLabel={task.title + ' 선택'}
                        hitSlop={8}
                        onPress={() => toggleSelectKey(entryKey)}
                        style={[
                          styles.selectBox,
                          {
                            borderColor: selected ? colors.accent : colors.control,
                            backgroundColor: selected ? colors.accent : 'transparent',
                          },
                        ]}>
                        {selected ? <Icon name="check" size={13} color={colors.onAccent} /> : null}
                      </Pressable>
                    ) : (
                      <View style={{ opacity: undoable ? 1 : 0.5 }}>
                        <Checkbox
                          checked done label={task.title + ' 완료 취소'}
                          onPress={() => {
                            if (!undoable) return;
                            flow.uncomplete(task, completion.occurrence_due_at);
                            for (const sub of subtasksCompletedWithParent(group)) {
                              if (sub.undoable) flow.uncomplete(sub.completion.task, sub.completion.occurrence_due_at);
                            }
                          }} />
                      </View>
                    )}
                    <View style={[styles.body, { borderBottomColor: colors.border }]}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={selecting ? task.title + ' 선택' : task.title + ' 자세히 보기'}
                        onPress={() => {
                          if (selecting) {
                            toggleSelectKey(entryKey);
                            return;
                          }
                          haptic.tap();
                          router.push({ pathname: '/task/[id]', params: { id: task.id } });
                        }}
                        onLongPress={!selecting ? () => {
                          haptic.warning();
                          deleteGroups([group]);
                        } : undefined}
                        delayLongPress={350}
                        style={({ pressed }) => [{ flex: 1, opacity: pressed ? 0.65 : 1 }]}>
                        <Text numberOfLines={1} style={[type.body as TextStyle, styles.title, { color: colors.textFaint }]}>{task.title}</Text>
                      </Pressable>
                      {hasSubs && !selecting ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`하위 작업 ${group.subtasks.length}개 ${subsOpen ? '접기' : '펼치기'}`}
                          hitSlop={6}
                          onPress={() => toggleSubs(task.id)}
                          style={({ pressed }) => [styles.subBadge, { backgroundColor: colors.surfaceMuted, opacity: pressed ? 0.65 : 1 }]}>
                          <Txt variant="meta" tone="muted" tabular>{group.subtasks.length}</Txt>
                          <Icon name={subsOpen ? 'chevron-up' : 'chevron-down'} size={11} color={colors.textFaint} />
                        </Pressable>
                      ) : null}
                      {task.recurrence_rule ? <Icon name="repeat" size={12} color={colors.textFaint} /> : null}
                      <Txt variant="meta" tone="faint" tabular>{formatTime(at.hour * 60 + at.minute, timeFormat)}</Txt>
                    </View>
                  </View>
                </SwipeDeleteRow>

                {subsOpen && !selecting ? group.subtasks.map((sub) => {
                  const subTask = sub.completion.task;
                  return (
                    <SwipeDeleteRow
                      key={subTask.id + sub.completion.completed_at}
                      label={subTask.title + ' 삭제'}
                      onDelete={() => deleteSingleSub(sub)}>
                      <View style={[styles.subRow, { backgroundColor: colors.background }]}>
                        <View style={{ opacity: sub.undoable ? 1 : 0.5 }}>
                          <Checkbox
                            checked done size={18} label={subTask.title + ' 완료 취소'}
                            onPress={() => {
                              if (sub.undoable) flow.uncomplete(subTask, sub.completion.occurrence_due_at);
                            }} />
                        </View>
                        <Pressable
                          accessibilityRole="button" accessibilityLabel={subTask.title + ' 자세히 보기'}
                          onPress={() => {
                            haptic.tap();
                            router.push({ pathname: '/task/[id]', params: { id: subTask.id } });
                          }}
                          onLongPress={() => {
                            haptic.warning();
                            deleteSingleSub(sub);
                          }}
                          delayLongPress={350}
                          style={({ pressed }) => [styles.subBody, { borderBottomColor: colors.border, opacity: pressed ? 0.65 : 1 }]}>
                          <Text numberOfLines={1} style={[type.small as TextStyle, styles.title, { color: colors.textFaint }]}>
                            {subTask.title}
                          </Text>
                        </Pressable>
                      </View>
                    </SwipeDeleteRow>
                  );
                }) : null}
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
    </View>
  );
}

const styles = StyleSheet.create({
  foldRow: { flexDirection: 'row', alignItems: 'center', paddingRight: space.lg, marginTop: space.sm, minHeight: 44 },
  fold: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: space.lg, paddingRight: space.sm, minHeight: 44 },
  selectActions: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  foldBtn: { paddingHorizontal: 4, paddingVertical: 6 },
  deletePill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingLeft: space.lg },
  selectBox: {
    width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center',
  },
  body: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 46, paddingRight: space.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  subBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.pill,
  },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: space.lg + 28 },
  subBody: {
    flex: 1, flexDirection: 'row', alignItems: 'center', minHeight: 38, paddingRight: space.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: { flex: 1, textDecorationLine: 'line-through' },
  allLink: {
    flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: space.lg, paddingVertical: space.md,
  },
});
