import { Pressable, StyleSheet, View } from 'react-native';

import { Checkbox } from '@/components/Checkbox';
import { IconButton, Txt } from '@/components/ui';
import type { TimeFormat } from '@/features/settings/prefs';
import { priorityMark, taskA11yLabel } from '@/features/tasks/priority';
import { dueBucket, dueMinutes, formatDue, formatDurationMinutes, formatTime } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import type { Task } from '@/lib/shared';
import { priorityMarkStyle, radius, space, useTheme } from '@/theme';

/** Today's active priority quest card with Habitica-style value stripe and instant reward preview. */
export function NowBlock({ task, timeFormat, onOpen, onComplete, onMenu, focused }: {
  task: Task;
  timeFormat: TimeFormat;
  onOpen: (task: Task) => void;
  onComplete: (task: Task) => void;
  onMenu: (task: Task) => void;
  focused: boolean;
}) {
  const { colors } = useTheme();
  const bucket = dueBucket(task);
  const minutes = dueMinutes(task);
  const late = bucket === 'overdue';
  const when = late ? formatDue(task, timeFormat) : minutes !== null ? formatTime(minutes, timeFormat) : null;
  const duration = task.duration_minutes ? formatDurationMinutes(task.duration_minutes) : null;
  const mark = priorityMark(task.priority);
  const stripeColor = late ? colors.hp : task.priority === 1 ? colors.gold : colors.accent;
  const estXp = Math.round(18 * (task.priority === 1 ? 1.55 : task.priority === 2 ? 1.3 : 1) * (late ? 1.4 : 1));
  const estGold = Math.round(11 * (task.priority === 1 ? 1.55 : task.priority === 2 ? 1.3 : 1) * (late ? 1.4 : 1));

  return (
    <View
      style={[
        styles.block,
        {
          backgroundColor: focused ? colors.accentSoft : colors.surface,
          borderColor: late ? colors.hp : colors.border,
          borderLeftColor: stripeColor,
        },
      ]}>
      <View style={styles.headRow}>
        <Txt variant="eyebrow" style={{ color: stripeColor }} accessibilityRole="header">
          {late ? '🔥 지금 처치 퀘스트' : '⚔️ 지금 퀘스트'}
        </Txt>
        <View style={[styles.rewardPill, { backgroundColor: colors.xpSoft }]}>
          <Txt variant="caption" style={{ color: colors.xp, fontWeight: '800' }} tabular>
            +{estXp}XP · +{estGold}G
          </Txt>
        </View>
      </View>
      <View style={styles.row}>
        <Checkbox checked={false} size={26} label={task.title + ' 완료'} onPress={() => onComplete(task)} />
        <Pressable
          accessibilityRole="button" accessibilityLabel={'지금 할 일: ' + taskA11yLabel(task.title, task.priority)}
          onPress={() => {
            haptic.tap();
            onOpen(task);
          }}
          onLongPress={() => {
            haptic.medium();
            onMenu(task);
          }}
          delayLongPress={350}
          style={({ pressed }) => [styles.body, { opacity: pressed ? 0.6 : 1 }]}>
          <Txt variant="nowTitle" numberOfLines={2}>
            {mark ? <Txt variant="nowTitle" style={priorityMarkStyle}>{mark + ' '}</Txt> : null}
            {task.title}
          </Txt>
          {when || duration ? (
            <Txt variant="small" tone="muted" tabular numberOfLines={1} style={styles.meta}>
              {when ? <Txt variant="small" tone={late ? 'danger' : 'muted'} tabular>{when}</Txt> : null}
              {when && duration ? ' · ' : ''}
              {duration ?? ''}
            </Txt>
          ) : null}
        </Pressable>
        <IconButton name="more-horizontal" label={task.title + ' 옵션'} onPress={() => onMenu(task)} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    marginHorizontal: space.lg, marginTop: space.md, marginBottom: space.xs,
    paddingHorizontal: space.md, paddingVertical: space.md,
    borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderLeftWidth: 4,
  },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  rewardPill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 46, marginTop: space.xs },
  body: { flex: 1 },
  meta: { marginTop: space.xs },
});
