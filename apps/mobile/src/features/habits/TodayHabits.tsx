import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, type TextStyle, View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import Svg, { Circle } from 'react-native-svg';

import { Icon, Txt } from '@/components/ui';
import { periodProgress, useHabitActions, type useHabitDetails } from '@/data/habits';
import { rewardHabitCheckIn, undoRpgReward } from '@/features/rpg/store';
import { haptic } from '@/lib/haptics';
import type { Habit, HabitLog } from '@/lib/shared';
import { space, type, useTheme } from '@/theme';

import { checkInLabel, checkInMessage, nextCheckIn } from './checkIn';
import { dayMet, dayTarget } from './goal';
import { HabitAdjustSheet, showHabitUndoToast } from './HabitCard';
import { useHabitMetaMap } from './habitMeta';

const SIZE = 40;
const STROKE = 1.5;
const R = (SIZE - STROKE * 2) / 2;
const LENGTH = 2 * Math.PI * R;

/**
 * One habit as a 40 px circle: its emoji (or first letter) inside a ring. A thin `control` ring while nothing is
 * logged, an arc for a partial day, and a check mark once today is complete.
 */
function HabitCircle({ habit, emoji, ratio, settled, weeklyGoalMet, onPress, onLongPress }: {
  habit: Habit; emoji?: string; ratio: number; settled: boolean; weeklyGoalMet: boolean; onPress: () => void; onLongPress: () => void;
}) {
  const { colors } = useTheme();
  const c = SIZE / 2;
  return (
    <Pressable
      accessibilityRole="checkbox" aria-checked={settled || (ratio > 0 ? 'mixed' : false)}
      accessibilityLabel={checkInLabel(habit, settled, weeklyGoalMet)}
      accessibilityHint="길게 눌러 전체 이름 보기"
      hitSlop={4} delayLongPress={350} onPress={onPress} onLongPress={onLongPress}
      style={({ pressed }) => [styles.habit, { opacity: pressed ? 0.7 : 1 }]}>
      <View style={styles.circle}>
        <Svg width={SIZE} height={SIZE} style={StyleSheet.absoluteFill}>
          {settled ? (
            <Circle cx={c} cy={c} r={R} fill={colors.accentRamp[0]} stroke={colors.accent} strokeWidth={STROKE} />
          ) : (
            <>
              <Circle cx={c} cy={c} r={R} fill="none" stroke={colors.control} strokeWidth={1} />
              {ratio > 0 ? (
                <Circle
                  cx={c} cy={c} r={R} fill="none" stroke={colors.accent} strokeWidth={STROKE * 1.4} strokeLinecap="round"
                  strokeDasharray={`${LENGTH * Math.min(1, ratio)} ${LENGTH}`} transform={`rotate(-90 ${c} ${c})`} />
              ) : null}
            </>
          )}
        </Svg>
        {emoji ? (
          <Text style={styles.emoji} allowFontScaling={false}>{emoji}</Text>
        ) : (
          <Text style={[type.smallStrong as TextStyle, { color: settled ? colors.text : colors.textMuted }]} allowFontScaling={false}>
            {Array.from(habit.name.trim())[0] ?? ''}
          </Text>
        )}
        {settled ? (
          <View pointerEvents="none" accessible={false}
            style={[styles.check, { backgroundColor: colors.accent, borderColor: colors.background }]}>
            <Icon name="check" size={10} color={colors.onAccent} />
          </View>
        ) : null}
      </View>
      <Txt variant="smallStrong" numberOfLines={2} style={styles.habitName}>{habit.name}</Txt>
      {weeklyGoalMet ? <Txt variant="caption" tone="muted">주간 달성</Txt> : null}
    </Pressable>
  );
}

/**
 * Today's habits in 오늘: one row of circles under a "습관" eyebrow, scrolling sideways when they overflow. A tap checks
 * in exactly as the habit card does (with 실행 취소); a long press shows the full name. Nothing when there are no habits.
 */
