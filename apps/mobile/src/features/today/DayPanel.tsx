import { router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { AileyCheer } from '@/components/AileyCheer';
import { Icon, type IconName, Txt } from '@/components/ui';
import { useFocusStatus, useStartTaskFocus } from '@/features/focus/runtime';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { formatDurationMinutes, formatMinutes, type PlainDate, weekdayName } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { taskA11yLabel } from '@/features/tasks/priority';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import type { Priority, Task } from '@/lib/shared';
import { radius, space, useTheme } from '@/theme';

type Highlight = { name: string; priority: Priority };

function Shortcut({ label, icon, detail, onPress, highlight }: {
  highlight?: Highlight; label: string; icon: IconName; detail?: string; onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} accessibilityHint={highlight ? (detail ?? '') + ', ' + taskA11yLabel(highlight.name, highlight.priority) : detail}
      style={({ pressed }) => [styles.shortcut, { borderColor: colors.border, opacity: pressed ? 0.62 : 1 }]}>
      <Icon name={icon} size={19} color={colors.textMuted} />
      <View style={styles.copy}>
        <Txt variant="bodyStrong">{label}</Txt>
        {detail ? <Txt variant="small" tone="muted">{detail}</Txt> : null}
        {highlight ? <Txt variant="smallStrong" numberOfLines={2}><PriorityMark priority={highlight.priority} />{highlight.name}</Txt> : null}
      </View>
      <Icon name="chevron-right" size={17} color={colors.textFaint} />
    </Pressable>
  );
}

