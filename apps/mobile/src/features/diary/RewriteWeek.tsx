import { useEffect, useMemo, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Icon, Row, Sheet, Txt } from '@/components/ui';
import { claimedAccountId } from '@/data/client';
import { openNotificationSettings, reminderPermission, requestReminderPermission } from '@/features/reminders/notify';
import { setRewriteReminder, useReminderOverrides } from '@/features/reminders/overrides';
import { HabitReminderTimeChips, REMINDERS_SUPPORTED, timeLabel } from '@/features/reminders/ReminderChips';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import type { PlainDate } from '@/lib/dates';
import { showToast } from '@/lib/toast';
import { CARD_INSET, radius, space, useTheme } from '@/theme';

import { diaryWeekday, formatDiaryDividerDate, parsePlainDate } from './model';
import { type RewriteMap, rewriteWeek, savedRewrites } from './rewrite';

/** 매일 알림 in ⋯, with the time it stands at. */
export function RewriteReminderRow({ onPress }: { onPress: () => void }) {
  const { timeFormat } = usePersonalPrefs();
  const { rewriteTime } = useReminderOverrides();
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    if (!rewriteTime || !REMINDERS_SUPPORTED) return;
    // A synced preference doesn't grant notification permission on this device.
    const check = () => void reminderPermission().then(value => setBlocked(value !== 'granted'));
    check();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') check(); });
    return () => sub.remove();
  }, [rewriteTime]);

  if (!REMINDERS_SUPPORTED) return null;
  return <Row icon="bell" label="매일 알림" labelA11y="우정잉 일기 알림" onPress={onPress}
    detail={!rewriteTime ? '꺼짐' : blocked ? '권한 필요' : timeLabel(rewriteTime, timeFormat)} />;
}

export function RewriteReminderSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { rewriteTime } = useReminderOverrides();

  async function change(time: string | null) {
    const owner = claimedAccountId();
    if (time && await requestReminderPermission(true) !== 'granted') {
      showToast('알림 권한이 필요해요.', {
        tone: 'error', actionLabel: '설정', onAction: () => void openNotificationSettings(),
      });
      return;
    }
    if (owner !== claimedAccountId()) return;
    setRewriteReminder(time);
    onClose();
  }

  return (
    <Sheet visible={visible} onClose={onClose} title="우정잉 일기 알림">
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.shrink}>
        <Txt variant="small" tone="muted" style={{ marginBottom: space.md }}>다시 쓴 날은 알리지 않아요.</Txt>
        <HabitReminderTimeChips value={rewriteTime} inputLabel="우정잉 일기 알림 시간 직접 입력"
          onChange={time => void change(time)} />
      </ScrollView>
    </Sheet>
  );
}

/** Straight on the page, so the box one writes in stays the only box. No missed-day score. One earlier positive line is within reach without opening search. */
export function RewriteWeek({ map, today, selected, onSelect, onArchive }: {
  map: RewriteMap;
  today: PlainDate;
  selected: string;
  onSelect: (date: string, id?: string) => void;
  onArchive: () => void;
}) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const week = useMemo(() => rewriteWeek(map, today), [map, today]);
  const count = week.filter(day => day.done).length;
  const previous = useMemo(() => savedRewrites(map).find(row => row.date < selected), [map, selected]);
  const previousDay = parsePlainDate(previous?.date);
  return (
    <View style={styles.page}>
      <View style={styles.row}>
        <Txt variant="small" tone="muted">최근 7일{count ? ` · ${count}일` : ''}</Txt>
        <Pressable accessibilityRole="button" accessibilityLabel="다시 쓴 글 모아보기" onPress={onArchive}
          style={({ pressed }) => [styles.archive, pressed && { opacity: 0.65 }]}>
          <Txt variant="smallStrong" tone="accent">다시 쓴 글</Txt>
          <Icon name="chevron-right" size={16} color={colors.accentText} />
        </Pressable>
      </View>
      <View style={[styles.week, width < 352 && styles.weekWide]}>
        {week.map(({ date, key, done, pending, count }) => {
          const active = key === selected;
          const status = count > 1 ? `우정잉 일기 ${count}개 완료` : done ? '우정잉 일기 완료' : pending ? '작성 중' : '기록 없음';
          return (
            <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: active }}
              accessibilityLabel={`${date.month}월 ${date.day}일, ${status}`} onPress={() => onSelect(key)}
              style={({ pressed }) => [styles.day, active && { backgroundColor: colors.accentSoft },
                pressed && { backgroundColor: colors.surfaceMuted }]}>
              <Txt variant="small" tone={active ? 'accent' : 'muted'}>{diaryWeekday(date)}</Txt>
              <Txt variant="smallStrong" tone={active ? 'accent' : 'default'} tabular numberOfLines={1}
                adjustsFontSizeToFit>{date.day}</Txt>
              <View style={styles.mark}>
                {count > 1 ? <Txt variant="small" tone="accent" numberOfLines={1} adjustsFontSizeToFit>{count}개</Txt>
                  : done ? <Icon name="check" size={15} color={colors.accentText} />
                  : pending ? <Icon name="edit-3" size={12} color={colors.textMuted} /> : null}
              </View>
            </Pressable>
          );
        })}
      </View>
      {previous && previousDay ? (
        <Pressable accessibilityRole="button" onPress={() => onSelect(previous.date, previous.id)}
          style={({ pressed }) => [styles.previous, pressed && { opacity: 0.65 }]}>
          <Txt variant="small" tone="muted" tabular>{formatDiaryDividerDate(previousDay, today)}</Txt>
          <Txt numberOfLines={3}>{previous.content}</Txt>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  shrink: { flexShrink: 1 },
  page: { gap: space.sm, paddingHorizontal: space.lg - CARD_INSET },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: space.sm },
  archive: { flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: 44 },
  week: { flexDirection: 'row', gap: 2 },
  // Up to the edges of a narrow phone, so that each of the seven is still 44 wide.
  weekWide: { marginHorizontal: -space.lg },
  day: { flex: 1, alignItems: 'center', borderRadius: radius.md, gap: 2, paddingVertical: space.xs },
  mark: { minHeight: 18, justifyContent: 'center' },
  previous: { paddingVertical: space.sm, gap: space.xs },
});
