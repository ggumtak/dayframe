import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, Pressable, StyleSheet, View } from 'react-native';

import { AppSwitch, Button, Card, Divider, Icon, Txt } from '@/components/ui';
import { useHabits } from '@/data/habits';
import { habitLook } from '@/features/habits/display';
import { HabitAvatar } from '@/features/habits/HabitAvatar';
import { useHabitMetaMap } from '@/features/habits/habitMeta';
import { useScreenContext } from '@/features/keyboard';
import { hourLabel } from '@/features/reminders/lead';
import { openNotificationSettings, type PermissionState, reminderPermission, requestReminderPermission } from '@/features/reminders/notify';
import { setHabitReminder, useReminderOverrides } from '@/features/reminders/overrides';
import { defaultReminderSettings, type ReminderSettings as ReminderPlanSettings } from '@/features/reminders/plan';
import { HabitReminderChips, REMINDERS_SUPPORTED, timeLabel } from '@/features/reminders/ReminderChips';
import { setReminderSettings, useReminderSettings } from '@/features/reminders/settings';
import type { TimeFormat } from '@/features/settings/prefs';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { ChoiceBlock, LinkRow, ResetDefaults, SettingsGroup, SettingsPage, ToggleRow } from '@/features/settings/SettingsKit';
import { haptic } from '@/lib/haptics';
import { sayDone } from '@/lib/say';
import type { Habit } from '@/lib/shared';
import { radius, space, useTheme } from '@/theme';

/** A habit's alert when it is switched on here without a time yet. */
const DEFAULT_HABIT_TIME = '09:00';

const LEAD_OPTIONS: readonly { value: ReminderPlanSettings['leadMinutes']; label: string }[] = [
  { value: 0, label: '정시' },
  { value: 5, label: '5분 전' },
  { value: 10, label: '10분 전' },
  { value: 15, label: '15분 전' },
  { value: 30, label: '30분 전' },
  { value: 60, label: '1시간 전' },
];
/** Every hour from 5 to 23, and the one set now if it is another (AI 비서 can set any). */
const hourOptions = (current: number | null, timeFormat: TimeFormat): { value: number | null; label: string }[] => {
  const hours = Array.from({ length: 19 }, (_, index) => index + 5);
  if (current !== null && !hours.includes(current)) hours.unshift(current);
  return [{ value: null, label: '꺼짐' }, ...hours.map((hour) => ({ value: hour, label: hourLabel(hour, timeFormat) }))];
};

/** 할 일 · 습관 알림: the task alert settings, and every habit's daily alert in one list. */
export default function ReminderSettings() {
  const { colors } = useTheme();
  const { timeFormat } = usePersonalPrefs();
  const { data: habits } = useHabits();
  const settings = useReminderSettings();
  const overrides = useReminderOverrides();
  const active = useMemo(() => (habits ?? []).filter((habit) => !habit.archived_at), [habits]);
  const hasHabitAlerts = Object.keys(overrides.habits).length > 0;
  const [permission, setPermission] = useState<PermissionState>('granted');
  const check = useCallback(() => void reminderPermission().then(setPermission), []);
  useScreenContext('settings');

  useEffect(() => {
    if (!REMINDERS_SUPPORTED) return;
    check();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });
    return () => subscription.remove();
  }, [check]);

  const currentBriefing = settings.briefingHour === undefined ? 8 : settings.briefingHour;
  const allDayOptions = useMemo(() => hourOptions(settings.allDayHour, timeFormat), [settings.allDayHour, timeFormat]);
  const briefingOptions = useMemo(() => hourOptions(currentBriefing, timeFormat), [currentBriefing, timeFormat]);

  if (!REMINDERS_SUPPORTED) {
    return (
      <SettingsPage title="할 일 · 습관 알림">
        <Card><Txt tone="muted">알림은 Android 앱에서 설정할 수 있어요.</Txt></Card>
      </SettingsPage>
    );
  }

  const isDefaultTaskReminders = settings.enabled === defaultReminderSettings.enabled
    && settings.leadMinutes === defaultReminderSettings.leadMinutes
    && settings.allDayHour === defaultReminderSettings.allDayHour
    && (settings.briefingHour ?? null) === (defaultReminderSettings.briefingHour ?? null);

  return (
    <SettingsPage title="할 일 · 습관 알림">
      <SettingsGroup title="할 일" list>
        <ToggleRow
          icon="bell"
          label="할 일 알림"
          value={settings.enabled}
          onValueChange={(enabled) => {
            setReminderSettings({ enabled });
            if (enabled) void requestReminderPermission(true).then(setPermission);
          }} />

        {(settings.enabled || hasHabitAlerts) && permission !== 'granted' ? (
          <View style={[styles.permissionBox, { backgroundColor: colors.dangerSoft }]}>
            <Txt variant="small" tone="danger">
              {permission === 'denied' ? '휴대폰 설정에서 알림이 꺼져 있어요.' : '알림 권한이 필요해요.'}
            </Txt>
            <Button
              label={permission === 'denied' ? '휴대폰 설정' : '권한 허용'} kind="secondary" style={styles.permissionBtn}
              onPress={() => (permission === 'denied' ? void openNotificationSettings() : void requestReminderPermission(true).then(setPermission))} />
          </View>
        ) : null}

        {settings.enabled ? (
          <>
            <Divider />
            <ChoiceBlock
              icon="clock"
              label="기본 알림"
              options={LEAD_OPTIONS}
              value={settings.leadMinutes}
              onChange={(leadMinutes) => setReminderSettings({ leadMinutes })} />
            <Divider />
            <ChoiceBlock
              icon="sun"
              label="종일 할 일"
              options={allDayOptions}
              value={settings.allDayHour}
              onChange={(allDayHour) => setReminderSettings({ allDayHour })} />
            <Divider />
            <ChoiceBlock
              icon="sunrise"
              label="오늘 요약"
              options={briefingOptions}
              value={currentBriefing}
              onChange={(briefingHour) => setReminderSettings({ briefingHour })} />
          </>
        ) : null}

        {settings.enabled || hasHabitAlerts ? (
          <>
            <Divider />
            <LinkRow
              icon="sliders"
              label="알림 팝업과 소리"
              detail="휴대폰 설정"
              external
              onPress={() => void openNotificationSettings()} />
          </>
        ) : null}
      </SettingsGroup>

      <SettingsGroup
        title="습관" list
        note={active.length ? '습관을 끝낸 날에는 울리지 않아요.' : undefined}>
        {active.length ? active.map((habit, index) => (
          <View key={habit.id}>
            {index > 0 ? <Divider inset={48} /> : null}
            <HabitReminderRow habit={habit} />
          </View>
        )) : <Txt tone="muted" style={styles.empty}>등록된 습관이 없어요.</Txt>}
      </SettingsGroup>

      <ResetDefaults
        screen="할 일 알림"
        items={['할 일 알림', '기본 알림', '종일 할 일', '오늘 요약']}
        isDefault={isDefaultTaskReminders}
        onReset={() => {
          setReminderSettings(defaultReminderSettings);
          sayDone('할 일 알림 설정을 기본값으로 되돌렸어요.');
        }}
      />
    </SettingsPage>
  );
}