export function TodayHabits({ habits, details, dates, dailyList = false }: {
  habits: Habit[];
  details: ReturnType<typeof useHabitDetails>;
  dates: ReadonlyMap<string, string>;
  dailyList?: boolean;
}) {
  const { colors } = useTheme();
  const habitMeta = useHabitMetaMap();
  const actions = useHabitActions();
  const [adjusting, setAdjusting] = useState<{ habit: Habit; date: string; todayLog?: HabitLog } | null>(null);

  const [namedId, setNamedId] = useState<string | null>(null);
  const namedHabit = habits.find(habit => habit.id === namedId);
  if (!habits.length) return null;

  const adjustingLog = adjusting
    ? (details.get(adjusting.habit.id)?.logs ?? []).find((log) => log.log_date === adjusting.date)
    : undefined;

  const rows = habits.map((habit) => {
    const date = dates.get(habit.timezone);
    if (!date) return null;
    const logs = details.get(habit.id)?.logs ?? [];
    const todayLog = logs.find((log) => log.log_date === date);
    const todayCount = todayLog?.status === 'completed' ? todayLog.count : 0;
    const weekly = habit.cadence === 'weekly';
    const progress = weekly ? periodProgress(habit, logs, date) : todayCount;
    const settled = dayMet(habit, todayLog);
    const isMultiDaily = !weekly && habit.target_count > 1;
    const onLongPress = () => {
      haptic.medium();
      setNamedId(id => id === habit.id ? null : habit.id);
    };
    const onPress = () => {
      if (isMultiDaily && settled) {
        haptic.tap();
        setAdjusting({ habit, date, todayLog });
        return;
      }
      const prevStatus = todayLog?.status ?? null;
      const prevCount = todayLog?.count ?? 0;
      const next = nextCheckIn(habit, todayCount, progress);
      if (next.reaches) haptic.success();
      else haptic.light();
      actions.setLog({ habitId: habit.id, date, status: next.status, count: next.count });
      const streak = details.get(habit.id)?.stats?.current_streak ?? 0;
      const rpgToken = next.status === 'completed' && next.count > todayCount
        ? rewardHabitCheckIn(habit, { streak, todayIso: date, step: next.count })
        : null;
      showHabitUndoToast(checkInMessage(habit, progress, next.count), () => {
        undoRpgReward(rpgToken);
        actions.setLog({ habitId: habit.id, date, status: prevStatus, count: prevCount });
      });
    };
    if (dailyList) return (
      <Pressable key={habit.id} accessibilityRole="checkbox"
        accessibilityHint="길게 눌러 전체 이름 보기" accessibilityLabel={checkInLabel(habit, settled, false)}
        accessibilityState={{ checked: settled ? true : todayCount > 0 ? 'mixed' : false }}
        onPress={onPress} onLongPress={onLongPress}
        style={({ pressed }) => [styles.dailyRow, { opacity: pressed ? 0.65 : 1, borderBottomColor: colors.border }]}>
        <Icon name={settled ? 'check-circle' : 'circle'} size={21} color={settled ? colors.accent : colors.control} />
        <Txt variant="body" tone={settled ? 'muted' : undefined} style={{ flex: 1, textDecorationLine: settled ? 'line-through' : 'none' }}>{habit.name}</Txt>
        <Txt variant="caption" tone="muted">{isMultiDaily ? `${todayCount}/${habit.target_count}회` : '매일'}</Txt>
      </Pressable>
    );
    return <HabitCircle key={habit.id} habit={habit} emoji={habitMeta[habit.id]?.emoji}
      ratio={todayCount / dayTarget(habit)} settled={settled} weeklyGoalMet={weekly && progress >= habit.target_count}
      onPress={onPress} onLongPress={onLongPress} />;
  });

  return (
    <View style={dailyList ? undefined : styles.block}>
      {namedHabit ? <View style={[styles.nameBubble, { backgroundColor: colors.surfaceMuted }]}>
        <Txt variant="bodyStrong" style={{ flex: 1 }}>{namedHabit.name}</Txt>
        <Pressable accessibilityRole="button" accessibilityLabel="습관 상세 열기" hitSlop={8}
          onPress={() => { setNamedId(null); router.push({ pathname: '/habit/[id]', params: { id: namedHabit.id } }); }}>
          <Txt variant="smallStrong" tone="accent">상세</Txt>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="말풍선 닫기" hitSlop={8} onPress={() => setNamedId(null)}>
          <Icon name="x" size={16} color={colors.textMuted} />
        </Pressable>
      </View> : null}
      {dailyList ? rows : <>
        <Txt variant="eyebrow" tone="faint" accessibilityRole="header" style={styles.eyebrow}>습관</Txt>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>{rows}</ScrollView>
      </>}
      <HabitAdjustSheet
        visible={!!adjusting}
        onClose={() => setAdjusting(null)}
        habit={adjusting?.habit ?? null}
        date={adjusting?.date ?? ''}
        todayLog={adjustingLog}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  dailyRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, borderBottomWidth: StyleSheet.hairlineWidth },
  block: { paddingTop: space.xl },
  eyebrow: { paddingHorizontal: space.lg, paddingBottom: space.md },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingHorizontal: space.lg },
  habitName: { textAlign: 'center' },
  nameBubble: { flexDirection: 'row', alignItems: 'center', marginHorizontal: space.lg, padding: space.md, gap: space.md, borderRadius: 16 },
  habit: { width: 78, gap: space.xs, alignItems: 'center' },
  circle: { width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' },
  check: { position: 'absolute', right: 0, bottom: 0, width: 15, height: 15, borderRadius: 8, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  emoji: { fontSize: 18, lineHeight: 22, textAlign: 'center' },
});
