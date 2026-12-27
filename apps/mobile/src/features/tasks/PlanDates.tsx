import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Button, Icon, Txt } from '@/components/ui';
import { formatDurationMinutes, type PlainDate, weekdayName } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { nextOccurrence, type Task } from '@/lib/shared';
import { radius, space, useTheme } from '@/theme';

import { dayLoad, type DayEntries, planDays } from './planningDays';
import { taskA11yLabel } from './priority';
import { PriorityMark } from './PriorityMark';
import { dayWord } from './todayList';

type Load = ReturnType<typeof dayLoad>;

function estimate(load: Load) {
  return load.minutes ? formatDurationMinutes(load.minutes) + (load.unknown ? '+' : '') : '';
}

function spoken(load: Load) {
  return [
    `일정 ${load.count}개`,
    load.previews ? `반복 예정 ${load.previews}개 포함` : '',
    load.minutes ? '예상 ' + formatDurationMinutes(load.minutes) : '',
    load.unknown ? `소요 시간 없는 일정 ${load.unknown}개` : '',
  ].filter(Boolean).join(', ');
}

export function DayEstimate({ entry }: { entry: DayEntries }) {
  const { colors } = useTheme();
  const load = dayLoad(entry);
  if (!load.minutes) return null;
  return (
    <View style={styles.estimate} accessible accessibilityLabel={spoken(load)}>
      <Icon name="clock" size={13} color={colors.textMuted} />
      <Txt variant="caption" tabular tone="muted" numberOfLines={1} style={{ flexShrink: 1 }}>{estimate(load)}</Txt>
    </View>
  );
}

/** A relative scale for unfinished item counts, with durations shown separately. */
export function PlanDates({ dates, today, entries, value, onPick }: {
  dates: readonly PlainDate[];
  today: PlainDate;
  entries: ReadonlyMap<string, DayEntries>;
  /** Undefined for navigation, nullable selected day for the assignment picker. */
  value?: string | null;
  onPick: (date: PlainDate) => void;
}) {
  const { colors } = useTheme();
  const days = dates.map(date => ({ date, load: dayLoad(entries.get(date.toString())) }));
  const peak = Math.max(1, ...days.map(d => d.load.count));
  const tomorrow = today.add({ days: 1 });
  const picking = value !== undefined;
  const previews = days.reduce((total, day) => total + day.load.previews, 0);
  return (
    <View>
      <Txt variant="smallStrong" tone="muted" style={{ marginBottom: space.sm }}>
        {picking ? '앞으로 7일 일정' : '남은 일정'} {days.reduce((total, day) => total + day.load.count, 0)}개{previews ? ` · 반복 예정 ${previews}개 포함` : ''}
      </Txt>
      {days.map(({ date, load }) => {
        const key = date.toString();
        const selected = value === key;
        const name = date.equals(today) ? '오늘' : date.equals(tomorrow) ? '내일' : `${date.month}/${date.day}`;
        const label = `${date.month}월 ${date.day}일 ${weekdayName(date)}요일`;
        return (
          <Pressable key={key} accessibilityRole={picking ? 'radio' : 'button'}
            accessibilityLabel={`${label}, ${spoken(load)}, ${picking ? '날짜 선택' : '일정 보기'}`}
            accessibilityState={picking ? { checked: selected } : undefined}
            onPress={() => { haptic.tap(); onPick(date); }}
            style={({ pressed }) => [styles.row, { backgroundColor: selected ? colors.accentSoft : pressed ? colors.surfaceMuted : 'transparent' }]}>
            <Txt variant="smallStrong" tone={selected || date.equals(today) ? 'accent' : 'default'} tabular style={styles.date}>
              {name} ({weekdayName(date)})
            </Txt>
            <View style={styles.info}>
              <View style={styles.summary}>
                <Txt variant="smallStrong" tone={load.count ? 'default' : 'muted'} tabular>
                  {load.count ? `${load.count}개` : '일정 없음'}
                </Txt>
                {load.minutes > 0 ? <Txt variant="small" tabular tone="muted">{estimate(load)}</Txt> : null}
              </View>
              <View style={[styles.track, { backgroundColor: colors.surfaceMuted }]}>
                <View style={[styles.bar, { backgroundColor: colors.accent, width: `${100 * load.count / peak}%` }]} />
              </View>
            </View>
            <Icon name={picking ? selected ? 'check-circle' : 'circle' : 'chevron-right'}
              color={selected ? colors.accentText : colors.textFaint} size={17} />
          </Pressable>
        );
      })}
      {days.some(day => day.load.minutes && day.load.unknown) ? (
        <Txt variant="caption" tone="muted" style={{ marginTop: space.xs }}>+는 소요 시간을 입력하지 않은 일정도 있다는 뜻이에요.</Txt>
      ) : null}
    </View>
  );
}

/** Each date is an explicit choice. Changing the item resets the selection, including after midnight. */
export function AssignDate({ task, projectName, remaining, today, allOpenTasks, onSkip, onAssign }: {
  task: Task; projectName?: string; remaining: number; today: PlainDate; allOpenTasks: Task[];
  onSkip: () => void; onAssign: (date: PlainDate) => void;
}) {
  const { colors } = useTheme();
  const [picked, setPicked] = useState<PlainDate | null>(null);
  const dates = useMemo(() => Array.from({ length: 7 }, (_, days) => today.add({ days })), [today]);
  const entries = useMemo(
    () => planDays(allOpenTasks, dates[0], dates[6], today.toString(), nextOccurrence),
    [dates, today, allOpenTasks],
  );
  const day = picked ? dayWord(picked, today.until(picked).days) : '';
  return (
    <>
      <ScrollView keyboardShouldPersistTaps="handled" style={{ flexShrink: 1 }}>
        <View style={[styles.task, { backgroundColor: colors.surfaceMuted }]}>
          <Txt variant="caption" tone="muted" tabular numberOfLines={1}>
            날짜 없는 일 {remaining}개 남음{task.duration_minutes ? ' · 예상 ' + formatDurationMinutes(task.duration_minutes) : ''}{projectName ? ' · #' + projectName : ''}
          </Txt>
          <Txt variant="bodyStrong" accessibilityLiveRegion="polite" accessibilityLabel={taskA11yLabel(task.title, task.priority)}>
            <PriorityMark priority={task.priority} />{task.title}
          </Txt>
        </View>
        <PlanDates dates={dates} today={today} entries={entries} value={picked?.toString() ?? null} onPick={setPicked} />
      </ScrollView>
      <View style={styles.actions}>
        <Button kind="secondary" label={remaining > 1 ? '건너뛰기' : '닫기'} onPress={onSkip} style={{ paddingHorizontal: space.md }} />
        <Button label={picked ? day + '로 정하기' : '날짜를 골라 주세요'} disabled={!picked}
          style={{ flex: 1, paddingHorizontal: space.sm }} onPress={() => { if (picked) onAssign(picked); }} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  estimate: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm,
    paddingHorizontal: space.sm, borderRadius: radius.md, minHeight: 50 },
  date: { minWidth: 74 },
  info: { flex: 1, gap: space.xs },
  summary: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 4 },
  track: { height: 5, borderRadius: 3, overflow: 'hidden' },
  bar: { height: 5, borderRadius: 3 },
  task: { padding: space.md, borderRadius: radius.md, gap: space.xs, marginBottom: space.md },
  actions: { flexDirection: 'row', gap: space.sm, marginTop: space.md },
});
