import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';

import { useSession } from '@/data/session';
import { saveDays, useRecovery } from '@/features/sync/assistantSave';
import { dayKeys } from '../../../../../packages/shared/dayChanges';
import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Button, Chip, Divider, Icon, IconButton, Sheet, Txt } from '@/components/ui';
import { weekdayOrder, weekdayShortName } from '@/features/habits/schedule';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useLogicalTodayKey } from '@/lib/clock';
import { type PlainDate, Temporal, weekdayLabels } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { leadingBlanks } from '@/lib/yearView';
import { fontFamily, radius, space, useTheme } from '@/theme';

import {
  allDayKinds,
  CUSTOM_DAY_KIND_ICONS,
  type CustomDayKind,
  type DayKind,
  dayKindCellBadge,
  type DayKindIcon,
  dayKindIcon,
  dayKindLabel,
  dayKindOn,
  type DayKindOption,
  dayKindShortLabel,
  hiddenBuiltinOptions,
  isoWeekday,
  KEEP_PAST_DAYS,
  MAX_CUSTOM_DAY_KINDS,
  MAX_DAY_KIND_LABEL_CHARS,
  nextDayKind,
  otherDayKind,
  weekdayKind,
} from './model';
import { addCustomDayKind, dayTypes, removeDayKind, restoreBuiltinDayKind, setDayKind, setWeekdayKind } from './store';

/**
 * 요일별 기본 하루 유형: with built-in 출근/쉬는 날 only, seven chips toggle work vs rest;
 * when custom categories exist or built-ins were removed, each chip shows its assigned short label and cycles across active categories.
 */
export function WorkWeekPicker() {
  const { startOfWeek } = usePersonalPrefs();
  const { week, custom, hiddenBuiltins } = dayTypes.useValue();
  const options = allDayKinds(custom, hiddenBuiltins);
  const hasBuiltinsOnly = custom.length === 0 && (hiddenBuiltins?.length ?? 0) === 0;
  if (options.length === 0) {
    return <Txt variant="small" tone="muted">활성화된 하루 유형이 없어요.</Txt>;
  }
  return (
    <View style={styles.week}>
      {weekdayOrder(startOfWeek).map((weekday) => {
        const kind = weekdayKind(weekday, week, custom, hiddenBuiltins);
        const label = dayKindLabel(kind, custom, hiddenBuiltins);
        const short = dayKindShortLabel(kind, custom, hiddenBuiltins);
        const selected = hasBuiltinsOnly ? kind === 'work' : (options.length > 1 ? kind !== 'rest' : true);
        return (
          <Chip
            key={weekday}
            label={hasBuiltinsOnly ? weekdayShortName(weekday) : `${weekdayShortName(weekday)} · ${short}`}
            selected={selected}
            accessibilityLabel={`${weekdayShortName(weekday)}요일 ${label}`}
            onPress={() => {
              if (options.length <= 1) return;
              haptic.tap();
              setWeekdayKind(
                weekday,
                hasBuiltinsOnly ? (kind === 'work' ? 'rest' : 'work') : nextDayKind(kind, custom, hiddenBuiltins),
              );
            }} />
        );
      })}
    </View>
  );
}

/**
 * 하루 유형 관리: lets the owner create and delete any day category (including built-in 출근하는 날 / 쉬는 날
 * and custom categories like 짱, 주간, 비번). Deleted built-ins can be restored in one tap or by re-adding their name.
 */
export function DayKindManageSheet({
  visible,
  onClose,
  onCreated,
  onDeleted,
}: {
  visible: boolean;
  onClose: () => void;
  onCreated?: (created: CustomDayKind) => void;
  onDeleted?: (id: string) => void;
}) {
  if (!visible) return null;
  return (
    <DayKindManageSheetInner
      visible={visible}
      onClose={onClose}
      onCreated={onCreated}
      onDeleted={onDeleted}
    />
  );
}

