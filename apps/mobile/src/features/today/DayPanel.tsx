import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { AileyCheer } from '@/components/AileyCheer';
import { Icon, type IconName, Txt } from '@/components/ui';
import { PICK_TITLE } from '@/features/insights/TodayResolution';
import { useFocusStatus, useStartTaskFocus } from '@/features/focus/runtime';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { formatDurationMinutes, formatMinutes, type PlainDate, weekdayName } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { taskA11yLabel } from '@/features/tasks/priority';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import type { Priority, Task } from '@/lib/shared';
import { radius, space, useTheme } from '@/theme';

/** One thing to do with the day: an icon and its name, two side by side. */
function Action({ label, icon, onPress }: { label: string; icon: IconName; onPress: () => void }) {
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [styles.action, { width: width / Math.max(1, fontScale) < 300 ? '100%' : '50%' }, pressed && { backgroundColor: colors.surfaceMuted }]}>
      <Icon name={icon} size={18} color={colors.textMuted} />
      <Txt variant="smallStrong" tabular style={styles.shrink}>{label}</Txt>
    </Pressable>
  );
}

type Highlight = { name: string; priority: Priority };
type Tile = { count: number; label: string; spoken: string; note?: Highlight; onPress: () => void };

/**
 * 하루 한눈에: the day in one sheet, opened from its count on 할 일. How far it is, the next thing, up to three counts that lead
 * to their lists, and what can be done with the day as a whole. Task totals are separate from habits even in the combined list.
 */
