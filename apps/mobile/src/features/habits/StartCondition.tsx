import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Button, Chip, Divider, Icon, Row, Segmented, Sheet, Txt } from '@/components/ui';
import { useHabits } from '@/data/habits';
import { replaceHabitDaysSource } from '@/features/dayType/cleanup';
import { DayKindManageSheet } from '@/features/dayType/DayKindSettings';
import {
  allDayKinds,
  habitApplies,
  habitDaysLabel,
  habitDaysList,
  habitDaysShortLabel,
  normalizeWeekdays,
  toggleHabitDay,
  weekdayKind,
} from '@/features/dayType/model';
import { dayTypes } from '@/features/dayType/store';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import { radius, space, useTheme } from '@/theme';

import { canFollow, WAKE } from './chain';
import { habitLook, sharedNameIds, startDateLabel } from './display';
import { HabitAvatar } from './HabitAvatar';
import { HABIT_TIME_GROUPS, type HabitMeta, type HabitTimeOfDay, useHabitMetaMap } from './habitMeta';
import { habitDisplayOrder, habitTimeGroup } from './layout';
import { weekdayOrder, weekdayShortName, weekdaysLabel } from './schedule';
import { isCompatibleParentDays } from './startConditionFilter';

const TIME_SEGMENT_OPTIONS = HABIT_TIME_GROUPS.map((group) => ({ value: group.key, label: group.label }));

