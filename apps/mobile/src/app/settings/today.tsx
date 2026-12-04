import { useState } from 'react';
import { View } from 'react-native';

import { Icon, Row, Segmented, Txt } from '@/components/ui';
import { DayKindCalendarSheet, WorkWeekPicker } from '@/features/dayType/DayKindSettings';
import { weekdayKind } from '@/features/dayType/model';
import { dayTypes } from '@/features/dayType/store';
import { useScreenContext } from '@/features/keyboard';
import {
  DAY_START_OPTIONS, START_OF_WEEK_LABELS, TIME_FORMAT_LABELS, TODAY_BADGE_OPTIONS, TODAY_HABITS_OPTIONS,
} from '@/features/settings/labels';
import { groupDefaults, groupIsDefault, type StartOfWeek, type TimeFormat } from '@/features/settings/prefs';
import { setPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { ChoiceBlock, ResetDefaults, SettingsGroup, SettingsPage } from '@/features/settings/SettingsKit';
import { redrawWidgets } from '@/features/widget/render';
import { showToast } from '@/lib/toast';
import { space, useTheme } from '@/theme';

const ALL_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** The widgets draw dates and times too, so they follow a change here. */
function redrawSoon() {
  setTimeout(() => {
    void redrawWidgets();
  }, 80);
}

/** 할 일 · 시간 기준: when a day starts, how weeks and times read, work days, and what the 할 일 screen and its tab show. */
export default function TodaySettings() {
  const prefs = usePersonalPrefs();
  const { colors } = useTheme();
  useScreenContext('settings');
  const [calendarOpen, setCalendarOpen] = useState(false);
  const dayState = dayTypes.useValue();
  // Compare effective weekday kinds against the default week (Mon–Fri work) so toggling a day off and back on still reads as default.
  const usualWeek = ALL_WEEKDAYS.every((day) => weekdayKind(day, dayState.week) === weekdayKind(day));
  const customDaysCount = Object.keys(dayState.kinds).length;

  return (
    <SettingsPage title="할 일 · 시간 기준">
      <SettingsGroup title="시간 기준">
        <ChoiceBlock
          label="하루 시작 시각" options={DAY_START_OPTIONS} value={prefs.dayStartHour}
          description="이 시각 전까지는 전날로 쳐요. 늦게 자는 날에도 오늘이 그대로예요."
          onChange={(dayStartHour) => {
            setPersonalPrefs({ dayStartHour });
            redrawSoon();
          }} />
        <View style={{ gap: space.sm }}>
          <Txt variant="body">주 시작 요일</Txt>
          <Segmented<StartOfWeek>
            value={prefs.startOfWeek}
            onChange={(startOfWeek) => {
              setPersonalPrefs({ startOfWeek });
              redrawSoon();
            }}
            options={(['monday', 'sunday'] as const).map((value) => ({ value, label: START_OF_WEEK_LABELS[value] }))} />
        </View>
        <View style={{ gap: space.sm }}>
          <Txt variant="body">시간 표시 형식</Txt>
          <Segmented<TimeFormat>
            value={prefs.timeFormat}
            onChange={(timeFormat) => {
              setPersonalPrefs({ timeFormat });
              redrawSoon();
            }}
            options={(['12h', '24h'] as const).map((value) => ({ value, label: TIME_FORMAT_LABELS[value] }))} />
        </View>
      </SettingsGroup>

      <SettingsGroup title="출근 · 쉬는 날">
        <View style={{ gap: space.sm }}>
          <Txt variant="body">출근하는 요일</Txt>
          <WorkWeekPicker />
          <Txt variant="small" tone="muted">고르지 않은 요일은 쉬는 날이에요.</Txt>
        </View>
        <Row
          icon="calendar" label="날짜별 출근 · 쉬는 날"
          detail={customDaysCount > 0 ? `직접 지정 ${customDaysCount}일` : undefined}
          onPress={() => setCalendarOpen(true)}
          trailing={<Icon name="chevron-right" size={16} color={colors.textFaint} />} />
      </SettingsGroup>

      <SettingsGroup title="할 일 화면">
        <ChoiceBlock
          label="습관 표시" options={TODAY_HABITS_OPTIONS} value={prefs.todayHabitsPosition}
          description="동그라미는 한 줄에 모아서, 할 일 목록은 할 일 아래에 한 줄씩 보여요."
          onChange={(todayHabitsPosition) => setPersonalPrefs({ todayHabitsPosition })} />
        <ChoiceBlock
          label="할 일 탭 빨간 점" options={TODAY_BADGE_OPTIONS} value={prefs.todayBadgeMode}
          description="기한이 지난 할 일이 남아 있으면 아래 탭의 할 일 아이콘에 작은 점이 붙어요."
          onChange={(todayBadgeMode) => setPersonalPrefs({ todayBadgeMode })} />
      </SettingsGroup>

      <ResetDefaults
        screen="할 일 · 시간 기준"
        items={['하루 시작 시각', '주 시작 요일', '시간 표시 형식', '출근하는 요일', '날짜별 출근 · 쉬는 날', '습관 표시', '할 일 탭 빨간 점']}
        isDefault={groupIsDefault(prefs, 'today') && usualWeek && customDaysCount === 0}
        onReset={() => {
          setPersonalPrefs(groupDefaults('today'));
          dayTypes.set((previous) => ({ ...previous, week: {}, kinds: {} }));
          redrawSoon();
          showToast('할 일 · 시간 기준을 기본값으로 되돌렸습니다.');
        }} />
      <DayKindCalendarSheet visible={calendarOpen} onClose={() => setCalendarOpen(false)} />
    </SettingsPage>
  );
}
