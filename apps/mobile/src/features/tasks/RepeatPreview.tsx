import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon, Txt } from '@/components/ui';
import type { TimeFormat } from '@/features/settings/prefs';
import { formatTime, Temporal } from '@/lib/dates';
import type { Task } from '@/lib/shared';
import { space, useTheme } from '@/theme';

/**
 * One task as it will fall on a later date of its repeat (예정, and 할 일 on a day ahead): shown for planning, not
 * checkable (only the current occurrence can be completed), opened to edit the task.
 */
export function RepeatPreview({ task, timeFormat, isLast }: { task: Task; timeFormat: TimeFormat; isLast?: boolean }) {
  const { colors } = useTheme();
  const at = task.due_at && !task.all_day ? Temporal.Instant.from(task.due_at).toZonedDateTimeISO(task.timezone) : null;
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={task.title + ' 반복 예정'}
      onPress={() => router.push({ pathname: '/task/[id]', params: { id: task.id } })}
      style={({ pressed }) => [styles.preview, { opacity: pressed ? 0.6 : 1 }]}>
      <View style={[styles.previewIcon, { borderColor: colors.border }]}>
        <Icon name="repeat" size={11} color={colors.textFaint} />
      </View>
      <View style={[styles.previewBody, { borderBottomColor: colors.border }, isLast && { borderBottomWidth: 0 }]}>
        <Txt tone="muted" numberOfLines={1}>{task.title}</Txt>
        {at ? <Txt variant="small" tone="faint" tabular>{formatTime(at.hour * 60 + at.minute, timeFormat)}</Txt> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  preview: { flexDirection: 'row', alignItems: 'flex-start', paddingLeft: space.lg },
  previewIcon: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', marginTop: 12, marginRight: space.md },
  previewBody: { flex: 1, gap: 3, paddingVertical: 11, paddingRight: space.lg, borderBottomWidth: StyleSheet.hairlineWidth },
});