function DayKindManageSheetInner({
  visible,
  onClose,
  onCreated,
  onDeleted,
}: {
  visible: boolean;
  onClose: () => void;
  onCreated?: (created: CustomDayKind) => void;
  onDeleted?: (id: string) => void;
}) {
  const { colors } = useTheme();
  const { height: windowHeight } = useWindowDimensions();
  const { custom, hiddenBuiltins } = dayTypes.useValue();
  const options = allDayKinds(custom, hiddenBuiltins);
  const hiddenOptions = hiddenBuiltinOptions(hiddenBuiltins);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState<DayKindIcon>('shield');
  const { account } = useSession();
  const previous = useRecovery(account?.id ?? '', dayKeys[2]);
  const [restoreRevision, setRestoreRevision] = useState<number>();
  const [saving, setSaving] = useState(false);
  const frames = (previous?.payload as { frames?: unknown[] } | undefined)?.frames;
  const [deleteTarget, setDeleteTarget] = useState<DayKindOption | null>(null);

  const trimmed = name.trim();
  const matchesHiddenBuiltin = hiddenOptions.some((opt) => trimmed === opt.label || trimmed === opt.shortLabel);
  const canAdd = trimmed.length > 0 && (matchesHiddenBuiltin || custom.length < MAX_CUSTOM_DAY_KINDS);

  const handleAdd = () => {
    if (!trimmed) return;
    const result = addCustomDayKind(trimmed, icon);
    if (result.created) {
      haptic.success();
      setName('');
      onCreated?.(result.created);
      showToast(result.restoredBuiltin
        ? `‘${result.created.label}’ 유형을 다시 추가했어요.`
        : `‘${result.created.label}’ 유형을 추가했어요.`);
      return;
    }
    haptic.light();
    if (result.reason === 'duplicate') {
      showToast('이미 같은 이름의 유형이 있어요.');
    } else if (result.reason === 'limit') {
      showToast(`사용자 유형은 최대 ${MAX_CUSTOM_DAY_KINDS}개까지 만들 수 있어요.`);
    }
  };

  return (
    <>
      <Sheet visible={visible} onClose={onClose} title="하루 유형 관리">
        <ScrollView
          keyboardShouldPersistTaps="handled"
          style={{ maxHeight: Math.min(300, Math.round(windowHeight * 0.38)) }}>
          {options.length === 0 ? (
            <View style={styles.emptyManage}>
              <Txt variant="small" tone="muted">활성화된 하루 유형이 없어요. 아래에서 새 유형을 추가하거나 기본 유형을 되살릴 수 있어요.</Txt>
            </View>
          ) : (
            options.map((opt, idx) => (
              <View key={opt.id}>
                {idx > 0 ? <Divider /> : null}
                <View style={styles.manageRow}>
                  <View style={[styles.manageIconBadge, { backgroundColor: colors.surfaceMuted }]}>
                    <Icon name={opt.icon} size={15} color={colors.textMuted} />
                  </View>
                  <Txt variant="body" style={{ flex: 1 }} numberOfLines={1}>{opt.label}</Txt>
                  <IconButton
                    name="trash-2"
                    label={`${opt.label} 삭제`}
                    size={17}
                    color={colors.textMuted}
                    onPress={() => {
                      haptic.tap();
                      setDeleteTarget(opt);
                    }}
                  />
                </View>
              </View>
            ))
          )}
        </ScrollView>

        {previous && Array.isArray(frames) && frames.length > 0 ? (
          <Button kind="secondary" icon="rotate-ccw" label="비서의 마지막 변경 되돌리기"
            disabled={saving} onPress={() => setRestoreRevision(previous.revision)} />
        ) : null}

        {hiddenOptions.length > 0 ? (
          <View style={styles.restoreBlock}>
            <Txt variant="caption" tone="muted">삭제한 기본 유형 다시 추가</Txt>
            <View style={styles.restoreRow}>
              {hiddenOptions.map((opt) => (
                <Chip
                  key={opt.id}
                  label={`${opt.label} 복원`}
                  icon={opt.icon}
                  accessibilityLabel={`${opt.label} 다시 추가`}
                  onPress={() => {
                    haptic.success();
                    restoreBuiltinDayKind(opt.id as 'work' | 'rest');
                    showToast(`‘${opt.label}’ 유형을 다시 추가했어요.`);
                  }}
                />
              ))}
            </View>
          </View>
        ) : null}

        <Divider style={{ marginVertical: space.sm }} />

        <View style={styles.addBlock}>
          <Txt variant="eyebrow" tone="muted">새 유형 추가</Txt>
          <View style={styles.addInputRow}>
            <TextInput
              value={name}
              onChangeText={setName}
              maxLength={MAX_DAY_KIND_LABEL_CHARS}
              placeholder="예: 짱, 주간, 비번"
              placeholderTextColor={colors.textFaint}
              accessibilityLabel="새 하루 유형 이름"
              returnKeyType="done"
              onSubmitEditing={handleAdd}
              style={[styles.addInput, { backgroundColor: colors.surfaceMuted, color: colors.text }]}
            />
            <Button
              label="추가"
              kind="primary"
              icon="plus"
              disabled={!canAdd}
              onPress={handleAdd}
              style={styles.addBtn}
            />
          </View>
          <View style={styles.iconRow}>
            {CUSTOM_DAY_KIND_ICONS.map((candidate) => {
              const selected = candidate === icon;
              return (
                <Pressable
                  key={candidate}
                  accessibilityRole="button"
                  accessibilityLabel={`아이콘 ${candidate}`}
                  accessibilityState={{ selected }}
                  onPress={() => {
                    haptic.tap();
                    setIcon(candidate);
                  }}
                  style={[
                    styles.iconChoice,
                    {
                      backgroundColor: selected ? colors.accentSoft : colors.surfaceMuted,
                      borderColor: selected ? colors.accent : colors.surfaceMuted,
                    },
                  ]}>
                  <Icon name={candidate} size={15} color={selected ? colors.accentText : colors.textMuted} />
                </Pressable>
              );
            })}
          </View>
        </View>
      </Sheet>

      <ConfirmSheet visible={restoreRevision !== undefined} title="하루 유형을 되돌릴까요?" confirmLabel="되돌리기" confirmKind="primary" icon="rotate-ccw"
        message="마지막 합치기 또는 삭제 전의 유형과 습관, 날짜, 요일 연결을 복원해요."
        onClose={() => setRestoreRevision(undefined)}
        onConfirm={() => {
          if (!account || !restoreRevision || saving) return;
          setSaving(true);
          setRestoreRevision(undefined);
          void saveDays(account.id, [], { undoRevision: restoreRevision })
            .then(ok => showToast(ok ? '하루 유형을 되돌렸어요.' : '복원했어요. 동기화를 기다리고 있어요.'))
            .catch(() => showToast('연결이 달라졌거나 동기화가 필요해요.', { tone: 'error' }))
            .finally(() => setSaving(false));
        }} />
      <ConfirmSheet
        visible={!!deleteTarget}
        title={deleteTarget ? `‘${deleteTarget.label}’ 유형을 삭제할까요?` : ''}
        message={deleteTarget?.builtin
          ? '이 유형으로 지정된 날짜와 요일 설정이 정리되고, 연결된 습관은 모든 날로 바뀝니다. 원하면 언제든 다시 추가할 수 있어요.'
          : '이 유형으로 지정된 날짜는 요일 기본값으로 돌아가고, 연결된 습관은 모든 날로 바뀝니다.'}
        onConfirm={() => {
          if (!deleteTarget) return;
          const id = deleteTarget.id;
          const label = deleteTarget.label;
          removeDayKind(id);
          onDeleted?.(id);
          setDeleteTarget(null);
          haptic.medium();
          showToast(`‘${label}’ 유형을 삭제했습니다.`);
        }}
        onClose={() => setDeleteTarget(null)}
      />
    </>
  );
}

