import { type ReactNode, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Divider, Icon, IconButton, Segmented, Txt } from '@/components/ui';
import { useHabits } from '@/data/habits';
import { habitDaysLabel, habitDaysList } from '@/features/dayType/model';
import { dayTypes } from '@/features/dayType/store';
import { HabitReminderTimeChips, REMINDERS_SUPPORTED, timeLabel } from '@/features/reminders/ReminderChips';
import { minutesLabel, normalizePomodoro } from '@/features/routineRun/durations';
import { RoutineRunSetup } from '@/features/routineRun/RoutineRunSetup';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { priorityLabel } from '@/features/tasks/priority';
import { PriorityPicker } from '@/features/tasks/PriorityPicker';
import { haptic } from '@/lib/haptics';
import type { HabitCadence } from '@/lib/shared';
import { space, useTheme } from '@/theme';

import { WAKE } from './chain';
import { HABIT_TIME_GROUPS, type HabitMeta, useHabitMetaMap } from './habitMeta';
import { habitTimeGroup } from './layout';
import { weekdaysLabel } from './schedule';
import { HabitDaysPicker, HabitWeekdaysPicker, StartCondition } from './StartCondition';
import { isCompatibleParentDays } from './startConditionFilter';

/** The part of a habit's settings a link can open it on. */
export type HabitSettingPart = 'days' | 'run';

/** A setting's name and what it is set to. It opens what is behind it: a page, or with `expanded` its own controls. */
export function SettingLine({ title, value, tone = 'muted', expanded, onPress }: {
  title: string; value?: string; tone?: 'muted' | 'danger'; expanded?: boolean; onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={value ? `${title}, ${value}` : title} aria-expanded={expanded}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      style={({ pressed }) => [styles.line, pressed && { backgroundColor: colors.surfaceMuted }]}>
      <View style={styles.words}>
        <Txt style={styles.word}>{title}</Txt>
        {value ? <Txt variant="small" tone={tone} tabular numberOfLines={2} style={styles.word}>{value}</Txt> : null}
      </View>
      <Icon name={expanded === undefined ? 'chevron-right' : expanded ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textMuted} />
    </Pressable>
  );
}

/**
 * A setting that unfolds in place. Folding only hides its controls: a time, an app or a subject half chosen inside is
 * still there when it is opened again.
 */
export function SettingFold({ title, value, tone, first, startOpen = false, held = false, flush = false, onOpen, children }: {
  title: string; value?: string; tone?: 'muted' | 'danger'; first?: boolean; startOpen?: boolean;
  /** Stays open, for a choice that still waits for its button. */
  held?: boolean;
  /** What is inside is more lines, a step further in. */
  flush?: boolean;
  onOpen?: () => void;
  children: ReactNode;
}) {
  const [unfolded, setUnfolded] = useState(startOpen);
  const [seen, setSeen] = useState(startOpen || held);
  const open = unfolded || held;
  return (
    <View>
      {first ? null : <Divider inset={space.lg} />}
      <SettingLine title={title} value={value} tone={tone} expanded={open} onPress={() => {
        setSeen(true);
        setUnfolded(!open);
        if (!open) onOpen?.();
      }} />
      {seen ? <View style={!open ? styles.hidden : flush ? styles.lines : styles.body}>{children}</View> : null}
    </View>
  );
}

export const goalLabel = (cadence: HabitCadence, target: number) => `${cadence === 'daily' ? '매일' : '매주'} ${target}회`;

/** 매일 or 매주, and how many times. The owner of the values decides what saves them and when. */
export function GoalFields({ cadence, target, max, disabled = false, onCadence, onTarget }: {
  cadence: HabitCadence; target: number; max: number; disabled?: boolean;
  onCadence: (cadence: HabitCadence) => void;
  /** Given a step from the latest value, so that two quick presses are two steps. */
  onTarget: (step: (current: number) => number) => void;
}) {
  const { colors } = useTheme();
  const step = (name: 'minus' | 'plus', label: string, next: (current: number) => number) => (
    <IconButton
      name={name} label={label} disabled={disabled || next(target) === target} color={colors.text}
      style={[styles.step, { backgroundColor: colors.surfaceMuted }]}
      onPress={() => {
        haptic.tap();
        onTarget(next);
      }} />
  );
  return (
    <View style={styles.goal}>
      <Segmented<HabitCadence> tall
        value={cadence} onChange={onCadence}
        options={[{ value: 'daily', label: '매일' }, { value: 'weekly', label: '매주' }]} />
      <View style={styles.target}>
        <Txt style={styles.grow}>목표</Txt>
        {step('minus', '목표 줄이기', (current) => Math.max(1, current - 1))}
        <Txt variant="heading" tabular style={styles.count} accessibilityLiveRegion="polite">{target}회</Txt>
        {step('plus', '목표 늘리기', (current) => Math.min(max, current + 1))}
      </View>
    </View>
  );
}

