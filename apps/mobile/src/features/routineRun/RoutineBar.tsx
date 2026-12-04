import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Icon, type IconName, Row, Sheet, Txt } from '@/components/ui';
import { useHabitDetails, useHabits } from '@/data/habits';
import { dayTypes, kindOfDate } from '@/features/dayType/store';
import { useHabitMetaMap } from '@/features/habits/habitMeta';
import { habitDisplayOrder } from '@/features/habits/layout';
import { habitDayStatus } from '@/features/habits/schedule';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { formatDuration, logicalToday } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { CARD_GAP, CARD_INSET, radius, space, useTheme } from '@/theme';

import guard from '../../../modules/focus-app-guard';
import { type PlanHabit, routineBarChoices, runPhaseLabel, stepLabel, WAKE_ANCHOR } from './plan';
import {
  finishRunStep, planHabits, routinePauseAvailable, routineRunsAvailable, startRoutineRun, stepsFrom, stopRoutineRun, toggleRoutinePause,
  useRoutineRun, useRunClock,
} from './run';

/** Today's habits as the routine planner sees them, kept live from the loaded habits and their logs. */
function useLivePlanHabits(): PlanHabit[] {
  const { data: habits } = useHabits();
  const live = useMemo(() => (habits ?? []).filter((habit) => !habit.archived_at), [habits]);
  const details = useHabitDetails(live);
  const meta = useHabitMetaMap();
  const { dayStartHour } = usePersonalPrefs();
  const dayTypeState = dayTypes.useValue();
  const kindOf = useMemo(() => kindOfDate(dayTypeState), [dayTypeState]);
  return useMemo(() => habitDisplayOrder(live, (id) => meta[id], (habits ?? []).map((habit) => habit.id)).map((habit) => {
    const date = logicalToday(habit.timezone, dayStartHour).toString();
    const log = details.get(habit.id)?.logs.find((item) => item.log_date === date);
    const info = meta[habit.id];
    return {
      id: habit.id, name: habit.name, after: info?.after, app: info?.app, minutes: info?.minutes, pomodoro: info?.pomodoro,
      open: habitDayStatus(habit, info, log, date, kindOf(date)) === 'open',
    };
  }), [live, habits, details, meta, dayStartHour, kindOf]);
}

const startWakeRoutine = () => {
  haptic.tap();
  router.navigate({ pathname: '/habits', params: { after: WAKE_ANCHOR, chainRun: String(Date.now()) } });
};

/** A compact icon-and-label action of the running routine; `accent` is outlined in the accent, never filled. */
function RunAction({ icon, label, a11y, accent = false, onPress }: {
  icon: IconName; label: string; a11y: string; accent?: boolean; onPress: () => void;
}) {
  const { colors } = useTheme();
  const tint = accent ? colors.accentText : colors.textMuted;
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={a11y} hitSlop={6} onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        { borderColor: accent ? colors.accent : 'transparent', backgroundColor: pressed ? colors.surfaceMuted : 'transparent' },
      ]}>
      <Icon name={icon} size={13} color={tint} />
      <Txt variant="smallStrong" style={{ color: tint }}>{label}</Txt>
    </Pressable>
  );
}

/**
 * One compact line for routines (오늘, 집중), shown only when there is one to run today: the 기상 루틴 while any of it
 * is open (`wake`), and app-linked routine runs where the device has the routine engine. While a run is going it shows
 * the routine, its live clock, 완료 and 종료.
 */