export function StartCondition(props: {
  id?: string;
  time: HabitTimeOfDay;
  after?: string;
  days?: HabitMeta['days'];
  onChange: (time: HabitTimeOfDay, after?: string) => void;
}) {
  const { id, time, after, onChange } = props;
  const { colors } = useTheme();
  const { data: habits } = useHabits();
  const { startOfWeek } = usePersonalPrefs();
  const { width, fontScale } = useWindowDimensions();
  const { custom: customDayKinds, hiddenBuiltins } = dayTypes.useValue();
  const links = useHabitMetaMap();
  const [picking, setPicking] = useState(false);
  const effectiveDays = 'days' in props ? props.days : (id ? links[id]?.days : undefined);
  const all = useMemo(() => habits ?? [], [habits]);
  const known = useMemo(() => new Set(all.map((habit) => habit.id)), [all]);
  // The habits it may start after, as the 습관 tab lists them: never itself, never a loop, and compatible with its day kind(s).
  const options = useMemo(
    () => habitDisplayOrder(all.filter(h => !h.archived_at), (habitId) => links[habitId], known)
      .filter(h => h.id !== id
        && (!id || canFollow(id, h.id, links))
        && isCompatibleParentDays(effectiveDays, links[h.id]?.days)),
    [all, links, known, id, effectiveDays],
  );
  const parent = all.find(h => h.id === after && !h.archived_at);
  const parentDays = parent ? links[parent.id]?.days : undefined;
  const hasDayConflict = Boolean(after && after !== WAKE && parent && !isCompatibleParentDays(effectiveDays, parentDays));
  // Two habits with one name are two rows here too: the date each began tells them apart.
  const twins = useMemo(() => sharedNameIds(options), [options]);
  const year = Temporal.Now.plainDateISO().year;
  const groupOf = (habitId: string) => habitTimeGroup(habitId, (key) => links[key], known);

  const resolvedTime: HabitTimeOfDay = after === WAKE
    ? 'morning'
    : after && parent
      ? groupOf(parent.id)
      : time;

  const groupedOptions = useMemo(() => HABIT_TIME_GROUPS
    .map((group) => ({
      ...group,
      items: options.filter((habit) => habitTimeGroup(habit.id, (key) => links[key], known) === group.key),
    }))
    .filter((group) => group.items.length > 0), [options, links, known]);

  const onTimePress = (key: HabitTimeOfDay) => {
    onChange(key, undefined);
  };

  const parentLook = parent ? habitLook(parent.name, links[parent.id]) : null;
  const afterDisplayLabel = !after
    ? '없음'
    : after === WAKE
      ? '기상 후'
      : parent
        ? `${parentLook?.emoji ?? ''} ${parent.name} 완료 후`.trim()
        : '다시 선택';

  const effectiveDaysList = habitDaysList(effectiveDays);
  const effectiveDaysLabel = effectiveDaysList.length > 0 ? habitDaysLabel(effectiveDays, customDayKinds, hiddenBuiltins) : null;
  const filterCaption = effectiveDaysLabel ? `${effectiveDaysLabel} · 모든 날 습관만 표시돼요.` : null;
  const emptyOptionsCopy = effectiveDaysLabel
    ? `연결할 수 있는 ${effectiveDaysLabel} · 모든 날 습관이 없어요.`
    : '먼저 연결할 다른 습관을 만들어 주세요.';

  return (
    <View style={{ gap: space.md }}>
      <View style={{ gap: space.sm }}>
        <Txt variant="eyebrow" tone="muted" accessibilityRole="header">시간대</Txt>
        <Segmented<HabitTimeOfDay> tall wrap={width / fontScale < 300}
          value={resolvedTime}
          options={TIME_SEGMENT_OPTIONS}
          onChange={onTimePress}
        />
        {after && after !== WAKE && parent ? (
          <Txt variant="small" tone="muted">‘{parent.name}’ 시간대를 따라요.</Txt>
        ) : after === WAKE ? (
          <Txt variant="small" tone="muted">기상 후는 아침 시간대를 따라요.</Txt>
        ) : null}
      </View>

      <Divider />

      <View style={{ gap: space.sm }}>
        <View style={styles.chainRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`이어서 시작, ${afterDisplayLabel}`}
            onPress={() => {
              haptic.tap();
              setPicking(true);
            }}
            style={({ pressed }) => [
              styles.chainPressable,
              pressed && { backgroundColor: colors.surfaceMuted },
            ]}>
            <View style={[styles.iconTile, { backgroundColor: hasDayConflict ? colors.dangerSoft : after ? colors.accentSoft : colors.surfaceMuted }]}>
              <Icon
                name="link"
                size={16}
                color={hasDayConflict ? colors.danger : after ? colors.accentText : colors.textMuted}
              />
            </View>
            <Txt variant="body" style={styles.chainLabel}>이어서 시작</Txt>
            <Txt
              variant={after ? 'smallStrong' : 'small'}
              tone={hasDayConflict ? 'danger' : after ? 'accent' : 'muted'}
              numberOfLines={1}
              style={styles.chainValue}>
              {afterDisplayLabel}
            </Txt>
            <Icon name="chevron-right" size={16} color={colors.textFaint} />
          </Pressable>
          {after ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="루틴 연결 해제"
              hitSlop={6}
              onPress={() => {
                haptic.tap();
                onChange(resolvedTime, undefined);
              }}
              style={({ pressed }) => [
                styles.clearBtn,
                { backgroundColor: pressed ? colors.border : colors.surfaceMuted },
              ]}>
              <Icon name="x" size={14} color={colors.textMuted} />
            </Pressable>
          ) : null}
        </View>

        {hasDayConflict && parent && parentDays ? (
          <View style={[styles.conflictBox, { backgroundColor: colors.dangerSoft }]}>
            <Icon name="alert-circle" size={15} color={colors.danger} />
            <Txt variant="small" tone="danger" style={{ flex: 1 }}>
              ‘{parent.name}’{josa(parent.name, '은/는')} {habitDaysLabel(parentDays, customDayKinds, hiddenBuiltins)} 습관이라 이어지지 않을 수 있어요.
            </Txt>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="충돌하는 루틴 연결 해제"
              hitSlop={6}
              onPress={() => {
                haptic.tap();
                onChange(resolvedTime, undefined);
              }}
              style={({ pressed }) => [styles.conflictClearBtn, pressed && { opacity: 0.65 }]}>
              <Txt variant="smallStrong" tone="danger">연결 해제</Txt>
            </Pressable>
          </View>
        ) : null}
      </View>

      <Sheet visible={picking} title="어떤 습관 뒤에 이어서 할까요?" onClose={() => setPicking(false)}>
        {filterCaption ? (
          <View style={[styles.filterBanner, { backgroundColor: colors.surfaceMuted }]}>
            <Icon name="filter" size={13} color={colors.textMuted} />
            <Txt variant="small" tone="muted" style={{ flex: 1 }}>{filterCaption}</Txt>
          </View>
        ) : null}
        <ScrollView style={{ maxHeight: 380 }}>
          <Row
            icon="slash"
            label="연결 없음"
            detail="시간대만 사용"
            trailing={!after ? <Icon name="check" size={18} color={colors.accentText} /> : undefined}
            onPress={() => {
              haptic.tap();
              onChange(resolvedTime, undefined);
              setPicking(false);
            }}
          />
          <Divider />
          <Row
            icon="zap"
            label="기상 후"
            detail="아침"
            trailing={after === WAKE ? <Icon name="check" size={18} color={colors.accentText} /> : undefined}
            onPress={() => {
              haptic.tap();
              onChange('morning', after === WAKE ? undefined : WAKE);
              setPicking(false);
            }}
          />
          {groupedOptions.length ? <Divider style={{ marginVertical: space.xs }} /> : null}
          {groupedOptions.map((group) => (
            <View key={group.key}>
              <Txt variant="eyebrow" tone="faint" style={styles.pickerGroupHead}>{group.label}</Txt>
              {group.items.map((h) => {
                const info = links[h.id];
                const metaParts = [
                  info?.days ? habitDaysShortLabel(info.days, customDayKinds, hiddenBuiltins) : '',
                  weekdaysLabel(info?.weekdays, startOfWeek),
                  twins.has(h.id) ? startDateLabel(h.start_date, year) : '',
                ].filter(Boolean);
                const selected = h.id === after;
                return (
                  <Row
                    key={h.id}
                    label={h.name}
                    leading={<HabitAvatar name={h.name} emoji={habitLook(h.name, info).emoji} size={28} />}
                    detail={metaParts.join(' · ') || undefined}
                    trailing={selected ? <Icon name="check" size={18} color={colors.accentText} /> : undefined}
                    onPress={() => {
                      haptic.tap();
                      // Tapping the selected row toggles it off while keeping its time group.
                      onChange(groupOf(h.id), selected ? undefined : h.id);
                      setPicking(false);
                    }}
                  />
                );
              })}
            </View>
          ))}
          {options.length ? null : <Txt tone="muted" style={{ paddingVertical: space.md }}>{emptyOptionsCopy}</Txt>}
        </ScrollView>
        <Button label="닫기" kind="ghost" onPress={() => setPicking(false)} />
      </Sheet>
    </View>
  );
}

