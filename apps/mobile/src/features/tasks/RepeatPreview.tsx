import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon, Txt } from '@/components/ui';
import type { TimeFormat } from '@/features/settings/prefs';
import { dueMinutes, formatTime } from '@/lib/dates';
import type { Task } from '@/lib/shared';
import { space, useTheme } from '@/theme';

function previewMinutes(task: Task): number | null {
  if (task.all_day) return null;
  const match = task.recurrence_local_time ? /^(\d{2}):(\d{2})/.exec(task.recurrence_local_time) : null;
  if (match) return Number(match[1]) * 60 + Number(match[2]);
  return dueMinutes(task);
}

/**
 * One task as it will fall on a later date of its repeat (예정, and 할 일 on a day ahead): shown for planning, not
 * checkable (only the current occurrence can be completed), opened to edit the task.
 */
export function RepeatPreview({ task, timeFormat, isLast, roomy }: {
  task: Task; timeFormat: TimeFormat; isLast?: boolean;
  /** As high as the rows of 할 일. */
  roomy?: boolean;
}) {
  const { colors } = useTheme();
  const minutes = previewMinutes(task);
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={task.title + ' 반복 예정'}
      onPress={() => router.push({ pathname: '/task/[id]', params: { id: task.id } })}
      style={({ pressed }) => [styles.preview, { opacity: pressed ? 0.6 : 1 }]}>
      <View style={[styles.previewIcon, roomy && { marginTop: 17 }, { borderColor: colors.border }]}>
        <Icon name="repeat" size={11} color={colors.textFaint} />
      </View>
      <View style={[styles.previewBody, { borderBottomColor: colors.border }, isLast && { borderBottomWidth: 0 }, roomy && { paddingVertical: 17 }]}>
        <Txt variant="taskTitle" tone="muted" numberOfLines={2} style={styles.title}>{task.title}</Txt>
        {minutes !== null ? (
          <View style={styles.trailWrap}>
            <Txt variant="small" tone="faint" tabular numberOfLines={1} style={styles.trail}>
              {formatTime(minutes, timeFormat)}
            </Txt>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  preview: { flexDirection: 'row', alignItems: 'flex-start', paddingLeft: space.lg },
  previewIcon: {
    width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderStyle: 'dashed',
    alignItems: 'center', justifyContent: 'center', marginTop: 11, marginRight: space.md,
  },
  previewBody: {
    flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: space.sm,
    paddingVertical: 11, paddingRight: space.lg, minHeight: 44, borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: { flex: 1 },
  trailWrap: { minHeight: 22, justifyContent: 'center', flexShrink: 0 },
  trail: { textAlign: 'right' },
});
