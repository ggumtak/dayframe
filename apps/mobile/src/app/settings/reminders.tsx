import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppSwitch, Card, Divider, Icon, Txt } from '@/components/ui';
import { useHabits } from '@/data/habits';
import { useScreenContext } from '@/features/keyboard';
import { requestReminderPermission } from '@/features/reminders/notify';
import { setHabitReminder, useReminderOverrides } from '@/features/reminders/overrides';
import { defaultReminderSettings } from '@/features/reminders/plan';
import { HabitReminderChips, REMINDERS_SUPPORTED, timeLabel } from '@/features/reminders/ReminderChips';
import { RemindersCard } from '@/features/reminders/RemindersCard';
import { setReminderSettings, useReminderSettings } from '@/features/reminders/settings';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { ResetDefaults, SettingsGroup, SettingsPage } from '@/features/settings/SettingsKit';
import { haptic } from '@/lib/haptics';
import type { Habit } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { space, useTheme } from '@/theme';

/** A habit's alert when it is switched on here without a time yet. */
const DEFAULT_HABIT_TIME = '09:00';

/** 할 일 · 습관 알림: the task alert settings, and every habit's daily alert in one list. */
export default function ReminderSettings() {
  const { data: habits } = useHabits();
  const settings = useReminderSettings();
  const active = useMemo(() => (habits ?? []).filter((habit) => !habit.archived_at), [habits]);
  useScreenContext('settings');

  if (!REMINDERS_SUPPORTED) {
    return (
      <SettingsPage title="할 일 · 습관 알림">
        <Card><Txt tone="muted">알림은 Android 앱에서 설정할 수 있습니다.</Txt></Card>
      </SettingsPage>
    );
  }

  const isDefaultTaskReminders = settings.enabled === defaultReminderSettings.enabled
    && settings.leadMinutes === defaultReminderSettings.leadMinutes
    && settings.allDayHour === defaultReminderSettings.allDayHour
    && (settings.briefingHour ?? null) === (defaultReminderSettings.briefingHour ?? null);

  return (
    <SettingsPage title="할 일 · 습관 알림">
      <View style={{ gap: space.sm }}>
        <Txt variant="eyebrow" tone="muted" accessibilityRole="header" style={styles.sectionTitle}>할 일</Txt>
        <RemindersCard />
      </View>

      <SettingsGroup
        title="습관" list
        note={active.length ? '습관을 끝낸 날에는 울리지 않아요.' : undefined}>
        {active.length ? active.map((habit, index) => (
          <View key={habit.id}>
            {index > 0 ? <Divider /> : null}
            <HabitReminderRow habit={habit} />
          </View>
        )) : <Txt tone="muted" style={{ paddingVertical: space.md }}>습관 없음</Txt>}
      </SettingsGroup>

      <ResetDefaults
        screen="할 일 알림"
        items={['할 일 알림', '기본 알림', '종일 할 일', '오늘 요약']}
        isDefault={isDefaultTaskReminders}
        onReset={() => {
          setReminderSettings(defaultReminderSettings);
          showToast('할 일 알림 설정을 기본값으로 되돌렸습니다.');
        }}
      />
    </SettingsPage>
  );
}

/** One habit: its name and alert time, a switch, and the time choices when opened. */
function HabitReminderRow({ habit }: { habit: Habit }) {
  const { colors } = useTheme();
  const { timeFormat } = usePersonalPrefs();
  const overrides = useReminderOverrides();
  const [open, setOpen] = useState(false);
  const time = overrides.habits[habit.id];
  const formattedTime = time ? timeLabel(time, timeFormat) : '꺼짐';
  return (
    <View style={{ paddingBottom: open ? space.md : 0 }}>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button" accessibilityState={{ expanded: open }}
          accessibilityLabel={`${habit.name} 알림 ${formattedTime}, 시간 ${open ? '접기' : '바꾸기'}`}
          onPress={() => {
            haptic.tap();
            setOpen(!open);
          }}
          style={({ pressed }) => [styles.label, pressed && { opacity: 0.6 }]}>
          <View style={{ flex: 1, gap: 1 }}>
            <Txt variant="body" numberOfLines={1}>{habit.name}</Txt>
            <Txt variant="small" tone="muted">{formattedTime}</Txt>
          </View>
          <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textFaint} />
        </Pressable>
        <AppSwitch
          label={`${habit.name} 알림`} value={!!time}
          onValueChange={(on) => {
            setHabitReminder(habit.id, on ? DEFAULT_HABIT_TIME : null);
            // Habit alerts work even with task alerts off, so they ask for permission themselves.
            if (on) void requestReminderPermission(true);
          }} />
      </View>
      {open ? <HabitReminderChips habitId={habit.id} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  sectionTitle: { paddingHorizontal: space.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56 },
  label: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.sm },
});