type DaySegmentValue = 'all' | 'work' | 'rest';

const DAY_SEGMENT_OPTIONS: { value: DaySegmentValue; label: string }[] = [
  // '모든 날' (not 매일): with 요일 지정 below, a habit for 월·화 may still be for both kinds of day.
  { value: 'all', label: '모든 날' },
  { value: 'work', label: '출근하는 날' },
  { value: 'rest', label: '쉬는 날' },
];

/**
 * Which day kind(s) the habit shows up on. Supports multi-select (e.g. 짱 + 주간) across all active day kinds
 * and offers direct access to create/delete categories (including built-ins).
 */
export function HabitDaysPicker({ value, onChange }: { value: HabitMeta['days']; onChange: (days: HabitMeta['days']) => void }) {
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const { custom, hiddenBuiltins } = dayTypes.useValue();
  const [manageOpen, setManageOpen] = useState(false);
  const options = allDayKinds(custom, hiddenBuiltins);
  const activeIds = useMemo(() => options.map((opt) => opt.id), [options]);
  const selectedIds = habitDaysList(value);
  const hasHiddenBuiltins = (hiddenBuiltins?.length ?? 0) > 0;
  const header = (
    <View style={styles.daysHead}>
      <Txt variant="eyebrow" tone="muted" accessibilityRole="header">할 날</Txt>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="하루 유형 관리"
        hitSlop={8}
        onPress={() => {
          haptic.tap();
          setManageOpen(true);
        }}
        style={({ pressed }) => [styles.daysManageBtn, { opacity: pressed ? 0.6 : 1 }]}>
        <Icon name="plus" size={13} color={colors.accentText} />
        <Txt variant="smallStrong" tone="accent">하루 유형 관리</Txt>
      </Pressable>
    </View>
  );
  const manageSheet = (
    <DayKindManageSheet
      visible={manageOpen}
      onClose={() => setManageOpen(false)}
      onCreated={(created) => onChange(toggleHabitDay(value, created.id, [...activeIds, created.id]))}
      onRemoved={(source, target) => {
        // A merge points this form at the target; it must never write the removed ID back.
        const next = replaceHabitDaysSource(value, source, target);
        if (next !== value) onChange(next);
      }}
    />
  );
  if (custom.length === 0 && !hasHiddenBuiltins && !Array.isArray(value) && (value === undefined || value === 'work' || value === 'rest')) {
    const segmentValue: DaySegmentValue = value === 'work' ? 'work' : value === 'rest' ? 'rest' : 'all';
    return (
      <View style={{ gap: space.sm }}>
        {header}
        <Segmented<DaySegmentValue> tall wrap={width / fontScale < 300}
          value={segmentValue}
          options={DAY_SEGMENT_OPTIONS}
          onChange={(next) => onChange(next === 'all' ? undefined : next)}
        />
        {manageSheet}
      </View>
    );
  }
  return (
    <View style={{ gap: space.sm }}>
      {header}
      {options.length === 0 ? (
        <Txt variant="small" tone="muted">사용 중인 하루 유형이 없어 모든 날에 표시돼요.</Txt>
      ) : (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <Chip
              label="모든 날"
              selected={selectedIds.length === 0}
              onPress={() => {
                haptic.tap();
                onChange(undefined);
              }}
            />
            {options.map((opt) => (
              <Chip
                key={opt.id}
                label={opt.label}
                icon={opt.icon}
                selected={selectedIds.includes(opt.id)}
                onPress={() => {
                  haptic.tap();
                  onChange(toggleHabitDay(value, opt.id, activeIds));
                }}
              />
            ))}
          </View>
          {options.length >= 3 ? (
            <Txt variant="caption" tone="muted">
              {selectedIds.length >= 2
                ? `${habitDaysLabel(value, custom, hiddenBuiltins)}에 표시돼요 (여러 개 선택).`
                : '여러 유형을 함께 고를 수 있어요.'}
            </Txt>
          ) : null}
        </>
      )}
      {manageSheet}
    </View>
  );
}