/**
 * 날짜별 하루 유형 달력:
 * - With built-in 출근/쉬는 날 only: a tap flips the date between work and rest.
 * - With custom categories or modified built-ins: select a category brush at the top and tap dates to paint them
 *   (tapping a date that already wears the selected brush clears it back to its weekday default).
 */
export function DayKindCalendarSheet({ visible, onClose, initial }: { visible: boolean; onClose: () => void; initial?: PlainDate }) {
  if (!visible) return null;
  return <DayKindCalendarSheetInner visible={visible} onClose={onClose} initial={initial} />;
}

function DayKindCalendarSheetInner({ visible, onClose, initial }: { visible: boolean; onClose: () => void; initial?: PlainDate }) {
  const { colors } = useTheme();
  const { startOfWeek, dayStartHour } = usePersonalPrefs();
  const state = dayTypes.useValue();
  const options = allDayKinds(state.custom, state.hiddenBuiltins);
  const hasBuiltinsOnly = state.custom.length === 0 && (state.hiddenBuiltins?.length ?? 0) === 0;
  const useBrushMode = !hasBuiltinsOnly && options.length > 0;
  const todayIso = useLogicalTodayKey(dayStartHour);
  const today = useMemo(() => Temporal.PlainDate.from(todayIso), [todayIso]);
  const todayMonth = useMemo(() => today.toPlainYearMonth(), [today]);
  const oldestEditable = useMemo(() => today.subtract({ days: KEEP_PAST_DAYS }), [today]);
  const oldestMonth = useMemo(() => oldestEditable.toPlainYearMonth(), [oldestEditable]);
  const initialIso = initial?.toString();
  const [month, setMonth] = useState(() => (initial ?? today).toPlainYearMonth());
  const [brush, setBrush] = useState<DayKind>(() => state.custom[0]?.id ?? options[0]?.id ?? 'work');
  const [manageOpen, setManageOpen] = useState(false);
  const prevVisibleRef = useRef(visible);

  useEffect(() => {
    if (visible && !prevVisibleRef.current) {
      const target = (initialIso ? Temporal.PlainDate.from(initialIso) : today).toPlainYearMonth();
      setMonth(Temporal.PlainYearMonth.compare(target, oldestMonth) < 0 ? oldestMonth : target);
    }
    prevVisibleRef.current = visible;
  }, [visible, initialIso, today, oldestMonth]);

  const activeBrush: DayKind = options.some((opt) => opt.id === brush) ? brush : (options[0]?.id ?? '');
  const canPrev = Temporal.PlainYearMonth.compare(month, oldestMonth) > 0;
  const isCurrentMonth = month.equals(todayMonth);
  const customCount = Object.keys(state.kinds).length;
  const monthKey = month.toString();
  const rows = useMemo(() => {
    const ym = Temporal.PlainYearMonth.from(monthKey);
    const first = ym.toPlainDate({ day: 1 });
    const blanks = leadingBlanks(ym.year, ym.month, startOfWeek);
    const cells: (PlainDate | null)[] = [
      ...Array.from({ length: blanks }, () => null),
      ...Array.from({ length: ym.daysInMonth }, (_, index) => first.add({ days: index })),
    ];
    while (cells.length % 7) cells.push(null);
    return Array.from({ length: cells.length / 7 }, (_, row) => cells.slice(row * 7, row * 7 + 7));
  }, [monthKey, startOfWeek]);
  const legendBuiltins = options.filter((opt) => opt.builtin);

  return (
    <>
      <Sheet visible={visible} onClose={onClose} title={hasBuiltinsOnly ? '날짜별 출근 · 쉬는 날' : '날짜별 하루 유형'}>
        {useBrushMode ? (
          <View style={styles.brushRow}>
            {options.map((opt) => (
              <Chip
                key={opt.id}
                label={opt.shortLabel}
                icon={opt.icon}
                selected={opt.id === activeBrush}
                accessibilityLabel={`${opt.label} 선택`}
                onPress={() => {
                  haptic.tap();
                  setBrush(opt.id);
                }}
              />
            ))}
          </View>
        ) : null}

        {options.length === 0 ? (
          <View style={styles.emptyManage}>
            <Txt variant="small" tone="muted">활성화된 하루 유형이 없어요. 아래 ‘유형 추가 · 관리’에서 추가해 주세요.</Txt>
          </View>
        ) : (
          <>
            <View style={styles.monthHead}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="이전 달"
                accessibilityState={{ disabled: !canPrev }}
                disabled={!canPrev}
                hitSlop={8}
                onPress={() => {
                  haptic.tap();
                  setMonth(month.subtract({ months: 1 }));
                }}
                style={({ pressed }) => [
                  styles.navBtn,
                  canPrev && pressed && { backgroundColor: colors.surfaceMuted },
                  !canPrev && styles.navBtnDisabled,
                ]}>
                <Icon name="chevron-left" size={22} color={canPrev ? colors.textMuted : colors.textFaint} />
              </Pressable>
              <View style={styles.monthCenter}>
                <Txt variant="bodyStrong" accessibilityRole="header">{`${month.year}년 ${month.month}월`}</Txt>
                {!isCurrentMonth ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="이번 달로 이동"
                    hitSlop={8}
                    onPress={() => {
                      haptic.tap();
                      setMonth(todayMonth);
                    }}
                    style={({ pressed }) => [styles.todayBtn, { backgroundColor: colors.accentSoft, opacity: pressed ? 0.65 : 1 }]}>
                    <Txt variant="caption" tone="accent" style={{ fontWeight: '700' }}>오늘</Txt>
                  </Pressable>
                ) : null}
              </View>
              <IconButton name="chevron-right" label="다음 달" onPress={() => setMonth(month.add({ months: 1 }))} color={colors.textMuted} />
            </View>
            <View style={styles.gridRow}>
              {weekdayLabels(startOfWeek).map((name) => (
                <Txt key={name} variant="caption" tone="faint" style={styles.weekdayName}>{name}</Txt>
              ))}
            </View>
            {rows.map((row, index) => (
              <View key={index} style={styles.gridRow}>
                {row.map((date, column) => {
                  if (!date) return <View key={column} style={styles.cell} />;
                  const iso = date.toString();
                  const kind = dayKindOn(iso, state.kinds, state.week, state.custom, state.hiddenBuiltins);
                  const set = iso in state.kinds;
                  const isToday = iso === todayIso;
                  const tooOld = iso < oldestEditable.toString();
                  const label = dayKindLabel(kind, state.custom, state.hiddenBuiltins);
                  const badge = dayKindCellBadge(kind, state.custom, state.hiddenBuiltins);
                  return (
                    <Pressable
                      key={column} accessibilityRole="button"
                      accessibilityLabel={`${date.month}월 ${date.day}일 ${label}${tooOld ? ', 변경 불가' : set ? '' : ', 요일 기본값'}`}
                      onPress={() => {
                        if (tooOld) {
                          haptic.light();
                          showToast(`최근 ${KEEP_PAST_DAYS}일 이전 날짜는 변경할 수 없어요.`);
                          return;
                        }
                        if (options.length <= 1) return;
                        haptic.tap();
                        const usual = weekdayKind(isoWeekday(iso), state.week, state.custom, state.hiddenBuiltins);
                        if (useBrushMode) {
                          const next = kind === activeBrush ? null : (activeBrush === usual ? null : activeBrush);
                          setDayKind(iso, next);
                        } else {
                          const next = otherDayKind(kind);
                          setDayKind(iso, next === usual ? null : next);
                        }
                      }}
                      style={({ pressed }) => [
                        styles.cell,
                        { backgroundColor: set ? colors.accentSoft : 'transparent', opacity: tooOld ? 0.35 : pressed ? 0.6 : 1 },
                        isToday && { borderColor: colors.accent, borderWidth: 1 },
                      ]}>
                      <Txt variant="small" tone={tooOld ? 'faint' : set ? 'accent' : 'default'} tabular>{date.day}</Txt>
                      {badge ? (
                        <Txt variant="caption" tone={set ? 'accent' : 'faint'} numberOfLines={1} style={styles.cellBadge}>
                          {badge}
                        </Txt>
                      ) : (
                        <Icon
                          name={dayKindIcon(kind, state.custom, state.hiddenBuiltins)} size={11}
                          color={set ? colors.accentText : colors.textFaint} />
                      )}
                    </Pressable>
                  );
                })}
              </View>
            ))}
            <View style={styles.legend}>
              {legendBuiltins.map((opt) => (
                <View key={opt.id} style={styles.legendItem}>
                  <Icon name={opt.icon} size={12} color={colors.textFaint} />
                  <Txt variant="caption" tone="faint">{opt.shortLabel}</Txt>
                </View>
              ))}
              <View style={styles.legendItem}>
                <View style={[styles.legendSwatch, { backgroundColor: colors.accentSoft }]} />
                <Txt variant="caption" tone="faint">직접 지정</Txt>
              </View>
            </View>
          </>
        )}
        <View style={styles.footerActions}>
          <Button
            label="유형 추가 · 관리"
            kind="secondary"
            icon="tag"
            onPress={() => {
              haptic.tap();
              setManageOpen(true);
            }}
            style={styles.footerBtn}
          />
          {customCount > 0 ? (
            <Button
              label={`직접 지정 초기화 (${customCount}일)`}
              kind="ghost"
              icon="rotate-ccw"
              onPress={() => {
                const previousKinds = { ...state.kinds };
                dayTypes.set((previous) => ({ ...previous, kinds: {} }));
                showToast('날짜별 직접 지정을 초기화했습니다.', {
                  actionLabel: '실행 취소',
                  onAction: () => dayTypes.set((previous) => ({ ...previous, kinds: previousKinds })),
                });
              }}
              style={styles.footerBtn}
            />
          ) : null}
        </View>
      </Sheet>
      <DayKindManageSheet visible={manageOpen} onClose={() => setManageOpen(false)} />
    </>
  );
}