/** One habit: its avatar, name and alert time, a switch, and the time choices when opened. */
function HabitReminderRow({ habit }: { habit: Habit }) {
  const { colors } = useTheme();
  const { timeFormat } = usePersonalPrefs();
  const overrides = useReminderOverrides();
  const habitMeta = useHabitMetaMap();
  const [open, setOpen] = useState(false);
  const time = overrides.habits[habit.id];
  /** The last time it had on this visit, so that off and on again changes nothing. */
  const [lastTime, setLastTime] = useState(time);
  if (time && time !== lastTime) setLastTime(time);
  const formattedTime = time ? timeLabel(time, timeFormat) : '꺼짐';
  const look = habitLook(habit.name, habitMeta[habit.id]);
  return (
    <View style={open ? styles.expandedWrap : undefined}>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button" accessibilityState={{ expanded: open }}
          accessibilityLabel={`${habit.name} 알림 ${formattedTime}, 시간 ${open ? '접기' : '바꾸기'}`}
          onPress={() => {
            haptic.tap();
            setOpen(!open);
          }}
          style={({ pressed }) => [styles.label, pressed && { opacity: 0.6 }]}>
          <HabitAvatar name={habit.name} emoji={look.emoji} size={32} />
          <View style={styles.habitText}>
            <Txt variant="body" numberOfLines={2}>{habit.name}</Txt>
            <Txt variant="small" tone={time ? 'accent' : 'muted'}>{formattedTime}</Txt>
          </View>
          <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textFaint} />
        </Pressable>
        <AppSwitch
          label={`${habit.name} 알림`} value={!!time}
          onValueChange={(on) => {
            // A time nobody chose shows with its choices.
            if (on && !lastTime) setOpen(true);
            setHabitReminder(habit.id, on ? lastTime ?? DEFAULT_HABIT_TIME : null);
            // Habit alerts work even with task alerts off, so they ask for permission themselves.
            if (on) void requestReminderPermission(true);
          }} />
      </View>
      {open ? (
        <View style={styles.chipsWrap}>
          <HabitReminderChips habitId={habit.id} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  permissionBox: { borderRadius: radius.md, padding: space.md, gap: space.sm, marginVertical: space.sm },
  permissionBtn: { minHeight: 40 },
  empty: { paddingVertical: space.md },
  expandedWrap: { paddingBottom: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 58 },
  label: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.lg, paddingVertical: space.sm },
  habitText: { flex: 1, minWidth: 0, gap: 2 },
  chipsWrap: { paddingTop: space.xs },
});