/** Opened on demand. Task totals are separate from habits even in the combined list. */
export function DayPanel({
  day, offset, done, remaining, pendingHabits, highlight, next, undated, previews, overdue, estimate, close, plan, showDone,
}: {
  day: PlainDate; offset: number; done: number; remaining: number; pendingHabits: number; highlight?: Highlight; next: Task | null;
  undated: number; previews: number; overdue: number; estimate: number; close: () => void; plan: () => void;
  /** Closes the panel and opens 완료한 일 at the end of the day's list. */
  showDone: () => void;
}) {
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const stack = width / Math.max(1, fontScale) < 360;
  const { completionEffect } = usePersonalPrefs();
  const { todayStats, running, onBreak, isPaused } = useFocusStatus();
  const start = useStartTaskFocus();
  const today = offset === 0;
  const iso = day.toString();
  const finished = done > 0 && remaining === 0 && !previews;
  const available = today && !running && !onBreak && next;
  const run = (action: (at: string) => void) => () => {
    close();
    haptic.tap();
    action(String(Date.now()));
  };
  const date = day.month + '월 ' + day.day + '일 ' + weekdayName(day) + '요일';
  const summary = finished ? '할 일을 모두 마쳤어요.' : done ? '할 일 ' + done + '개 완료'
    : remaining ? '할 일 ' + remaining + '개 남음' : previews ? '반복 예정 ' + previews + '개' : '예정된 할 일이 없어요.';
  const detail = [
    finished ? done + '개 완료' : done && remaining ? remaining + '개 남음' : '',
    (done || remaining) && previews ? '반복 예정 ' + previews + '개' : '',
    estimate ? '예상 ' + formatDurationMinutes(estimate) : '',
  ].filter(Boolean).join(' · ');
  const openDiary = run(at => router.navigate({
    pathname: '/diary', params: { date: iso, section: 'thought', review: '1', at },
  }));
  return (
    <ScrollView style={{ flexShrink: 1 }} showsVerticalScrollIndicator={false}>
      <View style={[styles.summary, { backgroundColor: colors.accentSoft }]}>
        <View style={styles.copy}>
          <Txt variant="smallStrong" tone="accent">{date}</Txt>
          <Txt variant="bodyStrong" style={styles.headline}>{summary}</Txt>
          {detail ? <Txt variant="small" tone="muted">{detail}</Txt> : null}
        </View>
        {completionEffect === 'ailey' ? <AileyCheer size={stack ? 72 : 88} still={done === 0} /> : null}
      </View>
      {available ? (
        <View style={[styles.next, stack && styles.stacked, { borderColor: colors.border }]}>
          <Pressable accessibilityRole="button" accessibilityLabel={next.title + ' 상세 보기'} style={stack ? { gap: 3 } : styles.copy}
            onPress={run(() => router.push({ pathname: '/task/[id]', params: { id: next.id } }))}>
            <Txt variant="meta" tone="muted">다음 할 일{next.duration_minutes ? ' · ' + formatDurationMinutes(next.duration_minutes) : ''}</Txt>
            <Txt variant="bodyStrong" numberOfLines={2}>{next.title}</Txt>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={next.title + ' 집중 시작'}
            onPress={run(() => start(next))}
            style={({ pressed }) => [styles.start, { backgroundColor: colors.accent, opacity: pressed ? 0.72 : 1 }]}>
            <Icon name="play" size={15} color={colors.onAccent} />
            <Txt variant="smallStrong" tone="onAccent">집중 시작</Txt>
          </Pressable>
        </View>
      ) : null}
      {done > 0 ? (
        <Shortcut icon="check-circle" label={'완료한 일 ' + done + '개'} onPress={run(showDone)} />
      ) : null}
      {today && (running || onBreak || !next) ? (
        <Shortcut icon="clock" label={running || onBreak ? '집중 타이머로 돌아가기' : '집중 시간 정하기'}
          detail={onBreak ? '휴식 중' : running ? (isPaused ? '일시정지 중' : '집중 중') : '오늘 집중 ' + formatMinutes(todayStats.seconds)}
          onPress={run(() => router.navigate('/focus'))} />
      ) : null}
      {today && pendingHabits > 0 ? (
        <Shortcut icon="repeat" label="남은 습관 보기" highlight={highlight} detail={'오늘 남은 ' + pendingHabits + '개 · 차례로 시작하기'}
          onPress={run(at => router.navigate({ pathname: '/habits', params: { remaining: '1', at } }))} />
      ) : null}
      {offset <= 0 ? (
        <Shortcut icon="book-open" label="일기에 남기기"
          detail={today && todayStats.count ? '집중 ' + formatMinutes(todayStats.seconds) + ' · 완료한 일과 습관에서 고르기' : '완료한 일과 습관, 집중 기록에서 고르기'}
          onPress={openDiary} />
      ) : null}
      {today && remaining > 0 ? (
        <Shortcut icon="compass" label="오늘 정리" detail={overdue ? '지난 할 일 ' + overdue + '개 여러 날로 나누기' : '핵심 할 일과 순서 정하기'}
          onPress={() => { close(); plan(); }} />
      ) : null}
      <Shortcut icon="calendar" label="예정에서 보기" detail="달력에서 다른 날과 비교하기"
        onPress={run(at => router.navigate({ pathname: '/upcoming', params: { view: 'month', date: iso, at } }))} />
      {undated > 0 ? (
        <Shortcut icon="list" label="날짜 없는 일 정리" detail={'전체 목록 · ' + undated + '개'}
          onPress={run(at => router.navigate({ pathname: '/inbox', params: { scope: 'all', filter: 'undated', at } }))} />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  summary: { flexDirection: 'row', alignItems: 'center', paddingVertical: space.md, paddingLeft: space.lg, paddingRight: space.sm,
    borderRadius: radius.card, minHeight: 96 },
  headline: { fontSize: 20, lineHeight: 28, letterSpacing: -0.6 },
  copy: { flex: 1, gap: 3 },
  next: { flexDirection: 'row', alignItems: 'center', padding: space.md, marginVertical: space.md, gap: space.md,
    borderWidth: 1, borderRadius: radius.card },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  start: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: space.xs, minHeight: 44, paddingHorizontal: space.md, borderRadius: radius.pill },
  shortcut: { flexDirection: 'row', alignItems: 'center', paddingVertical: space.md, paddingHorizontal: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth, gap: space.lg },
});
