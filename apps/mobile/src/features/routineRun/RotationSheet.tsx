import { useMemo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Button, Chip, Divider, Icon, IconButton, Segmented, Sheet, Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { uuid } from '@/lib/ids';
import { showToast } from '@/lib/toast';
import { fontFamily, radius, space, useTheme } from '@/theme';

import { AppPickerSheet } from './AppPicker';
import {
  MAX_POMODORO_SUBJECTS, minutesLabel, normalizePomodoroSubjects, POMODORO_PATTERNS, type PomodoroSubject,
} from './durations';
import {
  addRotationGroup, type PomodoroRotationGroup, removeRotationGroup, type RotationRepeatMode, updateRotationGroup,
} from './rotations';
import {
  HabitSubjectPickerBody, PomodoroTimingBody, RotationAddActions, RotationFlowStrip, RotationSubjectList,
  type SubjectDraft, SubjectEditorBody, subjectToDraft,
} from './RoutineRunSetup';

export interface RotationSheetProps {
  visible: boolean;
  onClose: () => void;
  initialGroup?: PomodoroRotationGroup | null;
  initialSubjects?: PomodoroSubject[];
  onStart: (group: PomodoroRotationGroup) => void;
}

type SubView =
  | { kind: 'main' }
  | { kind: 'pickHabit' }
  | { kind: 'addSubject' }
  | { kind: 'editSubject'; index: number }
  | { kind: 'timing' };

const CYCLE_CHOICES = [1, 2, 3, 4] as const;

function defaultRotationName(items: readonly PomodoroSubject[]): string {
  if (items.length === 0) return '번갈아 뽀모도로';
  if (items.length === 1) return `${items[0].name} 뽀모도로`.slice(0, 60).trim();
  if (items.length === 2) return `${items[0].name} ↔ ${items[1].name}`.slice(0, 60).trim();
  return `${items[0].name} 외 ${items.length - 1}과목`.slice(0, 60).trim();
}

/**
 * Reusable editor & launcher for interleaved multi-subject Pomodoro groups (`PomodoroRotationGroup`).
 * Uses inline sub-views inside one Sheet so nested Modals are never stacked, and keeps strictly 1 primary button.
 */
export function RotationSheet({ visible, onClose, initialGroup, initialSubjects, onStart }: RotationSheetProps) {
  const { colors } = useTheme();
  const [wasVisible, setWasVisible] = useState(false);
  const [name, setName] = useState('');
  const [items, setItems] = useState<PomodoroSubject[]>([]);
  const [focus, setFocus] = useState(POMODORO_PATTERNS[0].focus);
  const [rest, setRest] = useState(POMODORO_PATTERNS[0].rest);
  const [repeatMode, setRepeatMode] = useState<RotationRepeatMode>('loop');
  const [cycles, setCycles] = useState(2);
  const [subView, setSubView] = useState<SubView>({ kind: 'main' });
  const [subjectDraft, setSubjectDraft] = useState<SubjectDraft>({ name: '', minutesText: '' });
  const [pickingApp, setPickingApp] = useState(false);
  const [quickAppIndex, setQuickAppIndex] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) {
      if (initialGroup) {
        setName(initialGroup.name);
        setItems(normalizePomodoroSubjects(initialGroup.items));
        setFocus(initialGroup.focus);
        setRest(initialGroup.rest);
        setRepeatMode(initialGroup.repeatMode);
        setCycles(initialGroup.cycles ?? 2);
      } else {
        setName('');
        setItems(initialSubjects ? normalizePomodoroSubjects(initialSubjects) : []);
        setFocus(POMODORO_PATTERNS[0].focus);
        setRest(POMODORO_PATTERNS[0].rest);
        setRepeatMode('loop');
        setCycles(2);
      }
      setSubView({ kind: 'main' });
      setSubjectDraft({ name: '', minutesText: '' });
      setPickingApp(false);
      setQuickAppIndex(null);
      setConfirmDelete(false);
    }
  }

  const addedHabitIds = useMemo(() => {
    const ids = new Set<string>();
    for (const item of items) {
      if (item.habitId) ids.add(item.habitId);
    }
    return ids;
  }, [items]);

  const isCustomPattern = !POMODORO_PATTERNS.some((pattern) => pattern.focus === focus && pattern.rest === rest);
  const autoName = defaultRotationName(items);
  const canRun = items.length >= 2;

  const buildCandidate = (): PomodoroRotationGroup => ({
    id: initialGroup?.id ?? uuid(),
    name: name.trim().slice(0, 60).trim() || autoName,
    items,
    focus,
    rest,
    repeatMode,
    ...(repeatMode === 'cycles' ? { cycles } : {}),
  });

  const handleStart = () => {
    if (!canRun) return;
    const candidate = buildCandidate();
    const resolved = initialGroup
      ? (updateRotationGroup(initialGroup.id, {
        name: candidate.name,
        items: candidate.items,
        focus: candidate.focus,
        rest: candidate.rest,
        repeatMode: candidate.repeatMode,
        cycles: candidate.cycles,
      }) ?? candidate)
      : candidate;
    haptic.success();
    onClose();
    onStart(resolved);
  };

  const handleSave = () => {
    if (!canRun) return;
    const candidate = buildCandidate();
    const saved = initialGroup
      ? (updateRotationGroup(initialGroup.id, {
        name: candidate.name,
        items: candidate.items,
        focus: candidate.focus,
        rest: candidate.rest,
        repeatMode: candidate.repeatMode,
        cycles: candidate.cycles,
      }) ?? addRotationGroup(candidate))
      : addRotationGroup(candidate);
    if (!saved) {
      showToast('그룹을 저장하지 못했어요.', { tone: 'error' });
      return;
    }
    haptic.success();
    showToast(`‘${saved.name}’ 그룹을 저장했어요.`, { why: 'unseen' });
    onClose();
  };

  const handleDelete = () => {
    if (!initialGroup) return;
    haptic.warning();
    removeRotationGroup(initialGroup.id);
    showToast(`‘${initialGroup.name}’ 그룹을 삭제했어요.`, { why: 'unseen' });
    setConfirmDelete(false);
    onClose();
  };

  const addSubject = (subject: PomodoroSubject) => {
    if (items.length >= MAX_POMODORO_SUBJECTS) return;
    setItems((prev) => [...prev, subject]);
  };

  const moveSubject = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return;
    setItems((prev) => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  };

  const removeSubject = (index: number) => {
    setItems((prev) => prev.filter((_, idx) => idx !== index));
  };

  const openAddCustom = () => {
    setSubjectDraft({ name: '', minutesText: '' });
    setSubView({ kind: 'addSubject' });
  };

  const openEditSubject = (index: number) => {
    const target = items[index];
    if (!target) return;
    setSubjectDraft(subjectToDraft(target));
    setSubView({ kind: 'editSubject', index });
  };

  const handleSheetClose = () => {
    if (subView.kind !== 'main') {
      setSubView({ kind: 'main' });
      return;
    }
    onClose();
  };

  const subTitle = subView.kind === 'pickHabit'
    ? '기존 습관 추가'
    : subView.kind === 'addSubject'
      ? '과목 직접 입력'
      : subView.kind === 'editSubject'
        ? '과목 편집'
        : subView.kind === 'timing'
          ? '집중 · 휴식 시간'
          : (initialGroup ? '번갈아 뽀모도로 편집' : '번갈아 뽀모도로');

  return (
    <>
      <Sheet
        visible={visible && !confirmDelete && !pickingApp}
        onClose={handleSheetClose}
        title={subView.kind === 'main' ? subTitle : undefined}>
        {subView.kind !== 'main' ? (
          <View style={styles.subHeader}>
            <IconButton
              name="arrow-left"
              label="뒤로"
              color={colors.textMuted}
              onPress={() => {
                haptic.tap();
                setSubView({ kind: 'main' });
              }}
              style={styles.subBackBtn}
            />
            <Txt variant="heading" numberOfLines={1} style={{ flex: 1 }}>{subTitle}</Txt>
          </View>
        ) : null}

        {subView.kind === 'pickHabit' ? (
          <HabitSubjectPickerBody
            excludeIds={addedHabitIds}
            onPick={(subject) => {
              addSubject(subject);
              setSubView({ kind: 'main' });
            }}
            onCancel={() => setSubView({ kind: 'main' })}
          />
        ) : subView.kind === 'addSubject' ? (
          <SubjectEditorBody
            draft={subjectDraft}
            onChangeDraft={setSubjectDraft}
            defaultFocus={focus}
            submitLabel="추가"
            showAppPicker={Platform.OS === 'android'}
            onOpenAppPicker={() => setPickingApp(true)}
            onCancel={() => setSubView({ kind: 'main' })}
            onSubmit={(subject) => {
              addSubject(subject);
              setSubView({ kind: 'main' });
            }}
          />
        ) : subView.kind === 'editSubject' ? (
          <SubjectEditorBody
            draft={subjectDraft}
            onChangeDraft={setSubjectDraft}
            defaultFocus={focus}
            submitLabel="저장"
            showAppPicker={Platform.OS === 'android'}
            onOpenAppPicker={() => setPickingApp(true)}
            onCancel={() => setSubView({ kind: 'main' })}
            onSubmit={(updated) => {
              const targetIndex = subView.index;
              setItems((prev) => prev.map((item, idx) => (idx === targetIndex ? updated : item)));
              setSubView({ kind: 'main' });
            }}
          />
        ) : subView.kind === 'timing' ? (
          <PomodoroTimingBody
            initialFocus={focus}
            initialRest={rest}
            onCancel={() => setSubView({ kind: 'main' })}
            onApply={(nextFocus, nextRest) => {
              setFocus(nextFocus);
              setRest(nextRest);
              setSubView({ kind: 'main' });
            }}
          />
        ) : (
          <View style={{ gap: space.md }}>
            <ScrollView
              style={styles.mainScroll}
              contentContainerStyle={{ gap: space.md, paddingBottom: space.xs }}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}>
              {/* 순환 미리보기 */}
              {items.length >= 2 ? (
                <RotationFlowStrip
                  subjects={items}
                  focus={focus}
                  rest={rest}
                  rounds={repeatMode === 'cycles' ? cycles : undefined}
                  surface="muted"
                  repeatSuffix={repeatMode === 'loop'}
                />
              ) : (
                <View style={[styles.emptyPreview, { backgroundColor: colors.surfaceMuted, borderColor: colors.border }]}>
                  <Icon name="repeat" size={15} color={colors.textMuted} />
                  <Txt variant="small" tone="muted" style={{ flex: 1 }}>
                    과목이나 습관을 2개 이상 추가하면 순서대로 번갈아 집중해요.
                  </Txt>
                </View>
              )}

              {/* 그룹 이름 (선택) */}
              <View style={{ gap: space.xs }}>
                <Txt variant="metaStrong" tone="muted">그룹 이름 (선택)</Txt>
                <TextInput
                  value={name}
                  onChangeText={setName}
                  placeholder={autoName}
                  placeholderTextColor={colors.textFaint}
                  accessibilityLabel="그룹 이름"
                  maxLength={60}
                  returnKeyType="done"
                  style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text }]}
                />
              </View>

              {/* 과목 순서 */}
              <View style={{ gap: space.sm }}>
                <View style={styles.sectionHead}>
                  <Txt variant="metaStrong" tone="muted">과목 순서</Txt>
                  <Txt variant="meta" tone="faint" tabular>{`${items.length}과목`}</Txt>
                </View>
                {items.length > 0 ? (
                  <RotationSubjectList
                    subjects={items}
                    defaultFocus={focus}
                    onEdit={openEditSubject}
                    onPickApp={Platform.OS === 'android' ? (idx) => {
                      setQuickAppIndex(idx);
                      setPickingApp(true);
                    } : undefined}
                    onClearApp={Platform.OS === 'android' ? (idx) => {
                      setItems((prev) => prev.map((item, i) => (i === idx ? { ...item, app: undefined, appLabel: undefined } : item)));
                    } : undefined}
                    onMove={moveSubject}
                    onRemove={removeSubject}
                  />
                ) : null}
                {items.length < MAX_POMODORO_SUBJECTS ? (
                  <RotationAddActions
                    onAddHabit={() => setSubView({ kind: 'pickHabit' })}
                    onAddCustom={openAddCustom}
                  />
                ) : null}
              </View>

              <Divider />

              {/* 집중 · 휴식 */}
              <View style={{ gap: space.sm }}>
                <View style={styles.sectionHead}>
                  <Txt variant="metaStrong" tone="muted">집중 · 휴식</Txt>
                  <Txt variant="meta" tone="faint" tabular>
                    {`${minutesLabel(focus)} 집중 · ${rest > 0 ? `${minutesLabel(rest)} 휴식` : '휴식 없음'}`}
                  </Txt>
                </View>
                <View style={styles.chipRow}>
                  {POMODORO_PATTERNS.map((pattern) => (
                    <Chip
                      key={`${pattern.focus}-${pattern.rest}`}
                      label={`${minutesLabel(pattern.focus)} · ${minutesLabel(pattern.rest)}`}
                      selected={focus === pattern.focus && rest === pattern.rest}
                      onPress={() => {
                        setFocus(pattern.focus);
                        setRest(pattern.rest);
                      }}
                    />
                  ))}
                  <Chip
                    icon="sliders"
                    label={isCustomPattern
                      ? `${minutesLabel(focus)} · ${rest > 0 ? minutesLabel(rest) : '휴식 없음'}`
                      : '직접 설정'}
                    selected={isCustomPattern}
                    onPress={() => setSubView({ kind: 'timing' })}
                  />
                </View>
              </View>

              <Divider />

              {/* 반복 방식 */}
              <View style={{ gap: space.sm }}>
                <Txt variant="metaStrong" tone="muted">반복 방식</Txt>
                <Segmented
                  value={repeatMode}
                  onChange={setRepeatMode}
                  options={[
                    { value: 'loop', label: '전체 반복', icon: 'repeat' },
                    { value: 'cycles', label: '바퀴 수 지정' },
                  ]}
                />
                {repeatMode === 'cycles' ? (
                  <View style={styles.chipRow}>
                    {CYCLE_CHOICES.map((count) => (
                      <Chip
                        key={count}
                        label={`${count}바퀴`}
                        selected={cycles === count}
                        onPress={() => setCycles(count)}
                      />
                    ))}
                  </View>
                ) : null}
              </View>
            </ScrollView>

            {/* Footer actions: max 1 filled primary button */}
            <View style={[styles.footer, { borderTopColor: colors.border }]}>
              <Button label="바로 시작" icon="play" disabled={!canRun} onPress={handleStart} />
              <View style={styles.secondaryRow}>
                <Button
                  label={initialGroup ? '변경 저장' : '그룹으로 저장'}
                  icon="bookmark"
                  kind="secondary"
                  disabled={!canRun}
                  onPress={handleSave}
                  style={styles.secondaryBtn}
                />
                {initialGroup ? (
                  <Button
                    label="삭제"
                    icon="trash-2"
                    kind="danger"
                    onPress={() => {
                      haptic.tap();
                      setConfirmDelete(true);
                    }}
                    style={styles.deleteBtn}
                  />
                ) : null}
              </View>
            </View>
          </View>
        )}
      </Sheet>

      {Platform.OS === 'android' ? (
        <AppPickerSheet
          visible={pickingApp}
          title={quickAppIndex !== null && items[quickAppIndex] ? `‘${items[quickAppIndex].name}’ 실행할 앱` : '과목에 연결할 앱'}
          selected={quickAppIndex !== null
            ? (items[quickAppIndex]?.app ? [items[quickAppIndex].app!] : [])
            : (subjectDraft.app ? [subjectDraft.app] : [])}
          onPick={(app) => {
            if (quickAppIndex !== null) {
              const targetIdx = quickAppIndex;
              setItems((prev) => prev.map((item, idx) => (idx === targetIdx ? { ...item, app: app.package, appLabel: app.label } : item)));
              setQuickAppIndex(null);
            } else {
              setSubjectDraft((prev) => ({ ...prev, app: app.package, appLabel: app.label }));
            }
            setPickingApp(false);
          }}
          onClose={() => {
            setQuickAppIndex(null);
            setPickingApp(false);
          }}
        />
      ) : null}

      <ConfirmSheet
        visible={confirmDelete}
        title="그룹을 삭제할까요?"
        message={initialGroup ? `‘${initialGroup.name}’ 번갈아 뽀모도로 그룹이 삭제됩니다.` : undefined}
        confirmLabel="삭제"
        confirmKind="danger"
        onConfirm={handleDelete}
        onClose={() => setConfirmDelete(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  subHeader: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginBottom: space.md },
  subBackBtn: { marginLeft: -space.sm },
  mainScroll: { maxHeight: 420 },
  emptyPreview: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm,
    borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, padding: space.md,
  },
  input: { minHeight: 44, borderRadius: radius.md, paddingHorizontal: space.md, fontFamily, fontSize: 16 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.md, gap: space.sm },
  secondaryRow: { flexDirection: 'row', gap: space.sm },
  secondaryBtn: { flex: 1, minHeight: 44 },
  deleteBtn: { minHeight: 44, paddingHorizontal: space.lg },
});