/** What a habit is set to, in the words its rows and its one-line summary use. */
export function useHabitSettingWords(meta: HabitMeta, id?: string) {
  const { data: habits } = useHabits();
  const all = useHabitMetaMap();
  const { startOfWeek } = usePersonalPrefs();
  const { custom, hiddenBuiltins } = dayTypes.useValue();
  const { after } = meta;
  const parent = after && after !== WAKE ? habits?.find((habit) => habit.id === after && !habit.archived_at) : undefined;
  const known = new Set((habits ?? []).map((habit) => habit.id));
  // A habit that follows another is in that habit's part of the day.
  const group = after === WAKE ? 'morning'
    : parent ? habitTimeGroup(parent.id, (key) => all[key], known)
      : id ? habitTimeGroup(id, (key) => all[key], known) : meta.timeOfDay ?? 'anytime';
  const pomodoro = meta.pomodoro ? normalizePomodoro(meta.pomodoro) : null;
  const length = pomodoro
    ? pomodoro.subjects && pomodoro.subjects.length >= 2
      ? `${pomodoro.focus}/${pomodoro.rest} 번갈아 ${pomodoro.subjects.length}과목`
      : `${pomodoro.focus}/${pomodoro.rest} 뽀모도로`
    : meta.minutes ? minutesLabel(meta.minutes) : '';
  const kinds = habitDaysList(meta.days).length > 0;
  const weekdays = weekdaysLabel(meta.weekdays, startOfWeek);
  const time = [
    HABIT_TIME_GROUPS.find((item) => item.key === group)?.label ?? '언제든',
    after === WAKE ? '기상 후' : parent ? `↳ ${parent.name}` : '',
  ].filter(Boolean).join(' · ');
  const lost = !!after && after !== WAKE && !!habits && (!parent || !isCompatibleParentDays(meta.days, all[parent.id]?.days));
  const run = [length, meta.appLabel ?? ''].filter(Boolean).join(' · ');
  const days = [kinds || !weekdays ? habitDaysLabel(meta.days, custom, hiddenBuiltins) : '', weekdays].filter(Boolean).join(' · ');
  return {
    days, time, run: run || '직접 완료',
    /** '' for the usual. */
    runs: run,
    /** What it starts after is gone, or is not done on the same days. */
    lost,
    /** Only what is not the usual, after the time of day. */
    summary: [time, kinds || weekdays ? days : '', run].filter(Boolean).join(' · '),
  };
}

/** Everything a habit can be set to beyond its name and goal, one line each. Shared by 새 습관 and 습관 설정. */
export function HabitSettingFolds({ id, name, meta, cadence, target, reminder, onChange, onReminder, first = false, startOpen }: {
  /** Absent while the habit is still being made. */
  id?: string;
  name: string; meta: HabitMeta; cadence: HabitCadence; target: number; reminder: string | null | undefined;
  onChange: (patch: Partial<HabitMeta>) => void; onReminder: (time: string | null) => void;
  first?: boolean; startOpen?: HabitSettingPart;
}) {
  const { timeFormat } = usePersonalPrefs();
  const words = useHabitSettingWords(meta, id);
  const priority = meta.priority ?? 4;
  const { width, fontScale } = useWindowDimensions();
  return (
    <>
      <SettingFold title="할 날과 요일" value={words.days} first={first} startOpen={startOpen === 'days'}>
        <HabitDaysPicker value={meta.days} onChange={(days) => onChange({ days })} />
        <HabitWeekdaysPicker
          value={meta.weekdays} days={meta.days} cadence={cadence} target={target}
          onChange={(weekdays) => onChange({ weekdays })} />
      </SettingFold>
      <SettingFold title="시간대, 이어서 시작" value={words.time} tone={words.lost ? 'danger' : 'muted'}>
        <StartCondition
          id={id} time={meta.timeOfDay ?? 'anytime'} after={meta.after} days={meta.days}
          onChange={(timeOfDay, after) => onChange({ timeOfDay, after })} />
      </SettingFold>
      {REMINDERS_SUPPORTED ? (
        <SettingFold title="알림" value={reminder ? timeLabel(reminder, timeFormat) : '꺼짐'}>
          <HabitReminderTimeChips value={reminder} onChange={onReminder} />
        </SettingFold>
      ) : null}
      <SettingFold title="루틴 실행" value={words.run} startOpen={startOpen === 'run'}>
        <RoutineRunSetup
          heading={false} value={meta} habitName={name} excludeHabitId={id}
          onChange={({ app, appLabel, minutes, pomodoro }) => onChange({ app, appLabel, minutes, pomodoro })} />
      </SettingFold>
      <SettingFold title="우선순위" value={priorityLabel(priority)}>
        <PriorityPicker value={priority} layout={width / fontScale < 300 ? 'list' : 'row'} onChange={(next) => onChange({ priority: next })} />
      </SettingFold>
    </>
  );
}

const styles = StyleSheet.create({
  line: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.sm },
  words: { flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: space.md },
  word: { flexShrink: 1 },
  body: { gap: space.lg, paddingHorizontal: space.lg, paddingTop: space.xs, paddingBottom: space.lg },
  lines: { paddingLeft: space.lg },
  hidden: { display: 'none' },
  goal: { gap: space.md },
  target: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  grow: { flex: 1 },
  count: { minWidth: 52, textAlign: 'center' },
  step: { width: 48, height: 48, borderRadius: 24 },
});
