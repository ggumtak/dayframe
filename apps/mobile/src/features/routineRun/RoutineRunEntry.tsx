import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Button, Row, Sheet, Txt } from '@/components/ui';
import { useHabits } from '@/data/habits';
import { useHabitMetaMap } from '@/features/habits/habitMeta';
import { formatDuration } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { radius, space, useTheme } from '@/theme';

import guard from '../../../modules/focus-app-guard';
import { stepLengthLabel } from './plan';
import { finishRunStep, planHabits, routineRunsAvailable, startRoutineRun, stepsFrom, stopRoutineRun, useRoutineRun, useRunClock } from './run';

/**
 * Routine runs on 오늘 and 집중: while one is going, its routine, clock and the two ways out; otherwise a way to
 * start one, shown once some habit has an app or a length set.
 */
export function RoutineRunEntry() {
  const { colors } = useTheme();
  const run = useRoutineRun();
  const clock = useRunClock(run);
  const { data: habits } = useHabits();
  const meta = useHabitMetaMap();
  const [choosing, setChoosing] = useState(false);
  if (!routineRunsAvailable()) return null;

  if (run.active) {
    const timed = run.endsAt > 0;
    return (
      <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={styles.head}>
          <Txt variant="eyebrow" tone="accent" accessibilityRole="header">루틴 {run.index + 1}/{run.total}</Txt>
          <Txt variant="smallStrong" tone="muted" tabular>{formatDuration(clock)}{timed ? ' 남음' : ''}</Txt>
        </View>
        <Txt variant="bodyStrong" numberOfLines={1}>{run.name}</Txt>
        {run.next ? <Txt variant="small" tone="muted" numberOfLines={1}>다음: {run.next}</Txt> : null}
        <View style={styles.actions}>
          <Button label="완료" icon="check" kind="secondary" style={{ flex: 1 }} onPress={() => { haptic.success(); finishRunStep(); }} />
          <Button label="종료" kind="ghost" onPress={() => { haptic.tap(); stopRoutineRun(); }} />
        </View>
      </View>
    );
  }

  const configured = (habits ?? []).some((habit) => !habit.archived_at && (meta[habit.id]?.app || meta[habit.id]?.minutes));
  if (!configured) return null;
  // Read when the sheet opens, so it lists what is still open at that moment.
  const startable = choosing ? planHabits().filter((habit) => habit.open) : [];
  return (
    <View style={styles.entry}>
      <Button label="루틴 시작" icon="play" kind="secondary" onPress={() => { haptic.tap(); setChoosing(true); }} />
      <Sheet visible={choosing} onClose={() => setChoosing(false)} title="어느 루틴부터 시작할까요?">
        <ScrollView style={{ maxHeight: 380 }}>
          {startable.map((habit) => {
            const following = stepsFrom(habit.id).length - 1;
            const detail = [meta[habit.id]?.appLabel, stepLengthLabel(habit.minutes), following > 0 ? `이어서 ${following}개` : null]
              .filter(Boolean).join(' · ');
            return (
              <Row
                key={habit.id} icon="play" label={habit.name} detail={detail}
                onPress={() => {
                  setChoosing(false);
                  if (startRoutineRun(habit.id)) haptic.success();
                }} />
            );
          })}
          {startable.length ? null : <Txt tone="muted">오늘 할 루틴이 남아 있지 않아요.</Txt>}
        </ScrollView>
        {guard?.listenerEnabled && !guard.listenerEnabled() ? (
          <Txt variant="small" tone="muted">다른 앱의 알림도 숨기려면 설정 &gt; 집중 앱 차단에서 알림 접근을 허용해 주세요.</Txt>
        ) : null}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  entry: { paddingHorizontal: space.lg, paddingTop: space.sm },
  card: { marginHorizontal: space.lg, marginTop: space.sm, padding: space.md, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, gap: space.xs },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingTop: space.sm },
});
