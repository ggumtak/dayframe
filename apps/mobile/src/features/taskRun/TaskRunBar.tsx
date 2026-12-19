import { router } from 'expo-router';
import { useLayoutEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon, Txt } from '@/components/ui';
import { useFocusStatus } from '@/features/focus/runtime';
import { RunAction } from '@/features/routineRun/RoutineBar';
import type { Task } from '@/lib/shared';
import { radius, space, useTheme } from '@/theme';

import { useTaskRun } from './controller';
import { runCopy as copy } from './copy';
import { taskRun } from './store';

export function TaskRunBar({ rows }: { rows: readonly Task[] }) {
  const { colors } = useTheme();
  const { run, setRows, execute, preview, pending, blocked } = useTaskRun();
  const { isPaused, togglePause, targetName } = useFocusStatus();
  useLayoutEffect(() => {
    setRows(rows);
    return () => setRows([]);
  }, [rows, setRows]);

  const start = () => {
    if (blocked === 'planning') router.push('/morning-plan');
    else execute(run ? 'advance_run_focus' : 'start_run_focus', preview.key);
  };
  const panel = [styles.panel, { backgroundColor: colors.accentSoft }];
  if (!run) {
    if (!preview.count) return null;
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={copy.start} onPress={start}
        style={({ pressed }) => [panel, styles.line, { opacity: pressed ? 0.65 : 1 }]}>
        <Icon name="play-circle" size={19} color={colors.accentText} />
        <Txt variant="smallStrong" tone="accent" style={styles.title}>{copy.start}</Txt>
        <Txt variant="meta" tone="muted">{copy.count(preview.count)}</Txt>
      </Pressable>
    );
  }
  if (!preview.active) return (
    <View style={[panel, styles.line]}>
      <Icon name="check-circle" size={19} color={colors.accentText} />
      <Txt variant="smallStrong" tone="accent" style={styles.title}>{copy.done}</Txt>
      <RunAction icon="x" label={copy.close} a11y={copy.close} onPress={() => taskRun.set(null)} />
    </View>
  );
  const pause = isPaused ? copy.resume : copy.pause;
  return (
    <View style={[panel, styles.running]}>
      <View style={styles.line}>
        <Txt variant="smallStrong" tone="accent" tabular>{copy.progress(run.index + 1, run.steps.length)}</Txt>
        <Txt variant="bodyStrong" numberOfLines={2} style={styles.title}>{preview.current ?? targetName}</Txt>
      </View>
      <View style={styles.actions} pointerEvents={pending ? 'none' : 'auto'}>
        {run.session ? <>
          <RunAction icon={isPaused ? 'play' : 'pause'} label={pause} a11y={pause} accent onPress={togglePause} />
          <RunAction icon="skip-forward" label={copy.skip} a11y={copy.skip} onPress={start} />
        </> : <RunAction icon="play" label={copy.next} a11y={copy.next} accent onPress={start} />}
        <RunAction icon="square" label={copy.stop} a11y={copy.end}
          onPress={() => execute('stop_run_focus', preview.key)} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { marginHorizontal: space.md, marginVertical: 3, paddingHorizontal: space.md, borderRadius: radius.md, minHeight: 44 },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  title: { flex: 1, minWidth: 0 },
  running: { paddingVertical: space.sm, gap: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, alignItems: 'center' },
});
