import { sameInstant } from '@/lib/dates';
import { useMinute } from '@/lib/clock';
import { claimedAccountId, queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { kindCopy } from '@/features/tasks/taskKindCopy';
import { pomoCopy } from '@/features/tasks/taskPomoCopy';
import { liveKinds, useTaskKinds } from '@/features/tasks/useTaskKinds';
import { useTaskFlow } from '@/features/tasks/useTaskFlow';
import { getSessionModSnapshot } from '@/features/focus/prefs';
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

/**
 * `byId` comes from Today: a task query of its own, mounted when the first load fails, would start that load again,
 * and Today would swap this bar for its loading state and back without end.
 */
export function TaskRunBar({ rows, byId, onRoutine }: {
  rows: readonly Task[]; byId: ReadonlyMap<string, Task>;
  /** 루틴 시작 at the end of the line, while there is a routine to start. */
  onRoutine?: () => void;
}) {
  const minute = useMinute();
  const { checks } = useTaskKinds();
  const { complete } = useTaskFlow();
  const { colors } = useTheme();
  const { run, setRows, execute, preview, pending, resting, blocked } = useTaskRun();
  const { isPaused, togglePause, targetName, rest, planSet, startFor } = useFocusStatus();
  useLayoutEffect(() => {
    setRows(rows);
    return () => setRows([]);
  }, [rows, setRows]);

  const start = () => {
    if (blocked === 'planning') router.push('/morning-plan');
    else execute(run ? 'advance_run_focus' : 'start_run_focus', preview.key);
  };
  const panel = [styles.panel, { backgroundColor: colors.accentSoft }];
  const summary = [preview.appointment, preview.errands ? kindCopy.errands(preview.errands) : null].filter(Boolean).join(' · ');
  const caption = summary ? <Txt variant="small" tone="muted" numberOfLines={2}>{summary}</Txt> : null;
  if (!run) {
    // One quiet line for the whole list; the rows below start one task each.
    if (!preview.count && !onRoutine) return null;
    const pressed = { backgroundColor: colors.surfaceMuted };
    return (
      <View style={styles.starts}>
        {preview.count ? (
          <Pressable accessibilityRole="button" accessibilityLabel={copy.start} onPress={start}
            style={(state) => [styles.startLine, styles.startAll, state.pressed && pressed]}>
            <View style={styles.startIcon}><Icon name="play" size={16} color={colors.accentText} /></View>
            <Txt variant="smallStrong" tone="accent" style={styles.shrink}>{copy.start}</Txt>
            <Txt variant="small" tone="muted" tabular style={styles.shrink}>{copy.count(preview.count)}</Txt>
          </Pressable>
        ) : null}
        {onRoutine ? (
          <Pressable accessibilityRole="button" accessibilityLabel={copy.startRoutine} onPress={onRoutine}
            style={(state) => [styles.startLine, state.pressed && pressed]}>
            {preview.count ? null : <View style={styles.startIcon}><Icon name="play" size={16} color={colors.textMuted} /></View>}
            <Txt variant="smallStrong" tone="muted">{copy.startRoutine}</Txt>
          </Pressable>
        ) : null}
      </View>
    );
  }
  if (!preview.active) return (
    <View style={[panel, styles.running]}>
      {caption}
      <View style={styles.line}>
        <Icon name="check-circle" size={19} color={colors.accentText} />
        <Txt variant="smallStrong" tone="accent" style={styles.title}>{copy.done}</Txt>
        <RunAction icon="x" label={copy.close} a11y={copy.close} onPress={() => taskRun.set(null)} />
      </View>
    </View>
  );
  const alert = run.appointment;
  const item = alert && byId.get(alert.id);
  if (alert && (isPaused || !run.session) && item && checks.has(item.id) && !item.all_day && sameInstant(item.due_at, alert.due)) {
    const late = Math.floor(minute - Date.parse(alert.due) / 60000);
    const valid = () => !pending && taskRun.get() === run && claimedAccountId() === run.owner;
    return (
      <View style={[panel, styles.running]}>
        <Txt variant="smallStrong" tone="accent">{kindCopy.appointment}{late > 0 ? ' · ' + kindCopy.late(late) : ''}</Txt>
        <Txt variant="bodyStrong" numberOfLines={2}>{item.title}</Txt>
        <View style={styles.actions}>
          <RunAction icon="square" label={copy.stop} a11y={copy.end}
            onPress={() => execute('stop_run_focus', preview.key)} />
          <RunAction icon="check" label={kindCopy.complete} a11y={kindCopy.complete} onPress={() => {
            const live = queryClient.getQueryData<Task[]>(keys.tasks)?.find(t => t.id === alert.id);
            const kinds = liveKinds();
            if (valid() && live && !live.completed_at && !live.all_day && sameInstant(live.due_at, alert.due)
              && kinds.checks.has(live.id)) complete(live);
          }} />
          <RunAction icon="play" label={kindCopy.resume} a11y={kindCopy.resume} accent onPress={() => {
            if (!valid()) return;
            if (!run.session) return start();
            const mod = getSessionModSnapshot();
            if (mod.id === run.session && mod.pausedAt !== null) togglePause();
          }} />
        </View>
      </View>
    );
  }
  const total = rest?.totalRounds, left = rest?.remainingRounds;
  // The task was deleted in its set or break: no set of it is counted or offered. An undo brings its name and sets back.
  const gone = !preview.current && !targetName;
  const state = resting ? '휴식 중' : run.session ? (isPaused ? '일시정지 중' : '집중 중') : undefined;
  const sets = gone ? null : resting ? (total && left ? pomoCopy.resting(total - left + 1, total) : null)
    : planSet && run.session ? pomoCopy.set(planSet.current, planSet.total) : null;
  const pause = isPaused ? (alert ? kindCopy.resume : copy.resume) : copy.pause;
  return (
    <View style={[panel, styles.running]}>
      <View style={styles.line}>
        <Txt variant="smallStrong" tone="accent" tabular>{copy.progress(run.index + 1, run.steps.length)}</Txt>
        <Txt variant="bodyStrong" numberOfLines={2} style={styles.title}>{preview.current ?? targetName ?? state}</Txt>
      </View>
      {sets ? <Txt variant="small" tone="muted" tabular>{sets}</Txt> : null}
      {caption}
      <View style={styles.actions} pointerEvents={pending ? 'none' : 'auto'}>
        {resting ? <>
          {gone ? null : <RunAction icon="play" label={pomoCopy.startNow} a11y={pomoCopy.startNow} accent
            onPress={() => startFor({ taskId: run.steps[run.index].id, autoStart: true })} />}
          <RunAction icon="skip-forward" label={pomoCopy.nextTask} a11y={pomoCopy.nextTask} onPress={start} />
        </> : run.session ? <>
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
  starts: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  startAll: { flexGrow: 1, flexShrink: 1 },
  startLine: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 48, paddingHorizontal: space.lg },
  // The width of the checkboxes below, so the words line up with the titles.
  startIcon: { width: 22, alignItems: 'center' },
  panel: { marginHorizontal: space.md, marginVertical: 3, paddingHorizontal: space.md, borderRadius: radius.md, minHeight: 44 },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  title: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1, minWidth: 0 },
  running: { paddingVertical: space.sm, gap: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, alignItems: 'center' },
});