const styles = StyleSheet.create({
  week: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  brushRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: space.sm },
  monthHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  navBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  navBtnDisabled: { opacity: 0.35 },
  monthCenter: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  todayBtn: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill },
  gridRow: { flexDirection: 'row' },
  weekdayName: { flex: 1, textAlign: 'center', paddingVertical: 4 },
  cell: {
    flex: 1, aspectRatio: 1, alignItems: 'center', justifyContent: 'center', gap: 1, margin: 2, borderRadius: radius.sm,
  },
  cellBadge: { fontSize: 10, lineHeight: 12, fontWeight: '700' },
  legend: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.md, marginTop: space.md,
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendSwatch: { width: 10, height: 10, borderRadius: 3 },
  footerActions: { gap: space.xs, marginTop: space.sm },
  footerBtn: { minHeight: 40 },
  manageRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.sm, minHeight: 44 },
  manageIconBadge: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  emptyManage: { paddingVertical: space.md },
  restoreBlock: { gap: space.xs, marginTop: space.sm },
  restoreRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  addBlock: { gap: space.sm },
  addInputRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  addInput: {
    flex: 1, fontFamily, fontSize: 15, minHeight: 42, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm,
  },
  addBtn: { minHeight: 42, paddingHorizontal: space.md },
  iconRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  iconChoice: {
    width: 34, height: 34, borderRadius: radius.md, borderWidth: 1, alignItems: 'center', justifyContent: 'center',
  },
});
