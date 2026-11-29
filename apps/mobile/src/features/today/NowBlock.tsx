import { Pressable, StyleSheet, View } from 'react-native';

import { Icon, Txt } from '@/components/ui';
import type { TimeFormat } from '@/features/settings/prefs';
import { priorityMark, taskA11yLabel } from '@/features/tasks/priority';
import { dueBucket, dueMinutes, formatDue, formatDurationMinutes, formatTime } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import type { Task } from '@/lib/shared';
import { priorityMarkStyle, space, useTheme } from '@/theme';

const PLAY = 46;

/**
 * 지금: the one task to do now, first thing under the date. A gold eyebrow, the title in the light display face, one meta line
 * (time · duration, only the parts that exist) and an outlined play circle that starts focus. No box, no fill.
 */
export function NowBlock({ task, timeFormat, onOpen, onFocus, onLongPress }: {
  task: Task;
  timeFormat: TimeFormat;
  onOpen: (task: Task) => void;
  onFocus: (task: Task) => void;
  onLongPress?: (task: Task) => void;
}) {
  const { colors } = useTheme();
  const bucket = dueBucket(task);
  const minutes = dueMinutes(task);
  const late = bucket === 'overdue';
  const when = late ? formatDue(task, timeFormat) : minutes !== null ? formatTime(minutes, timeFormat) : null;
  const duration = task.duration_minutes ? formatDurationMinutes(task.duration_minutes) : null;
  const mark = priorityMark(task.priority);

  return (
    <View style={[styles.block, { borderBottomColor: colors.border }]}>
      <Txt variant="eyebrow" tone="accent" accessibilityRole="header">지금</Txt>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button" accessibilityLabel={'지금 할 일: ' + taskA11yLabel(task.title, task.priority)}
          onPress={() => {
            haptic.tap();
            onOpen(task);
          }}
          onLongPress={onLongPress ? () => {
            haptic.medium();
            onLongPress(task);
          } : undefined}
          delayLongPress={350}
          style={({ pressed }) => [styles.body, { opacity: pressed ? 0.6 : 1 }]}>
          <Txt variant="nowTitle" numberOfLines={1}>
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
        <Pressable
          accessibilityRole="button" accessibilityLabel={`${task.title} 집중 시작`} hitSlop={6}
          onPress={() => onFocus(task)}
          style={({ pressed }) => [
            styles.play,
            { borderColor: colors.accent, backgroundColor: pressed ? colors.accentSoft : 'transparent' },
          ]}>
          <View style={styles.playNudge}>
            <Icon name="play" size={18} color={colors.accentText} />
          </View>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    marginHorizontal: space.lg, paddingTop: space.xl, paddingBottom: space.lg, borderBottomWidth: StyleSheet.hairlineWidth,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.lg, marginTop: space.sm },
  body: { flex: 1 },
  meta: { marginTop: space.xs },
  play: { width: PLAY, height: PLAY, borderRadius: PLAY / 2, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  // Feather's play triangle sits left of its box's centre; nudge it so it looks centred in the circle.
  playNudge: { marginLeft: 2 },
});
