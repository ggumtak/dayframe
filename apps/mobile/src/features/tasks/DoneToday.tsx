import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, type TextStyle, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LayoutAnimationConfig } from 'react-native-reanimated';

import { Checkbox } from '@/components/Checkbox';
import { Icon, Txt } from '@/components/ui';
import type { DoneToday as Done } from '@/data/tasks';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { deviceTimeZone, formatTime, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { usePersistentState } from '@/lib/persist';
import { radius, space, type, useTheme } from '@/theme';

import { groupDoneToday, subtasksCompletedWithParent } from './doneGrouping';
import { useTaskFlow } from './useTaskFlow';

type Fold = 'open' | 'closed';
const isFold = (value: string): value is Fold => value === 'open' || value === 'closed';

/**
 * What was finished today, under the open tasks: one faint "완료 N" line, folded by default; unfolded, each finished
 * task is one tap from being undone, with subtasks completed under a finished parent tucked neatly inside it.
 */
export function DoneToday({ items }: { items: Done[] }) {
  const { colors } = useTheme();
  const flow = useTaskFlow();
  const { timeFormat } = usePersonalPrefs();
  const [fold, setFold] = usePersistentState<Fold>('dayframe-today-done', 'closed', isFold);
  const [expandedParents, setExpandedParents] = useState<Set<string>>(() => new Set());
  const grouped = useMemo(() => groupDoneToday(items), [items]);

  if (!grouped.length) return null;
  const open = fold === 'open';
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

  return (
    <View>
      <Pressable
        accessibilityRole="button" accessibilityLabel={`오늘 완료한 일 ${grouped.length}개 ${open ? '접기' : '펼치기'}`}
        accessibilityState={{ expanded: open }}
        onPress={() => {
          haptic.tap();
          setFold(open ? 'closed' : 'open');
        }}
        style={({ pressed }) => [styles.fold, { opacity: pressed ? 0.6 : 1 }]}>
        <Txt variant="small" tone="faint" tabular>완료 {grouped.length}</Txt>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} color={colors.textFaint} />
      </Pressable>
      {/* Fades in when unfolded, not when the screen mounts already unfolded. */}
      <LayoutAnimationConfig skipEntering>
        {open ? (
        <Animated.View entering={FadeIn.duration(160)} exiting={FadeOut.duration(100)}>
          {grouped.map((group) => {
            const { completion, undoable } = group.item;
            const { task } = completion;
            const at = Temporal.Instant.from(completion.completed_at).toZonedDateTimeISO(zone);
            const hasSubs = group.subtasks.length > 0;
            const subsOpen = hasSubs && expandedParents.has(task.id);
            return (
              <View key={task.id + completion.completed_at}>
                <View style={styles.row}>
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
                  <View style={[styles.body, { borderBottomColor: colors.border }]}>
                    <Pressable
                      accessibilityRole="button" accessibilityLabel={task.title + ' 자세히 보기'}
                      onPress={() => {
                        haptic.tap();
                        router.push({ pathname: '/task/[id]', params: { id: task.id } });
                      }}
                      style={({ pressed }) => [{ flex: 1, opacity: pressed ? 0.65 : 1 }]}>
                      <Text numberOfLines={1} style={[type.body as TextStyle, styles.title, { color: colors.textFaint }]}>{task.title}</Text>
                    </Pressable>
                    {hasSubs ? (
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

                {subsOpen ? group.subtasks.map((sub) => {
                  const subTask = sub.completion.task;
                  return (
                    <View key={subTask.id + sub.completion.completed_at} style={styles.subRow}>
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
                        style={({ pressed }) => [styles.subBody, { borderBottomColor: colors.border, opacity: pressed ? 0.65 : 1 }]}>
                        <Text numberOfLines={1} style={[type.small as TextStyle, styles.title, { color: colors.textFaint }]}>
                          {subTask.title}
                        </Text>
                      </Pressable>
                    </View>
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
  fold: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', paddingHorizontal: space.lg, minHeight: 44, marginTop: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingLeft: space.lg },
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
