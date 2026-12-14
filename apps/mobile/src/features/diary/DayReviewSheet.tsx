import { useIsFetching } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Button, Chip, Icon, type IconName, SelectBox, Txt } from '@/components/ui';
import { useFocusSessions } from '@/data/focus';
import { useHabitLogsMap, useHabits } from '@/data/habits';
import { keys } from '@/data/keys';
import { useDoneOn } from '@/data/tasks';
import { weeklyFocusStats } from '@/features/focus/model';
import { dayMet } from '@/features/habits/goal';
import { toggleSelected } from '@/features/tasks/batchUndo';
import { groupDoneToday } from '@/features/tasks/doneGrouping';
import { formatDurationMinutes, logicalToday, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { radius, space, useTheme } from '@/theme';

import { REVIEW_STARTERS, reviewLine } from './dayReview';
import { useRewriteStatus } from './rewriteStore';

interface ReviewGroup {
  title: string;
  icon: IconName;
  rows: { line: string; label: string }[];
}

/** Only mounted while the sheet is open. Uses the same completion, goal and logical-day rules as the tabs. */
export function DayReview({ date, today, timeZone, dayStartHour, onCancel, onAppend, onRewrite }: {
  date: string;
  today: Temporal.PlainDate;
  timeZone: string;
  dayStartHour: number;
  onCancel: () => void;
  onRewrite: () => void;
  onAppend: (lines: string[], starter: string | null) => void;
}) {
  const { colors } = useTheme();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [starter, setStarter] = useState<string | null>(null);
  const rewrite = useRewriteStatus(date);
  const done = useDoneOn(date);
  const loadingDone = useIsFetching({ queryKey: keys.doneOn(date, dayStartHour) });
  const { data: habits, isLoading: loadingHabits } = useHabits();
  const { data: sessions, isLoading: loadingFocus } = useFocusSessions();
  const live = useMemo(() => (habits ?? []).filter(habit => !habit.archived_at), [habits]);
  const logs = useHabitLogsMap(live);
  const groups = useMemo(() => {
    const day = Temporal.PlainDate.from(date);
    const dayOffset = today.until(day, { largestUnit: 'days' }).days;
    const result: ReviewGroup[] = [];
    const add = (title: string, icon: IconName, kind: Parameters<typeof reviewLine>[0], labels: string[]) => {
      const rows = [...new Set(labels.map(s => s.replace(/\s+/g, ' ').trim()))].map(label => ({ label, line: reviewLine(kind, label) }));
      if (rows.length) result.push({ title, icon, rows });
    };
    add('완료한 일', 'check-square', '완료', groupDoneToday(done).map(group => group.item.completion.task.title));
    const met = live.filter(habit => {
      const on = habit.timezone === timeZone ? date : logicalToday(habit.timezone, dayStartHour).add({ days: dayOffset }).toString();
      return dayMet(habit, logs.get(habit.id)?.logs.find(log => log.log_date === on));
    });
    add('달성한 습관', 'repeat', '습관', met.map(habit => habit.name));
    const focus = weeklyFocusStats(sessions ?? [], day, timeZone, dayStartHour).days.at(-1);
    if (focus?.count) {
      const duration = focus.minutes ? formatDurationMinutes(focus.minutes) : '1분 미만';
      add('집중', 'clock', '집중', [duration + ' · ' + focus.count + '회']);
    }
    return result;
  }, [date, today, done, live, timeZone, dayStartHour, logs, sessions]);
  const loading = loadingDone > 0 || loadingHabits || loadingFocus || live.some(h => logs.get(h.id)?.logsPending);
  const selected = groups.flatMap(group => group.rows.filter(row => picked.has(row.line)).map(row => row.line));
  return (
    <>
      <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        {rewrite !== 'loading' ? (
          <Chip icon={rewrite === 'done' ? 'check-circle' : 'feather'}
            label={rewrite === 'done' ? '다시 쓴 글 보기' : rewrite === 'draft' ? '우정잉 일기 이어 쓰기' : '우정잉 일기 쓰기'}
            onPress={onRewrite} style={{ alignSelf: 'flex-start', minHeight: 40 }} />
        ) : null}
        {groups.length === 0 ? (
          <Txt variant="small" tone="muted">{loading ? '기록을 불러오는 중…' : '이날 가져올 수 있는 기록이 없습니다.'}</Txt>
        ) : null}
        {groups.map(group => (
          <View key={group.title}>
            <View style={styles.heading}>
              <Icon name={group.icon} size={15} color={colors.textMuted} />
              <Txt variant="smallStrong" tone="muted">{group.title}</Txt>
            </View>
            {group.rows.map(({ line, label }) => {
              const checked = picked.has(line);
              return (
                <Pressable key={line} accessibilityRole="checkbox" accessibilityLabel={group.title + ', ' + label}
                  accessibilityState={{ checked }} onPress={() => { haptic.tap(); setPicked(prev => toggleSelected(prev, line)); }}
                  style={({ pressed }) => [styles.row, checked && { backgroundColor: colors.accentSoft }, pressed && { opacity: 0.65 }]}>
                  <SelectBox selected={checked} size={20} />
                  <Txt style={{ flex: 1 }}>{label}</Txt>
                </Pressable>
              );
            })}
          </View>
        ))}
        <View>
          <View style={styles.heading}>
            <Icon name="edit-3" size={15} color={colors.textMuted} />
            <Txt variant="smallStrong" tone="muted">한 줄 이어 쓰기</Txt>
          </View>
          <View style={styles.starters}>
            {REVIEW_STARTERS.map(text => (
              <Chip key={text} label={text + '…'} selected={starter === text} style={{ minHeight: 38 }}
                onPress={() => setStarter(prev => prev === text ? null : text)} />
            ))}
          </View>
        </View>
      </ScrollView>
      <View style={styles.actions}>
        <Button label="취소" kind="secondary" onPress={onCancel} style={{ flex: 1 }} />
        <Button label="일기 끝에 추가" disabled={!selected.length && !starter}
          onPress={() => onAppend(selected, starter)} style={{ flex: 2 }} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  content: { gap: space.lg, paddingBottom: space.sm },
  heading: { flexDirection: 'row', gap: space.sm, alignItems: 'center', marginBottom: space.xs },
  row: { flexDirection: 'row', gap: space.md, alignItems: 'center', minHeight: 44, padding: space.sm, borderRadius: radius.md },
  starters: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingTop: space.xs },
  actions: { flexDirection: 'row', gap: space.sm, paddingTop: space.md },
});