const WEEKDAYS_PRESET = [1, 2, 3, 4, 5];
const WEEKEND_PRESET = [6, 7];

/**
 * 요일 지정: seven day toggles in the owner's week order plus quick presets (매일 · 평일 · 주말).
 * When 매일 (`!chosen`) is active, all seven day pills stay softly highlighted so it reads as "all 7 days" rather
 * than "0 selected", while tapping any day starts a custom selection cleanly.
 */
export function HabitWeekdaysPicker({
  value,
  onChange,
  days,
  cadence,
  target,
}: {
  value: HabitMeta['weekdays'];
  onChange: (weekdays: HabitMeta['weekdays']) => void;
  days?: HabitMeta['days'];
  cadence?: 'daily' | 'weekly';
  target?: number;
}) {
  const { colors } = useTheme();
  const { startOfWeek } = usePersonalPrefs();
  const { week, custom, hiddenBuiltins } = dayTypes.useValue();
  const chosen = normalizeWeekdays(value);
  const chosenKey = chosen ? chosen.join(',') : '';
  const isWorkdays = chosenKey === '1,2,3,4,5';
  const isWeekend = chosenKey === '6,7';
  const order = weekdayOrder(startOfWeek);

  const toggle = (day: number) => {
    haptic.tap();
    const current = chosen ?? [];
    onChange(normalizeWeekdays(current.includes(day) ? current.filter((item) => item !== day) : [...current, day]));
  };

  const summary = !chosen
    ? '매일'
    : isWorkdays
      ? '평일 (월~금)'
      : isWeekend
        ? '주말 (토·일)'
        : '매주 ' + order.filter((day) => chosen.includes(day)).map(weekdayShortName).join('·');

  const hasDays = habitDaysList(days).length > 0;
  const daysLabel = hasDays ? habitDaysLabel(days, custom, hiddenBuiltins) : null;
  const conflictWarning = chosen && hasDays && daysLabel && chosen.every((day) => !habitApplies(days, weekdayKind(day, week, custom, hiddenBuiltins)))
    ? `고른 요일은 보통 ${daysLabel}${josa(daysLabel, '이/가')} 아니라 목록에 표시되지 않을 수 있어요.`
    : chosen && cadence === 'weekly' && target && target > chosen.length
      ? `주 ${target}회 목표인데 고른 요일이 ${chosen.length}일뿐이에요.`
      : null;

  const presets: readonly { label: string; active: boolean; onPress: () => void }[] = [
    { label: '매일', active: !chosen, onPress: () => onChange(undefined) },
    { label: '평일', active: isWorkdays, onPress: () => onChange(isWorkdays ? undefined : WEEKDAYS_PRESET) },
    { label: '주말', active: isWeekend, onPress: () => onChange(isWeekend ? undefined : WEEKEND_PRESET) },
  ];

  return (
    <View style={{ gap: space.sm }}>
      <View style={styles.weekdayHead}>
        <Txt variant="eyebrow" tone="muted" accessibilityRole="header">요일</Txt>
        <Txt variant="smallStrong" tone={chosen ? 'accent' : 'muted'} style={{ flex: 1, textAlign: 'right' }}>
          {summary}
        </Txt>
      </View>
      <View style={styles.weekdays}>
        {order.map((day) => {
          const explicitOn = !!chosen?.includes(day);
          const everyDayOn = !chosen;
          const active = explicitOn || everyDayOn;
          return (
            <Pressable
              key={day}
              accessibilityRole="checkbox"
              accessibilityLabel={weekdayShortName(day) + '요일'}
              accessibilityState={{ checked: active }}
              hitSlop={4}
              onPress={() => toggle(day)}
              style={({ pressed }) => [
                styles.weekday,
                {
                  borderColor: explicitOn ? colors.accent : colors.border,
                  borderWidth: explicitOn ? 1.5 : 1,
                  backgroundColor: explicitOn
                    ? colors.accentSoft
                    : everyDayOn
                      ? colors.accentSoft
                      : pressed
                        ? colors.surfaceMuted
                        : colors.surface,
                  opacity: everyDayOn && !pressed ? 0.82 : 1,
                },
              ]}>
              <Txt variant="smallStrong" style={{ color: active ? colors.accentText : colors.textMuted }}>
                {weekdayShortName(day)}
              </Txt>
            </Pressable>
          );
        })}
      </View>
      <View style={styles.presetRow}>
        {presets.map((preset) => (
          <Pressable
            key={preset.label}
            accessibilityRole="button"
            accessibilityLabel={preset.label}
            accessibilityState={{ selected: preset.active }}
            hitSlop={6}
            onPress={() => {
              haptic.tap();
              preset.onPress();
            }}
            style={({ pressed }) => [
              styles.presetPill,
              {
                backgroundColor: preset.active
                  ? colors.accentSoft
                  : pressed
                    ? colors.border
                    : colors.surfaceMuted,
              },
            ]}>
            <Txt variant="metaStrong" tone={preset.active ? 'accent' : 'muted'}>{preset.label}</Txt>
          </Pressable>
        ))}
      </View>
      {conflictWarning ? <Txt variant="small" tone="danger">{conflictWarning}</Txt> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  chainRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  chainPressable: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 48,
    paddingVertical: space.xs,
    paddingHorizontal: space.sm,
    marginHorizontal: -space.sm,
    borderRadius: radius.sm,
  },
  iconTile: { width: 32, height: 32, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  chainLabel: { flexShrink: 0 },
  chainValue: { flex: 1, textAlign: 'right' },
  clearBtn: { width: 28, height: 28, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  conflictBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
  },
  conflictClearBtn: { paddingVertical: 4, paddingHorizontal: 6, borderRadius: radius.sm },
  filterBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.sm,
    marginBottom: space.sm,
  },
  pickerGroupHead: { paddingTop: space.sm, paddingBottom: 2 },
  daysHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  daysManageBtn: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingVertical: 2 },
  weekdayHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  weekdays: { flexDirection: 'row', gap: 6 },
  weekday: { flex: 1, height: 38, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  presetRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  presetPill: {
    paddingHorizontal: space.md,
    height: 28,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