export function DayPanel({
  day, offset, ready, done, remaining, pendingHabits, highlight, next, undated, previews, estimate, close, plan, showDone,
  defer, onDefer, feedback, onFeedback, onResolution,
}: {
  day: PlainDate; offset: number; done: number; remaining: number; pendingHabits: number; next: Task | null;
  /** The first of those habits that has a priority, named under their count. */
  highlight?: Highlight;
  /** The tasks are loaded. Until then the sheet has the date and what needs no count. */
  ready: boolean;
  undated: number; previews: number; estimate: number; close: () => void; plan: () => void;
  /** Closes the panel and opens 완료한 일 at the end of the day's list. */
  showDone: () => void;
  /** 남은 일 내일로: today, while tasks remain. With 시간대 on, that part of the day alone as well. */
  defer: { label: string; tasks: readonly Task[] }[];
  onDefer: (tasks: readonly Task[]) => void;
  /** 오늘 돌아보기 / 일정 돌아보기, for today and past days. */
  feedback: string;
  onFeedback?: () => void;
  /** 하루의 다짐 정하기, while none is chosen. */
  onResolution?: () => void;
}) {
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const stack = width / Math.max(1, fontScale) < 300;
  // The next task and its button share a line only where the title keeps room.
  const narrow = width / Math.max(1, fontScale) < 360;
  const [scopes, setScopes] = useState(false);
  const { completionEffect } = usePersonalPrefs();
  const { todayStats, running, onBreak, isPaused } = useFocusStatus();
  const start = useStartTaskFocus();
  const today = offset === 0;
  const iso = day.toString();
  const finished = done > 0 && remaining === 0 && !previews;
  const working = running || onBreak;
  const run = (action: (at: string) => void) => () => {
    close();
    haptic.tap();
    action(String(Date.now()));
  };
  const date = day.month + '월 ' + day.day + '일 ' + weekdayName(day) + '요일';
  const summary = !ready ? '' : finished ? '할 일을 모두 마쳤어요.' : remaining ? remaining + '개 남음'
    : previews ? '반복 예정 ' + previews + '개' : '예정된 할 일이 없어요.';
  const detail = [
    remaining && previews ? '반복 예정 ' + previews + '개' : '',
    estimate ? '예상 ' + formatDurationMinutes(estimate) : '',
    today && next && !working && todayStats.seconds >= 60 ? '집중 ' + formatMinutes(todayStats.seconds) : '',
  ].filter(Boolean).join(' · ');
  const defers = defer.filter(choice => choice.tasks.length);
  const tiles: Tile[] = !ready ? [] : [
    { count: done, label: '완료한 일', spoken: '완료한 일 ' + done + '개', onPress: run(showDone) },
    { count: today ? pendingHabits : 0, label: '남은 습관', note: highlight,
      spoken: '남은 습관 ' + pendingHabits + '개 보기' + (highlight ? ', ' + taskA11yLabel(highlight.name, highlight.priority) : ''),
      onPress: run(at => router.navigate({ pathname: '/habits', params: { remaining: '1', at } })) },
    { count: undated, label: '날짜 없는 일', spoken: '날짜 없는 일 ' + undated + '개 정리',
      onPress: run(at => router.navigate({ pathname: '/inbox', params: { scope: 'all', filter: 'undated', at } })) },
  ].filter(tile => tile.count > 0);
  return (
    <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
      <View style={styles.summary}>
        <View style={styles.copy}>
          <Pressable accessibilityRole="button" accessibilityLabel={date + ', 예정에서 보기'} style={({ pressed }) => [styles.date, pressed && styles.pressed]}
            onPress={run(at => router.navigate({ pathname: '/upcoming', params: { view: 'month', date: iso, at } }))}>
            <Txt variant="smallStrong" tone="muted">{date}</Txt>
            <Icon name="chevron-right" size={14} color={colors.textMuted} />
          </Pressable>
          {summary ? <Txt variant="heading" tabular>{summary}</Txt> : null}
          {ready && detail ? <Txt variant="small" tone="muted">{detail}</Txt> : null}
        </View>
        {completionEffect === 'ailey' ? <AileyCheer size={stack ? 56 : 72} still={done === 0} /> : null}
      </View>
      {today && next && !working ? (
        <View style={[styles.next, narrow && styles.stacked, { borderColor: colors.border }]}>
          <Pressable accessibilityRole="button" accessibilityLabel={next.title + ' 상세 보기'} style={[styles.detail, !narrow && styles.copy]}
            onPress={run(() => router.push({ pathname: '/task/[id]', params: { id: next.id } }))}>
            <Txt variant="small" tone="muted">다음 할 일{next.duration_minutes ? ' · ' + formatDurationMinutes(next.duration_minutes) : ''}</Txt>
            <Txt variant="bodyStrong" numberOfLines={2}>{next.title}</Txt>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={next.title + ' 집중 시작'}
            onPress={run(() => start(next))}
            style={({ pressed }) => [styles.start, { backgroundColor: colors.accent, opacity: pressed ? 0.72 : 1 }]}>
            <Icon name="play" size={15} color={colors.onAccent} />
            <Txt variant="smallStrong" tone="onAccent">집중 시작</Txt>
          </Pressable>
        </View>
      ) : today && ready ? (
        <Pressable accessibilityRole="button" onPress={run(() => router.navigate('/focus'))}
          style={({ pressed }) => [styles.next, { borderColor: colors.border }, pressed && styles.pressed]}>
          <View style={styles.copy}>
            <Txt variant="small" tone="muted">
              {onBreak ? '휴식 중' : running ? (isPaused ? '일시정지 중' : '집중 중') : '오늘 집중 ' + formatMinutes(todayStats.seconds)}
            </Txt>
            <Txt variant="bodyStrong">{working ? '집중 타이머로 돌아가기' : '집중 시간 정하기'}</Txt>
          </View>
          <Icon name="chevron-right" size={17} color={colors.textMuted} />
        </Pressable>
      ) : null}
      {tiles.length ? (
        <View style={[styles.tiles, stack && styles.stacked]}>
          {tiles.map(tile => (
            <Pressable key={tile.label} accessibilityRole="button" accessibilityLabel={tile.spoken} onPress={tile.onPress}
              style={({ pressed }) => [styles.tile, stack ? styles.tileRow : styles.tileColumn, { backgroundColor: colors.surfaceMuted }, pressed && styles.pressed]}>
              <Txt variant="heading" tabular>{tile.count}</Txt>
              <Txt variant="small" tone="muted">{tile.label}</Txt>
              {tile.note ? (
                <Txt variant="smallStrong" numberOfLines={2} style={styles.note}><PriorityMark priority={tile.note.priority} />{tile.note.name}</Txt>
              ) : null}
            </Pressable>
          ))}
        </View>
      ) : null}
      <View style={[styles.actions, stack && styles.stacked]}>
        <Action icon="compass" label="오늘 정리" onPress={() => { close(); plan(); }} />
        {defers.length > 1 && !scopes ? <Action icon="moon" label="남은 일 내일로" onPress={() => { haptic.tap(); setScopes(true); }} />
          : defers.map(choice => (
            <Action key={choice.label} icon="moon" label={choice.label} onPress={() => { close(); onDefer(choice.tasks); }} />
          ))}
        {onFeedback ? <Action icon="edit-3" label={feedback} onPress={run(onFeedback)} /> : null}
        {offset <= 0 ? <Action icon="book-open" label="일기에 남기기" onPress={run(at => router.navigate({
          pathname: '/diary', params: { date: iso, section: 'thought', review: '1', at },
        }))} /> : null}
        {onResolution ? <Action icon="sun" label={PICK_TITLE} onPress={run(onResolution)} /> : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.md },
  summary: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  copy: { flex: 1, gap: 3 },
  shrink: { flexShrink: 1 },
  note: { flexShrink: 1, textAlign: 'center' },
  detail: { gap: 3, minHeight: 44, justifyContent: 'center' },
  pressed: { opacity: 0.65 },
  date: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 2, minHeight: 44 },
  next: { flexDirection: 'row', alignItems: 'center', padding: space.md, gap: space.md, minHeight: 64, borderWidth: 1, borderRadius: radius.card },
  stacked: { flexDirection: 'column', flexWrap: 'nowrap', alignItems: 'stretch' },
  start: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: space.xs, minHeight: 44, paddingHorizontal: space.md, borderRadius: radius.pill },
  tiles: { flexDirection: 'row', gap: space.sm },
  tile: { borderRadius: radius.card, paddingHorizontal: space.sm },
  tileColumn: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 76, gap: 2 },
  tileRow: { flexDirection: 'row', alignItems: 'center', minHeight: 56, gap: space.md, paddingHorizontal: space.lg },
  actions: { flexDirection: 'row', flexWrap: 'wrap' },
  action: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 48, paddingHorizontal: space.sm, borderRadius: radius.md },
});
