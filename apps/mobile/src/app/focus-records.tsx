import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import {
  Button, Divider, EmptyState, Header, Icon, IconButton, ListSkeleton, ProgressBar, Row, safeBack, Screen, SectionCard, Segmented, SelectBox, Sheet, Txt,
} from '@/components/ui';
import { useDeleteFocus, useFocusSessions } from '@/data/focus';
import { focusBreakdown } from '@/features/focus/breakdown';
import { FocusBreakdown, useFocusRecordName } from '@/features/focus/FocusBreakdown';
import { MIN_RECORD_SECONDS } from '@/features/focus/model';
import { weeklyFocusStats } from '@/features/focus/prefs';
import { useFocusStatus } from '@/features/focus/runtime';
import { KEY_PRIORITY, matchesCombo, useKeyHandler, useScreenFocused } from '@/features/keyboard';
import { FOCUS_GOAL_OPTIONS } from '@/features/settings/labels';
import type { TimeFormat } from '@/features/settings/prefs';
import { setPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { ChoiceSheet } from '@/features/settings/SettingsKit';
import { toggleSelectAll, toggleSelected } from '@/features/tasks/batchUndo';
import { onBack } from '@/lib/back';
import { formatDurationMinutes, formatMinutes, formatTime, logicalDateForInstant, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { sayDone } from '@/lib/say';
import type { FocusSession } from '@/lib/shared';
import { radius, space, useTheme } from '@/theme';

const sessionSeconds = (session: FocusSession) =>
  (session.ended_at ? (new Date(session.ended_at).getTime() - new Date(session.started_at).getTime()) / 1000 : 0);
/** Stopped within a minute of starting: kept out of the lists so an accidental tap leaves no trace. */
const isFalseStart = (session: FocusSession) => session.status === 'cancelled' && sessionSeconds(session) < MIN_RECORD_SECONDS;

function formatSessionTimeRange(
  startedAt: string,
  endedAt: string | null,
  timeZone: string,
  timeFormat: TimeFormat,
): string {
  const start = Temporal.Instant.from(startedAt).toZonedDateTimeISO(timeZone);
  const startStr = formatTime(start.hour * 60 + start.minute, timeFormat);
  const datePrefix = `${start.month}월 ${start.day}일 `;
  if (!endedAt) return datePrefix + startStr;
  const end = Temporal.Instant.from(endedAt).toZonedDateTimeISO(timeZone);
  const endMins = end.hour * 60 + end.minute;
  const samePeriod12h = timeFormat === '12h' && (start.hour < 12) === (end.hour < 12);
  const endStr = samePeriod12h
    ? `${end.hour % 12 === 0 ? 12 : end.hour % 12}:${String(end.minute).padStart(2, '0')}`
    : formatTime(endMins, timeFormat);
  return `${datePrefix}${startStr}–${endStr}`;
}

/** 집중 기록: today's time against the goal, the last week or this month, and every record, to look at or delete. */
export default function FocusRecords() {
  const { colors } = useTheme();
  const isFocused = useScreenFocused();
  const { data: sessions, isPending, isError, refetch } = useFocusSessions();
  const deleteFocus = useDeleteFocus();
  const personalPrefs = usePersonalPrefs();
  const { day, timeZone, todayStats, nameOf } = useFocusStatus();
  const [choosingGoal, setChoosingGoal] = useState(false);
  const [inspectedBarDate, setInspectedBarDate] = useState<string | null>(null);
  const [historyRange, setHistoryRange] = useState<'week' | 'month'>('week');
  const [showAllRecent, setShowAllRecent] = useState(false);
  const [pickedRecord, setPickedRecord] = useState<FocusSession | null>(null);
  const [confirmRecordDelete, setConfirmRecordDelete] = useState<FocusSession | null>(null);
  const [selectedRecordIds, setSelectedRecordIds] = useState<Set<string> | null>(null);
  const [confirmBatchRecordDelete, setConfirmBatchRecordDelete] = useState(false);
  const selectingRecords = selectedRecordIds !== null;

  useFocusEffect(useCallback(() => {
    if (!selectingRecords) return undefined;
    return onBack(() => {
      setSelectedRecordIds(null);
      return true;
    });
  }, [selectingRecords]));
  useFocusEffect(useCallback(() => () => setSelectedRecordIds(null), []));

  const weekly = useMemo(
    () => weeklyFocusStats(sessions ?? [], day, timeZone, personalPrefs.dayStartHour),
    [sessions, day, timeZone, personalPrefs.dayStartHour],
  );

  const weekFirst = useMemo(() => day.subtract({ days: 6 }), [day]);
  const monthFirst = useMemo(() => day.with({ day: 1 }), [day]);
  const month = useMemo(() => (historyRange === 'month'
    ? focusBreakdown(sessions ?? [], monthFirst, day, timeZone, personalPrefs.dayStartHour, () => '') : null),
  [historyRange, sessions, monthFirst, day, timeZone, personalPrefs.dayStartHour]);
  const nameFor = useFocusRecordName(true, Temporal.PlainDate.compare(weekFirst, monthFirst) < 0 ? weekFirst : monthFirst,
    personalPrefs.dayStartHour, nameOf);

  // A focus record is deleted on the server for good, so it is confirmed first rather than offered an undo.
  const deleteRecord = (record: FocusSession) => {
    deleteFocus.mutate(record.id);
    sayDone('집중 기록을 삭제했어요.');
  };

  const allRecent = useMemo(
    () => (sessions ?? []).filter((session) => session.status !== 'running' && !isFalseStart(session)),
    [sessions],
  );
  const filteredRecent = useMemo(() => {
    if (!inspectedBarDate) return allRecent;
    return allRecent.filter((session) =>
      logicalDateForInstant(session.started_at, timeZone, personalPrefs.dayStartHour)?.toString() === inspectedBarDate,
    );
  }, [allRecent, inspectedBarDate, timeZone, personalPrefs.dayStartHour]);
  const recent = useMemo(
    () => (showAllRecent ? filteredRecent.slice(0, 30) : filteredRecent.slice(0, 5)),
    [filteredRecent, showAllRecent],
  );
  const recentRows = useMemo(
    () => recent.map((session) => ({
      session,
      seconds: sessionSeconds(session),
      rangeText: formatSessionTimeRange(session.started_at, session.ended_at, timeZone, personalPrefs.timeFormat),
    })),
    [recent, timeZone, personalPrefs.timeFormat],
  );
  const selectedRecords = useMemo(
    () => (selectingRecords ? recent.filter((session) => selectedRecordIds.has(session.id)) : []),
    [selectingRecords, recent, selectedRecordIds],
  );
  const allRecentSelected = selectingRecords && recent.length > 0 && selectedRecords.length === recent.length;

  const clearRecordSelection = useCallback(() => {
    setSelectedRecordIds(null);
    setConfirmBatchRecordDelete(false);
  }, []);
  const toggleRecordSelect = useCallback((id: string) => {
    haptic.tap();
    setSelectedRecordIds((prev) => toggleSelected(prev, id));
  }, []);
  const toggleSelectAllRecords = useCallback(() => {
    haptic.tap();
    setSelectedRecordIds((prev) => toggleSelectAll(prev, recent.map((session) => session.id)));
  }, [recent]);
  const deleteSelectedRecords = () => {
    if (!selectedRecords.length) return;
    haptic.warning();
    const targets = [...selectedRecords];
    for (const record of targets) {
      deleteFocus.mutate(record.id);
    }
    setSelectedRecordIds(null);
    sayDone(targets.length === 1 ? '집중 기록을 삭제했어요.' : `집중 기록 ${targets.length}개를 삭제했어요.`);
  };
  const inspectedBar = inspectedBarDate ? weekly.days.find((bar) => bar.date === inspectedBarDate) ?? null : null;
  const inspectedDay = useMemo(() => (inspectedBarDate ? Temporal.PlainDate.from(inspectedBarDate) : null), [inspectedBarDate]);

  const goalMinutes = personalPrefs.focusDailyGoalMinutes;
  const todayMinutes = Math.round(todayStats.seconds / 60);
  const reachedGoal = todayStats.seconds >= goalMinutes * 60;
  const chartMax = Math.max(weekly.maxMinutes, goalMinutes > 0 ? goalMinutes : 1);
  const goalLineBottom = goalMinutes > 0 ? Math.min(62, Math.max(4, Math.round((goalMinutes / chartMax) * 64))) : null;

  useKeyHandler(
    (event) => {
      if (event.editing) return false;
      if (matchesCombo(event, 'escape')) {
        if (!event.repeat) clearRecordSelection();
        return true;
      }
      if (matchesCombo(event, 'mod+a')) {
        if (!event.repeat) toggleSelectAllRecords();
        return true;
      }
      return false;
    },
    {
      priority: KEY_PRIORITY.screen + 10,
      enabled: isFocused && selectingRecords && !choosingGoal && !pickedRecord && !confirmRecordDelete && !confirmBatchRecordDelete,
    },
  );

  useKeyHandler(
    (event) => {
      if (event.editing) return false;
      if (matchesCombo(event, 'escape')) {
        if (!event.repeat) setPickedRecord(null);
        return true;
      }
      if (matchesCombo(event, 'delete') || matchesCombo(event, 'backspace')) {
        if (!event.repeat && pickedRecord) {
          haptic.warning();
          setConfirmRecordDelete(pickedRecord);
          setPickedRecord(null);
        }
        return true;
      }
      return false;
    },
    { priority: KEY_PRIORITY.sheet, enabled: isFocused && !!pickedRecord },
  );

  return (
    <Screen>
      <Header title="집중 기록" left={<IconButton name="arrow-left" label="뒤로" onPress={safeBack} />} />
      <ScrollView contentContainerStyle={styles.scroll}>
        {goalMinutes > 0 ? (
          <Pressable accessibilityRole="button" accessibilityHint="하루 집중 목표 바꾸기"
            accessibilityLabel={`오늘 집중 ${todayMinutes}분, 목표 ${goalMinutes}분${reachedGoal ? ', 목표 달성' : ''}`}
            onPress={() => { haptic.tap(); setChoosingGoal(true); }}
            style={({ pressed }) => [styles.goalStrip, { backgroundColor: colors.surface, borderColor: colors.border },
              pressed && { opacity: 0.7 }]}>
            <View style={styles.goalHeading}>
              <Icon name={reachedGoal ? 'check-circle' : 'target'} size={16} color={colors.accentText} />
              <Txt variant="smallStrong" style={{ flex: 1 }} numberOfLines={1}>{reachedGoal ? '목표 달성' : '오늘 집중'}</Txt>
              <Txt variant="smallStrong" tone="accent" tabular>{formatMinutes(todayStats.seconds)}</Txt>
              <Txt variant="small" tone="muted" tabular>/ {formatDurationMinutes(goalMinutes)}</Txt>
              <Icon name="chevron-down" size={14} color={colors.textMuted} />
            </View>
            <ProgressBar value={todayStats.seconds / (goalMinutes * 60)} height={5} />
          </Pressable>
        ) : (
          <Row icon="target" label="하루 집중 목표" detail="꺼짐" onPress={() => { haptic.tap(); setChoosingGoal(true); }} />
        )}
        {weekly.totalCount > 0 || allRecent.length > 0 ? (
          <SectionCard flush>
            <View style={styles.historyBody}>
              <Segmented
                value={historyRange} options={[{ value: 'week', label: '최근 7일' }, { value: 'month', label: '이번 달' }]}
                onChange={(range) => {
                  setHistoryRange(range);
                  setInspectedBarDate(null);
                }} />
              {month ? (
                <View style={styles.monthTotal} accessible>
                  <Txt variant="heading" tabular>{formatMinutes(month.seconds)}</Txt>
                  <Txt variant="small" tone="muted" tabular>{`${day.month}월 · ${month.count}회`}</Txt>
                </View>
              ) : weekly.totalCount > 0 ? (
                <View style={styles.chartSection}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: space.sm }}>
                    <Txt variant="smallStrong" tone={inspectedBar ? 'accent' : 'muted'} tabular numberOfLines={1}>
                      {inspectedBar
                        ? (() => {
                          const d = Temporal.PlainDate.from(inspectedBar.date);
                          return `${d.month}월 ${d.day}일 (${inspectedBar.weekday}) · ${inspectedBar.minutes}분${inspectedBar.count > 0 ? ` (${inspectedBar.count}회)` : ''}`;
                        })()
                        : formatMinutes(weekly.totalSeconds)}
                    </Txt>
                  </View>
                  <View style={styles.chartWrap}>
                    {goalLineBottom !== null ? (
                      <View
                        pointerEvents="none"
                        style={[
                          styles.goalHairline,
                          { bottom: 22 + goalLineBottom, borderTopColor: colors.control },
                        ]} />
                    ) : null}
                    <View style={styles.chart} accessibilityLabel={`최근 7일 집중 ${formatMinutes(weekly.totalSeconds)}`}>
                      {weekly.days.map((bar) => {
                        const height = bar.minutes > 0 ? Math.max(8, Math.round((bar.minutes / chartMax) * 64)) : 4;
                        const inspected = inspectedBarDate ? bar.date === inspectedBarDate : bar.isToday;
                        const showValue = inspectedBarDate ? inspected : (bar.isToday && bar.minutes > 0);
                        return (
                          <Pressable
                            key={bar.date}
                            accessibilityRole="button"
                            accessibilityLabel={`${bar.weekday}요일 ${bar.minutes}분`}
                            accessibilityState={{ selected: inspectedBarDate === bar.date }}
                            onPress={() => {
                              haptic.tap();
                              setShowAllRecent(false);
                              setInspectedBarDate((prev) => (prev === bar.date ? null : bar.date));
                            }}
                            style={({ pressed }) => [styles.barCol, pressed && { opacity: 0.7 }]}>
                            <Txt variant="small" tone={inspected ? 'accent' : 'faint'} tabular numberOfLines={1} style={{ height: 18 }}>
                              {showValue ? `${bar.minutes}분` : ''}
                            </Txt>
                            <View style={styles.barTrack}>
                              <View
                                style={[
                                  styles.barFill,
                                  {
                                    height,
                                    backgroundColor: bar.minutes === 0
                                      ? colors.surfaceMuted
                                      : inspected ? colors.accent : colors.accentRamp[1],
                                  },
                                ]} />
                            </View>
                            <Txt
                              variant="small"
                              tone={inspected ? 'accent' : bar.isToday ? 'default' : 'muted'}
                              style={{ fontWeight: inspected || bar.isToday ? '700' : '500' }}>
                              {bar.weekday}
                            </Txt>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                </View>
              ) : null}

              <FocusBreakdown
                key={historyRange} sessions={sessions ?? []} dayStartHour={personalPrefs.dayStartHour} nameFor={nameFor}
                first={inspectedDay ?? (month ? monthFirst : weekFirst)} last={inspectedDay ?? day} />

              {allRecent.length > 0 ? <Divider /> : null}

              {allRecent.length > 0 ? (
                <View style={styles.recentSection}>
                  <View style={styles.recentHeader}>
                    <Txt variant="smallStrong" tone="muted" accessibilityRole="header" style={{ flex: 1 }} numberOfLines={1}>
                      {inspectedBar
                        ? `${Temporal.PlainDate.from(inspectedBar.date).month}월 ${Temporal.PlainDate.from(inspectedBar.date).day}일 (${inspectedBar.weekday}) 기록`
                        : '최근 기록'}
                    </Txt>
                    <View style={styles.recentHeaderActions}>
                      {inspectedBar ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="날짜 필터 해제"
                          hitSlop={8}
                          onPress={() => {
                            haptic.tap();
                            setInspectedBarDate(null);
                          }}>
                          <Txt variant="small" tone="accent" style={styles.strongText}>전체 보기</Txt>
                        </Pressable>
                      ) : null}
                      {recent.length > 0 || selectingRecords ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={selectingRecords ? '선택 취소' : '집중 기록 여러 개 선택'}
                          hitSlop={8}
                          onPress={() => {
                            haptic.tap();
                            if (selectingRecords) clearRecordSelection();
                            else setSelectedRecordIds(new Set());
                          }}
                          style={({ pressed }) => [styles.recentTextBtn, pressed && { opacity: 0.6 }]}>
                          <Txt variant="small" tone={selectingRecords ? 'accent' : 'faint'} style={styles.strongText}>
                            {selectingRecords ? '취소' : '선택'}
                          </Txt>
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                  {selectingRecords ? (
                    <View style={[styles.selectBar, { backgroundColor: colors.surfaceMuted }]}>
                      <Txt variant="small" tone="muted" tabular style={styles.strongText}>
                        {selectedRecords.length}개 선택됨
                      </Txt>
                      <View style={{ flex: 1 }} />
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={allRecentSelected ? '모두 해제' : '모두 선택'}
                        hitSlop={8}
                        onPress={toggleSelectAllRecords}
                        style={({ pressed }) => [styles.recentTextBtn, pressed && { opacity: 0.6 }]}>
                        <Txt variant="small" tone="muted" style={styles.strongText}>
                          {allRecentSelected ? '모두 해제' : '모두 선택'}
                        </Txt>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`선택한 집중 기록 ${selectedRecords.length}개 삭제`}
                        disabled={selectedRecords.length === 0}
                        hitSlop={8}
                        onPress={() => {
                          haptic.warning();
                          setConfirmBatchRecordDelete(true);
                        }}
                        style={({ pressed }) => [
                          styles.deletePill,
                          {
                            backgroundColor: colors.dangerSoft,
                            opacity: selectedRecords.length === 0 ? 0.45 : pressed ? 0.7 : 1,
                          },
                        ]}>
                        <Txt variant="small" tone="danger" style={styles.strongText} tabular>
                          {selectedRecords.length > 0 ? `${selectedRecords.length}개 삭제` : '삭제'}
                        </Txt>
                      </Pressable>
                    </View>
                  ) : null}
                  {recentRows.length > 0 ? (
                    recentRows.map(({ session, seconds, rangeText }) => {
                      const isSelected = selectingRecords && selectedRecordIds.has(session.id);
                      return (
                        <Pressable
                          key={session.id}
                          accessibilityRole={selectingRecords ? 'checkbox' : 'button'}
                          accessibilityState={selectingRecords ? { checked: isSelected } : undefined}
                          accessibilityLabel={selectingRecords
                            ? nameFor(session)
                            : nameFor(session) + ' 기록 보기'}
                          onPress={() => {
                            if (selectingRecords) {
                              toggleRecordSelect(session.id);
                            } else {
                              setPickedRecord(session);
                            }
                          }}
                          style={({ pressed }) => [
                            styles.recentRow,
                            selectingRecords && styles.recentRowSelectable,
                            isSelected && { backgroundColor: colors.accentSoft },
                            pressed && !isSelected && { opacity: 0.6 },
                          ]}>
                          {selectingRecords ? (
                            <SelectBox selected={isSelected} size={20} />
                          ) : (
                            <Icon
                              name={session.status === 'completed' ? 'check-circle' : 'x-circle'} size={18}
                              color={session.status === 'completed' ? colors.textMuted : colors.textFaint} />
                          )}
                          <View style={{ flex: 1 }}>
                            <Txt numberOfLines={1}>{nameFor(session)}</Txt>
                            <Txt variant="small" tone="muted" tabular>{rangeText}</Txt>
                          </View>
                          <Txt variant="smallStrong" tone={session.status === 'completed' ? 'default' : 'faint'} tabular>
                            {formatMinutes(seconds)}
                          </Txt>
                        </Pressable>
                      );
                    })
                  ) : (
                    <Txt variant="small" tone="muted" style={{ paddingVertical: space.sm }}>
                      이날 집중 기록이 없어요.
                    </Txt>
                  )}
                  {filteredRecent.length > 5 ? (
                    <Button
                      label={showAllRecent ? '접기' : `더 보기 (${Math.min(filteredRecent.length, 30) - 5}개 더)`}
                      kind="ghost"
                      onPress={() => setShowAllRecent((v) => !v)}
                      style={{ minHeight: 40 }} />
                  ) : null}
                </View>
              ) : null}
            </View>
          </SectionCard>
        ) : sessions ? <Txt variant="small" tone="muted">아직 집중 기록이 없어요.</Txt>
          : isError ? <EmptyState title="불러오지 못했어요." message="인터넷 연결을 확인한 뒤 다시 시도해 주세요."
            action={<Button label="다시 시도" kind="secondary" onPress={() => void refetch()} />} />
            : isPending ? <ListSkeleton /> : null}
      </ScrollView>

      <ChoiceSheet visible={choosingGoal} onClose={() => setChoosingGoal(false)} label="하루 집중 목표"
        options={FOCUS_GOAL_OPTIONS} value={goalMinutes}
        onChange={(focusDailyGoalMinutes) => setPersonalPrefs({ focusDailyGoalMinutes })} />

      <Sheet visible={!!pickedRecord} onClose={() => setPickedRecord(null)} title="집중 기록">
        {pickedRecord ? (() => {
          const seconds = sessionSeconds(pickedRecord);
          const completed = pickedRecord.status === 'completed';
          const rangeText = formatSessionTimeRange(pickedRecord.started_at, pickedRecord.ended_at, timeZone, personalPrefs.timeFormat);
          return (
            <View style={{ gap: space.sm }}>
              <View style={styles.recordHead}>
                <Txt variant="bodyStrong" style={{ flex: 1 }}>{nameFor(pickedRecord)}</Txt>
                <View style={[styles.statusBadge, { backgroundColor: completed ? colors.accentSoft : colors.surfaceMuted }]}>
                  <Icon name={completed ? 'check-circle' : 'x-circle'} size={13} color={completed ? colors.accentText : colors.textMuted} />
                  <Txt variant="small" tone={completed ? 'accent' : 'muted'} style={{ fontWeight: '700' }}>
                    {completed ? '완료됨' : '중단됨'}
                  </Txt>
                </View>
              </View>
              <Txt tone="muted" tabular style={{ marginBottom: space.md }}>
                {`${rangeText} · ${formatMinutes(seconds)}`}
              </Txt>
              <Button
                label="이 기록 삭제" kind="danger" icon="trash-2"
                onPress={() => {
                  setConfirmRecordDelete(pickedRecord);
                  setPickedRecord(null);
                }} />
              <Button label="닫기" kind="secondary" onPress={() => setPickedRecord(null)} />
            </View>
          );
        })() : null}
      </Sheet>

      <ConfirmSheet
        visible={!!confirmRecordDelete && !pickedRecord}
        title={confirmRecordDelete?.status === 'completed' ? '집중 기록을 삭제할까요?' : '중단된 기록을 삭제할까요?'}
        message={confirmRecordDelete?.status === 'completed'
          ? '집중 합계에서도 빠지고 되돌릴 수 없어요.'
          : '삭제한 중단 기록은 되돌릴 수 없어요.'}
        onConfirm={() => { if (confirmRecordDelete) deleteRecord(confirmRecordDelete); }}
        onClose={() => setConfirmRecordDelete(null)} />

      <ConfirmSheet
        visible={confirmBatchRecordDelete}
        title={selectedRecords.length === 1 ? '집중 기록을 삭제할까요?' : `선택한 집중 기록 ${selectedRecords.length}개를 삭제할까요?`}
        message={selectedRecords.some(({ status }) => status === 'completed')
          ? '집중 합계에서도 빠지고 되돌릴 수 없어요.'
          : '삭제한 중단 기록은 되돌릴 수 없어요.'}
        onConfirm={deleteSelectedRecords}
        onClose={() => setConfirmBatchRecordDelete(false)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: space.lg, paddingTop: space.xs, paddingBottom: space.xl, gap: space.md },
  goalStrip: {
    alignSelf: 'stretch', gap: space.sm, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.card,
    paddingHorizontal: space.lg, paddingVertical: space.md,
  },
  goalHeading: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  historyBody: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.xs,
    gap: space.md,
  },
  monthTotal: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: space.sm },
  chartSection: { gap: space.md },
  chartWrap: { position: 'relative' },
  goalHairline: {
    position: 'absolute',
    left: 0,
    right: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderStyle: 'dashed',
    opacity: 0.65,
  },
  chart: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, height: 108 },
  barCol: { flex: 1, alignItems: 'center', gap: 4 },
  barTrack: { height: 64, justifyContent: 'flex-end', width: '100%', alignItems: 'center' },
  barFill: { width: 22, borderRadius: 6 },
  recentSection: { gap: space.xs },
  recentHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    marginBottom: space.xs,
  },
  recentHeaderActions: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexShrink: 0 },
  recentTextBtn: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 8 },
  strongText: { fontWeight: '700' },
  selectBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: 6,
    marginBottom: space.xs,
  },
  deletePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  recentRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52 },
  recentRowSelectable: {
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    marginHorizontal: -space.sm,
  },
  recordHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
});
