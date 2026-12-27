import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Divider, Txt } from '@/components/ui';
import { DayKindCalendarSheet, DayKindManageSheet, WorkWeekPicker } from '@/features/dayType/DayKindSettings';
import { allDayKinds, weekdayKind } from '@/features/dayType/model';
import { dayTypes } from '@/features/dayType/store';
import { useScreenContext } from '@/features/keyboard';
import {
  DAY_START_OPTIONS, START_OF_WEEK_LABELS, TIME_FORMAT_LABELS, TODAY_BADGE_OPTIONS, TODAY_HABITS_OPTIONS,
} from '@/features/settings/labels';
import { groupDefaults, groupIsDefault, type StartOfWeek, type TimeFormat } from '@/features/settings/prefs';
import { setPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { ChoiceBlock, LinkRow, ResetDefaults, SettingsGroup, SettingsPage } from '@/features/settings/SettingsKit';
import { Spot } from '@/features/settings/Spot';
import { redrawWidgets } from '@/features/widget/render';
import { sayDone } from '@/lib/say';
import { space } from '@/theme';

const ALL_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

const START_OF_WEEK_OPTIONS: readonly { value: StartOfWeek; label: string }[] = (['monday', 'sunday'] as const).map(
  (value) => ({ value, label: START_OF_WEEK_LABELS[value] }),
);

const TIME_FORMAT_OPTIONS: readonly { value: TimeFormat; label: string }[] = (['12h', '24h'] as const).map(
  (value) => ({ value, label: TIME_FORMAT_LABELS[value] }),
);

/** The widgets draw dates and times too, so they follow a change here. */
function redrawSoon() {
  setTimeout(() => {
    void redrawWidgets();
  }, 80);
}

/** 할 일 · 시간 기준: when a day starts, how weeks and times read, day kinds, and what the 할 일 screen and its tab show. */
export default function TodaySettings() {
  const prefs = usePersonalPrefs();
  useScreenContext('settings');
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const dayState = dayTypes.useValue();
  const activeKinds = allDayKinds(dayState.custom, dayState.hiddenBuiltins);
  const hasBuiltinsOnly = dayState.custom.length === 0 && (dayState.hiddenBuiltins?.length ?? 0) === 0;
  // Compare effective weekday kinds against the default week so toggling a day off and back on still reads as default.
  const usualWeek = ALL_WEEKDAYS.every(
    (day) => weekdayKind(day, dayState.week, dayState.custom, dayState.hiddenBuiltins)
      === weekdayKind(day, undefined, dayState.custom, dayState.hiddenBuiltins),
  );
  const customDaysCount = Object.keys(dayState.kinds).length;
  const customKindsDetail = activeKinds.length > 0
    ? activeKinds.map((item) => item.shortLabel).join(' · ')
    : '없음';

  return (
    <SettingsPage title="할 일 · 시간 기준">
      <SettingsGroup title="시간 기준" list>
        <ChoiceBlock
          icon="clock"
          label="하루 시작 시간" options={DAY_START_OPTIONS} value={prefs.dayStartHour}
          description="이 시간 전까지는 전날로 쳐요. 늦게 자는 날에도 오늘이 그대로예요."
          onChange={(dayStartHour) => {
            setPersonalPrefs({ dayStartHour });
            redrawSoon();
          }} />
        <Divider />
        <ChoiceBlock<StartOfWeek>
          inline
          icon="calendar"
          label="주 시작 요일"
          options={START_OF_WEEK_OPTIONS}
          value={prefs.startOfWeek}
          onChange={(startOfWeek) => {
            setPersonalPrefs({ startOfWeek });
            redrawSoon();
          }} />
        <Divider />
        <ChoiceBlock<TimeFormat>
          inline
          icon="watch"
          label="시간 표시 형식"
          options={TIME_FORMAT_OPTIONS}
          value={prefs.timeFormat}
          onChange={(timeFormat) => {
            setPersonalPrefs({ timeFormat });
            redrawSoon();
          }} />
      </SettingsGroup>

      <SettingsGroup title={hasBuiltinsOnly ? '출근 · 쉬는 날' : '하루 유형'} list>
        <LinkRow
          icon="tag"
          label="하루 유형 관리"
          detail={customKindsDetail}
          onPress={() => setManageOpen(true)} />
        {activeKinds.length > 0 ? (
          <>
            <Divider />
            <Spot name="출근하는 요일">
              <View style={styles.workWeekBlock}>
                <Txt variant="body">{hasBuiltinsOnly ? '출근하는 요일' : '요일별 기본 유형'}</Txt>
                <WorkWeekPicker />
                <Txt variant="small" tone="muted">
                  {hasBuiltinsOnly ? '고르지 않은 요일은 쉬는 날이에요.' : '날짜별로 따로 지정하지 않은 날에 적용돼요.'}
                </Txt>
              </View>
            </Spot>
            <Divider />
            <Spot name="날짜별">
              <LinkRow
                icon="calendar"
                label={hasBuiltinsOnly ? '날짜별 출근 · 쉬는 날' : '날짜별 하루 유형'}
                detail={customDaysCount > 0 ? `직접 지정 ${customDaysCount}일` : '요일 기준 적용 중'}
                onPress={() => setCalendarOpen(true)} />
            </Spot>
          </>
        ) : null}
      </SettingsGroup>

      <SettingsGroup title="할 일 화면" list>
        <ChoiceBlock
          icon="check-circle"
          label="습관 표시" options={TODAY_HABITS_OPTIONS} value={prefs.todayHabitsPosition}
          description="‘한 줄’은 남은 개수만 보여 주고 누르면 ‘습관’ 탭이 열려요. ‘할 일 목록’은 할 일 아래에 습관이 한 줄씩 보여요."
          onChange={(todayHabitsPosition) => setPersonalPrefs({ todayHabitsPosition })} />
        <Divider />
        <ChoiceBlock
          icon="bell"
          label="할 일 탭 알림 표시" options={TODAY_BADGE_OPTIONS} value={prefs.todayBadgeMode}
          description="지난 할 일이 남아 있으면 아래 탭의 할 일 아이콘에 작은 점이 표시돼요."
          onChange={(todayBadgeMode) => setPersonalPrefs({ todayBadgeMode })} />
      </SettingsGroup>

      <ResetDefaults
        screen="할 일 · 시간 기준"
        items={['하루 시작 시간', '주 시작 요일', '시간 표시 형식', '출근하는 요일', '날짜별 출근 · 쉬는 날', '습관 표시', '할 일 탭 알림 표시']}
        isDefault={groupIsDefault(prefs, 'today') && usualWeek && customDaysCount === 0}
        onReset={() => {
          setPersonalPrefs(groupDefaults('today'));
          dayTypes.set((previous) => ({ ...previous, week: {}, kinds: {} }));
          redrawSoon();
          sayDone('할 일 · 시간 기준 설정을 기본값으로 되돌렸어요.');
        }} />
      <DayKindCalendarSheet visible={calendarOpen} onClose={() => setCalendarOpen(false)} />
      <DayKindManageSheet visible={manageOpen} onClose={() => setManageOpen(false)} />
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  workWeekBlock: { paddingVertical: space.md, gap: space.sm },
});

