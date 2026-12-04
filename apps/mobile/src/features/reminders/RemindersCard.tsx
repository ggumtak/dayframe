import { useCallback, useEffect, useState } from 'react';
import { AppState, Pressable, View } from 'react-native';

import { Button, Card, Chip, Icon, Txt } from '@/components/ui';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { ToggleRow } from '@/features/settings/SettingsKit';
import { radius, space, useTheme } from '@/theme';

import { hourLabel } from './lead';
import { openNotificationSettings, type PermissionState, reminderPermission, requestReminderPermission } from './notify';
import { useReminderOverrides } from './overrides';
import type { ReminderSettings } from './plan';
import { REMINDERS_SUPPORTED } from './ReminderChips';
import { setReminderSettings, useReminderSettings } from './settings';

const leads: { value: ReminderSettings['leadMinutes']; label: string }[] = [
  { value: 0, label: '정시' },
  { value: 5, label: '5분 전' },
  { value: 10, label: '10분 전' },
  { value: 15, label: '15분 전' },
  { value: 30, label: '30분 전' },
  { value: 60, label: '1시간 전' },
];
const allDayHours: readonly (number | null)[] = [null, 7, 8, 9, 10, 18];
const briefingHours: readonly (number | null)[] = [null, 7, 8, 9, 21];

/** Settings for task alerts, daily Today briefing, and lockscreen actions. */
export function RemindersCard() {
  const { colors } = useTheme();
  const { timeFormat } = usePersonalPrefs();
  const settings = useReminderSettings();
  const overrides = useReminderOverrides();
  const hasHabitAlerts = Object.keys(overrides.habits).length > 0;
  const [permission, setPermission] = useState<PermissionState>('granted');
  const check = useCallback(() => void reminderPermission().then(setPermission), []);

  useEffect(() => {
    check();
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') check(); });
    return () => subscription.remove();
  }, [check]);

  if (!REMINDERS_SUPPORTED) {
    return <Card><Txt tone="muted">Android 전용 기능입니다.</Txt></Card>;
  }

  const currentBriefing = settings.briefingHour === undefined ? 8 : settings.briefingHour;

  return (
    <Card style={{ gap: space.md }}>
      <ToggleRow
        label="할 일 알림"
        value={settings.enabled}
        onValueChange={(enabled) => {
          setReminderSettings({ enabled });
          if (enabled) void requestReminderPermission(true).then(setPermission);
        }} />

      {(settings.enabled || hasHabitAlerts) && permission !== 'granted' ? (
        <View style={{ backgroundColor: colors.surfaceMuted, borderRadius: radius.md, padding: space.md, gap: space.sm }}>
          <Txt variant="small" tone="danger">
            {permission === 'denied' ? '시스템 설정에서 알림이 꺼져 있습니다.' : '알림 권한이 필요합니다.'}
          </Txt>
          <Button
            label={permission === 'denied' ? '시스템 설정' : '권한 허용'} kind="secondary" style={{ minHeight: 40 }}
            onPress={() => (permission === 'denied' ? void openNotificationSettings() : void requestReminderPermission(true).then(setPermission))} />
        </View>
      ) : null}

      {settings.enabled ? (
        <>
          <View style={{ gap: space.sm }}>
            <Txt variant="smallStrong" tone="muted">기본 알림</Txt>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {leads.map((item) => (
                <Chip key={item.value} label={item.label} selected={settings.leadMinutes === item.value} onPress={() => setReminderSettings({ leadMinutes: item.value })} />
              ))}
            </View>
          </View>
          <View style={{ gap: space.sm }}>
            <Txt variant="smallStrong" tone="muted">종일 할 일</Txt>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {allDayHours.map((hour) => (
                <Chip
                  key={String(hour)}
                  label={hour === null ? '끄기' : hourLabel(hour, timeFormat)}
                  selected={settings.allDayHour === hour}
                  onPress={() => setReminderSettings({ allDayHour: hour })} />
              ))}
            </View>
          </View>
          <View style={{ gap: space.sm }}>
            <Txt variant="smallStrong" tone="muted">오늘 요약</Txt>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {briefingHours.map((hour) => (
                <Chip
                  key={String(hour)}
                  label={hour === null ? '끄기' : hourLabel(hour, timeFormat)}
                  selected={currentBriefing === hour}
                  onPress={() => setReminderSettings({ briefingHour: hour })} />
              ))}
            </View>
          </View>
        </>
      ) : null}

      {settings.enabled || hasHabitAlerts ? (
        <Pressable
          accessibilityRole="button" accessibilityLabel="휴대폰 알림 설정 열기" onPress={() => void openNotificationSettings()}
          style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.xs, opacity: pressed ? 0.6 : 1 }]}>
          <Txt variant="bodyStrong" style={{ flex: 1 }}>알림 팝업 및 소리</Txt>
          <Txt variant="small" tone="muted">시스템 설정</Txt>
          <Icon name="external-link" size={18} color={colors.textMuted} />
        </Pressable>
      ) : null}
    </Card>
  );
}