export function RoutineBar({ wake = true }: { wake?: boolean }) {
  const { colors } = useTheme();
  const run = useRoutineRun();
  const clock = useRunClock(run);
  const habits = useLivePlanHabits();
  const meta = useHabitMetaMap();
  const [choosing, setChoosing] = useState(false);
  const { wakeOpen, startable } = routineBarChoices(habits, { wake, appRuns: routineRunsAvailable() });

  if (run.active) {
    const timed = run.endsAt > 0;
    const paused = run.pausedAt > 0;
    // Two lines: the routine and its clock, then where the run stands and its actions, so neither the name nor the
    // status is cut to a few letters at 360 dp. 완료 is outlined: the FAB stays the screen's one filled button.
    return (
      <View style={[styles.bar, styles.runBar, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={styles.line}>
          <Icon name={paused ? 'pause-circle' : 'play-circle'} size={16} color={paused ? colors.textMuted : colors.accentText} />
          <Txt variant="smallStrong" numberOfLines={1} style={styles.text}>{run.name}</Txt>
          <Txt
            variant="smallStrong" tone={paused ? 'muted' : 'default'} tabular
            accessibilityLabel={(paused ? '일시정지, ' : '') + (timed ? `${formatDuration(clock)} 남음` : `${formatDuration(clock)} 지남`)}>
            {formatDuration(clock)}
          </Txt>
        </View>
        <Txt variant="meta" tone="muted" numberOfLines={1} tabular style={styles.status}>
          {(paused ? '일시정지 · ' : '') + (runPhaseLabel(run) ? runPhaseLabel(run) + ' · ' : '') + `루틴 ${run.index + 1}/${run.total}`
              + (run.next ? ` · 다음 ${run.next}` : '')}
        </Txt>
        <View style={styles.actions}>
          {routinePauseAvailable() ? (
            <RunAction
              icon={paused ? 'play' : 'pause'} label={paused ? '다시 시작' : '일시정지'} a11y={paused ? '루틴 다시 시작' : '루틴 일시정지'}
              onPress={() => { haptic.tap(); toggleRoutinePause(paused); }} />
          ) : null}
          <RunAction
            icon="check" label="완료" a11y={run.name + ' 완료'} accent
            onPress={() => { haptic.success(); finishRunStep(); }} />
          <RunAction icon="square" label="종료" a11y="루틴 종료" onPress={() => { haptic.tap(); stopRoutineRun(); }} />
        </View>
      </View>
    );
  }

  if (!wakeOpen && !startable.length) return null;
  const label = wakeOpen ? '기상 루틴' : '루틴 시작';
  const left = wakeOpen || startable.length;
  // Read when the sheet opens, so it lists what is still open at that moment.
  const choices = choosing ? planHabits().filter((habit) => habit.open) : [];
  return (
    <>
      <Pressable
        accessibilityRole="button" accessibilityLabel={`${label}, ${left}개 남음`}
        onPress={() => {
          if (startable.length) {
            haptic.tap();
            setChoosing(true);
          } else {
            startWakeRoutine();
          }
        }}
        style={({ pressed }) => [styles.bar, { backgroundColor: colors.surface, borderColor: colors.border, opacity: pressed ? 0.7 : 1 }]}>
        <Icon name={wakeOpen ? 'sunrise' : 'play-circle'} size={16} color={colors.accentText} />
        <Txt variant="smallStrong" numberOfLines={1}>{label}</Txt>
        <Txt variant="small" tone="faint" tabular style={styles.text} numberOfLines={1}>{`${left}개 남음`}</Txt>
        <Icon name="chevron-right" size={16} color={colors.textFaint} />
      </Pressable>
      <Sheet visible={choosing} onClose={() => setChoosing(false)} title="어느 루틴부터 시작할까요?">
        <ScrollView style={{ maxHeight: 380 }}>
          {wakeOpen ? (
            <Row
              icon="sunrise" label="기상 루틴" detail={`${wakeOpen}개 남음`}
              onPress={() => {
                setChoosing(false);
                startWakeRoutine();
              }} />
          ) : null}
          {choices.map((habit) => {
            const following = stepsFrom(habit.id).length - 1;
            const detail = [meta[habit.id]?.appLabel, stepLabel(habit), following > 0 ? `이어서 ${following}개` : null]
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
          {choices.length || wakeOpen ? null : <Txt tone="muted">오늘 할 루틴이 남아 있지 않아요.</Txt>}
        </ScrollView>
        {guard?.listenerEnabled && !guard.listenerEnabled() ? (
          <Txt variant="small" tone="muted">다른 앱 알림을 숨기려면 설정 &gt; 앱 차단 · 루틴 허용 앱에서 알림 접근을 허용해 주세요.</Txt>
        ) : null}
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44,
    marginHorizontal: CARD_INSET, marginBottom: CARD_GAP, paddingHorizontal: space.md, paddingVertical: 6,
    borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth,
  },
  text: { flex: 1 },
  runBar: { flexDirection: 'column', alignItems: 'stretch', gap: 2, paddingTop: space.sm, paddingBottom: 6 },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  // Under the name, past the icon (16 + gap).
  status: { marginLeft: 16 + space.sm },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: space.xs, marginTop: 2 },
  action: {
    flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 32, paddingHorizontal: 10,
    borderRadius: radius.pill, borderWidth: 1,
  },
});
