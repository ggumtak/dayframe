import { useEffect, useMemo, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Card, Chip, Divider, Icon, Sheet, Txt } from '@/components/ui';
import { claimedAccountId } from '@/data/client';
import { openNotificationSettings, reminderPermission, requestReminderPermission } from '@/features/reminders/notify';
import { setRewriteReminder, useReminderOverrides } from '@/features/reminders/overrides';
import { HabitReminderTimeChips, REMINDERS_SUPPORTED, timeLabel } from '@/features/reminders/ReminderChips';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import type { PlainDate } from '@/lib/dates';
import { showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

import { diaryWeekday, formatDiaryDividerDate, parsePlainDate } from './model';
import { type RewriteMap, rewriteWeek, savedRewrites } from './rewrite';

function RewriteReminder() {
  const { colors } = useTheme();
  const { timeFormat } = usePersonalPrefs();
  const { rewriteTime } = useReminderOverrides();
  const [open, setOpen] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const description = !rewriteTime ? '꺼짐' : blocked ? '권한 필요' : timeLabel(rewriteTime, timeFormat);

  useEffect(() => {
    if (!rewriteTime) return;
    // A synced preference doesn't grant notification permission on this device.
    const check = () => void reminderPermission().then(value => setBlocked(value !== 'granted'));
    check();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') check(); });
    return () => sub.remove();
  }, [rewriteTime]);

  async function change(time: string | null) {
    const owner = claimedAccountId();
    if (time && await requestReminderPermission(true) !== 'granted') {
      showToast('알림 권한이 필요해요.', {
        tone: 'error', actionLabel: '설정', onAction: () => void openNotificationSettings(),
      });
      return;
    }
    if (owner !== claimedAccountId()) return;
    setBlocked(false);
    setRewriteReminder(time);
    setOpen(false);
  }

  return (
    <>
      <Divider />
      <Pressable accessibilityRole="button" accessibilityLabel={`우정잉 일기 알림, ${description}`}
        style={({ pressed }) => [styles.row, pressed && { opacity: 0.65 }]} onPress={() => setOpen(true)}>
        <Icon name="bell" size={16} color={colors.textMuted} />
        <Txt variant="smallStrong" tone="muted">매일 알림</Txt>
        <Txt variant="small" tone={rewriteTime ? 'accent' : 'muted'} style={{ marginLeft: 'auto' }}>{description}</Txt>
        <Icon name="chevron-right" size={16} color={colors.textFaint} />
      </Pressable>
      <Sheet visible={open} onClose={() => setOpen(false)} title="우정잉 일기 알림">
        <ScrollView keyboardShouldPersistTaps="handled" style={styles.shrink}>
          <Txt variant="small" tone="muted" style={{ marginBottom: space.md }}>다시 쓴 날은 알리지 않아요.</Txt>
          <HabitReminderTimeChips value={rewriteTime} inputLabel="우정잉 일기 알림 시각 직접 입력"
            onChange={time => void change(time)} />
        </ScrollView>
      </Sheet>
    </>
  );
}

/** No missed-day score. One earlier positive line is within reach without opening search. */
export function RewriteWeek({ map, today, selected, onSelect, onArchive }: {
  map: RewriteMap;
  today: PlainDate;
  selected: string;
  onSelect: (date: string, id?: string) => void;
  onArchive: () => void;
}) {
  const { colors } = useTheme();
  const week = useMemo(() => rewriteWeek(map, today), [map, today]);
  const count = week.filter(day => day.done).length;
  const previous = useMemo(() => savedRewrites(map).find(row => row.date < selected), [map, selected]);
  const previousDay = parsePlainDate(previous?.date);
  return (
    <Card style={styles.card}>
      <View style={[styles.row, { justifyContent: 'space-between' }]}>
        <Txt variant="smallStrong" tone="muted">최근 7일{count ? ` · ${count}일` : ''}</Txt>
        <Chip label="다시 쓴 글" icon="book-open" accessibilityLabel="다시 쓴 글 모아보기" onPress={onArchive} />
      </View>
      <View style={styles.week}>
        {week.map(({ date, key, done, pending, count }) => {
          const active = key === selected;
          const status = count > 1 ? `우정잉 일기 ${count}개 완료` : done ? '우정잉 일기 완료' : pending ? '작성 중' : '기록 없음';
          return (
            <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: active }}
              accessibilityLabel={`${date.month}월 ${date.day}일, ${status}`} onPress={() => onSelect(key)}
              style={({ pressed }) => [styles.day, active && { backgroundColor: colors.accentSoft },
                pressed && { backgroundColor: colors.surfaceMuted }]}>
              <Txt variant="caption" tone={active ? 'accent' : 'muted'}>{diaryWeekday(date)}</Txt>
              <Txt variant="smallStrong" tone={active ? 'accent' : 'default'} tabular numberOfLines={1}
                adjustsFontSizeToFit>{date.day}</Txt>
              <View style={styles.mark}>
                {count > 1 ? <Txt variant="caption" tone="accent" numberOfLines={1} adjustsFontSizeToFit>{count}개</Txt>
                  : done ? <Icon name="check" size={15} color={colors.accentText} />
                  : pending ? <Icon name="edit-3" size={12} color={colors.textMuted} /> : null}
              </View>
            </Pressable>
          );
        })}
      </View>
      {previous && previousDay ? (
        <>
          <Divider />
          <Pressable accessibilityRole="button" onPress={() => onSelect(previous.date, previous.id)}
            style={({ pressed }) => [styles.previous, pressed && { opacity: 0.65 }]}>
            <Txt variant="metaStrong" tone="muted" tabular>{formatDiaryDividerDate(previousDay, today)}</Txt>
            <Txt numberOfLines={3}>{previous.content}</Txt>
          </Pressable>
        </>
      ) : null}
      {REMINDERS_SUPPORTED ? <RewriteReminder /> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  shrink: { flexShrink: 1 },
  card: { gap: space.sm, paddingVertical: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.sm, minHeight: 44 },
  week: { flexDirection: 'row', gap: 2 },
  day: { flex: 1, alignItems: 'center', borderRadius: radius.md, gap: 2, paddingVertical: space.xs },
  mark: { height: 16, justifyContent: 'center' },
  previous: { paddingVertical: space.sm, gap: space.xs },
});
