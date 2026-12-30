import { useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';

import { Button, Chip, Divider, Icon, Row, Segmented, Sheet, Txt } from '@/components/ui';
import { useHabits } from '@/data/habits';
import { habitLook } from '@/features/habits/display';
import { HabitAvatar } from '@/features/habits/HabitAvatar';
import { type HabitMeta, useHabitMetaMap } from '@/features/habits/habitMeta';
import { habitDisplayOrder } from '@/features/habits/layout';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import { fontFamily, radius, space, useTheme } from '@/theme';

import { AppPickerSheet } from './AppPicker';
import {
  addDuration, BUILT_IN_MINUTES, durationChips, MAX_MINUTES, MAX_POMODORO_SUBJECTS, MIN_MINUTES, minutesLabel,
  normalizePomodoro, parseDurationInput, POMODORO_PATTERNS, POMODORO_ROUNDS, pomodoroCycleMinutes, type PomodoroStep,
  type PomodoroSubject, removeDuration,
} from './durations';
import { routineDurations } from './store';

export type RunSetup = Pick<HabitMeta, 'app' | 'appLabel' | 'minutes' | 'pomodoro'>;

export interface RoutineRunSetupProps {
  value: RunSetup;
  onChange: (patch: RunSetup) => void;
  habitName?: string;
  excludeHabitId?: string;
  /** False where the line that opens it already says 루틴 실행. */
  heading?: boolean;
}

type RunMode = 'manual' | 'timer' | 'pomodoro';

export interface SubjectDraft {
  name: string;
  minutesText: string;
  habitId?: string;
  app?: string;
  appLabel?: string;
}

type ActiveSheet =
  | null
  | { kind: 'app' }
  | { kind: 'duration' }
  | { kind: 'timing' }
  | { kind: 'pickHabit' }
  | { kind: 'addSubject'; pickingApp?: boolean }
  | { kind: 'editSubject'; index: number; pickingApp?: boolean }
  | { kind: 'subjectApp'; index: number };

const MAX_REST_MINUTES = 120;
const REMOVE_HIT_SLOP = { top: 8, bottom: 8, left: 0, right: 12 };
const CTRL_HIT_SLOP = { top: 6, bottom: 6, left: 4, right: 4 };

/** Parses rest minutes in `0..120`, accepting `0`, `0분`, or any valid duration string up to 2 hours. */
export function parseRestMinutesInput(text: string): number | null {
  const cleaned = text.trim().toLowerCase().replace(/\s+/g, '');
  if (!cleaned) return null;
  if (cleaned === '0' || cleaned === '0분' || cleaned === '0m' || cleaned === '없음') return 0;
  const parsed = parseDurationInput(cleaned);
  return parsed !== null && parsed <= MAX_REST_MINUTES ? parsed : null;
}

/** Builds a clean single-line/wrapping flow preview such as `일본어 공부 25분 → 휴식 5분 → 독서 25분 → 휴식 5분`. */
export function buildRotationFlowText(
  subjects: readonly PomodoroSubject[],
  focus: number,
  rest: number,
  options: { endless: boolean; repeatSuffix?: boolean },
): string {
  const parts = subjects.map((subject) => `${subject.name} ${minutesLabel(subject.minutes ?? focus)}`);
  const separator = rest > 0 ? ` → 휴식 ${minutesLabel(rest)} → ` : ' → ';
  const base = parts.join(separator);
  if (!options.endless) return base;
  if (options.repeatSuffix) {
    return rest > 0 ? `${base} → 휴식 ${minutesLabel(rest)} → 반복` : `${base} → 반복`;
  }
  return rest > 0 ? `${base} → 휴식 ${minutesLabel(rest)}` : base;
}

/** Converts a subject into an editable draft state. */
export function subjectToDraft(subject: PomodoroSubject | null): SubjectDraft {
  if (!subject) return { name: '', minutesText: '' };
  return {
    name: subject.name,
    minutesText: subject.minutes !== undefined ? String(subject.minutes) : '',
    habitId: subject.habitId,
    app: subject.app,
    appLabel: subject.appLabel,
  };
}

/** Validates a subject draft; returns a clean `PomodoroSubject` or `null` when invalid. */
export function draftToSubject(draft: SubjectDraft): { subject: PomodoroSubject | null; minutesError: string | null } {
  const name = draft.name.trim().slice(0, 60).trim();
  const minText = draft.minutesText.trim();
  let minutes: number | undefined;
  if (minText) {
    const parsed = parseDurationInput(minText);
    if (parsed === null || parsed < MIN_MINUTES || parsed > MAX_MINUTES) {
      return { subject: null, minutesError: '1분부터 8시간까지 넣을 수 있어요.' };
    }
    minutes = parsed;
  }
  if (!name) return { subject: null, minutesError: null };
  return {
    subject: {
      name,
      ...(draft.habitId ? { habitId: draft.habitId } : {}),
      ...(minutes !== undefined ? { minutes } : {}),
      ...(draft.app ? { app: draft.app, ...(draft.appLabel ? { appLabel: draft.appLabel } : {}) } : {}),
    },
    minutesError: null,
  };
}

/**
 * How a habit behaves in a routine run: optional Android launch app, clear 3-way run mode
 * (직접 완료 · 타이머 · 뽀모도로), custom focus/rest durations, and interleaved multi-subject rotation.
 */
export function RoutineRunSetup({ value, onChange, habitName, excludeHabitId, heading = true }: RoutineRunSetupProps) {
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const saved = routineDurations.useValue();
  const [activeSheet, setActiveSheet] = useState<ActiveSheet>(null);
  const [rotationExpanded, setRotationExpanded] = useState(false);
  // Holds a 1-subject draft locally until a second subject is added (normalizePomodoro stores >= 2).
  const [draftSubjects, setDraftSubjects] = useState<PomodoroSubject[] | null>(null);
  const [subjectDraft, setSubjectDraft] = useState<SubjectDraft>({ name: '', minutesText: '' });

  const pomodoro = value.pomodoro ? normalizePomodoro(value.pomodoro) : null;
  const minutes = pomodoro ? undefined : value.minutes;
  const mode: RunMode = pomodoro ? 'pomodoro' : minutes ? 'timer' : 'manual';

  const subjects = useMemo(
    () => (pomodoro?.subjects && pomodoro.subjects.length >= 2 ? pomodoro.subjects : (draftSubjects ?? [])),
    [pomodoro, draftSubjects],
  );
  const isInterleaved = subjects.length >= 2;

  const set = (patch: Partial<RunSetup>) => onChange({ ...value, ...patch });

  const setPomodoro = (next: PomodoroStep) => {
    set({ minutes: undefined, pomodoro: next });
  };

  const updatePomodoroTiming = (focus: number, rest: number) => {
    if (!pomodoro) return;
    setPomodoro({
      focus,
      rest,
      ...(pomodoro.rounds ? { rounds: pomodoro.rounds } : {}),
      ...(pomodoro.subjects && pomodoro.subjects.length >= 2 ? { subjects: pomodoro.subjects } : {}),
    });
  };

  const updatePomodoroRounds = (rounds: number | undefined) => {
    if (!pomodoro) return;
    setPomodoro({
      focus: pomodoro.focus,
      rest: pomodoro.rest,
      ...(rounds ? { rounds } : {}),
      ...(pomodoro.subjects && pomodoro.subjects.length >= 2 ? { subjects: pomodoro.subjects } : {}),
    });
  };

  const commitSubjects = (nextList: PomodoroSubject[], options?: { clearTopApp?: boolean }) => {
    if (!pomodoro) return;
    const capped = nextList.slice(0, MAX_POMODORO_SUBJECTS);
    if (capped.length >= 2) {
      setDraftSubjects(null);
      const clearTopApp = options?.clearTopApp || capped.some((item) => !!item.app);
      set({
        ...(clearTopApp ? { app: undefined, appLabel: undefined } : {}),
        minutes: undefined,
        pomodoro: {
          focus: pomodoro.focus,
          rest: pomodoro.rest,
          ...(pomodoro.rounds ? { rounds: pomodoro.rounds } : {}),
          subjects: capped,
        },
      });
    } else if (capped.length === 1) {
      setDraftSubjects(capped);
      const carried = !value.app && capped[0]?.app
        ? { app: capped[0].app, appLabel: capped[0].appLabel }
        : {};
      set({
        ...carried,
        minutes: undefined,
        pomodoro: {
          focus: pomodoro.focus,
          rest: pomodoro.rest,
          ...(pomodoro.rounds ? { rounds: pomodoro.rounds } : {}),
        },
      });
    } else {
      setDraftSubjects(null);
      setRotationExpanded(false);
      setPomodoro({
        focus: pomodoro.focus,
        rest: pomodoro.rest,
        ...(pomodoro.rounds ? { rounds: pomodoro.rounds } : {}),
      });
    }
  };

  const addSubject = (added: PomodoroSubject) => {
    if (subjects.length >= MAX_POMODORO_SUBJECTS) return;
    if (subjects.length === 0) {
      const trimmedSelf = habitName?.trim();
      if (trimmedSelf && trimmedSelf !== added.name.trim()) {
        const selfSubject: PomodoroSubject = {
          name: trimmedSelf,
          ...(excludeHabitId ? { habitId: excludeHabitId } : {}),
          ...(value.app ? { app: value.app, ...(value.appLabel ? { appLabel: value.appLabel } : {}) } : {}),
        };
        commitSubjects([selfSubject, added], { clearTopApp: !!value.app });
        return;
      }
      commitSubjects([added]);
      return;
    }
    commitSubjects([...subjects, added]);
  };

  const moveSubject = (from: number, to: number) => {
    if (to < 0 || to >= subjects.length || from === to) return;
    const next = [...subjects];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    commitSubjects(next);
  };

  const removeSubject = (index: number) => {
    commitSubjects(subjects.filter((_, idx) => idx !== index));
  };

  const updateSubjectApp = (index: number, app?: string, appLabel?: string) => {
    if (index < 0 || index >= subjects.length) return;
    const next = subjects.map((item, idx) => (idx === index
      ? {
        ...item,
        ...(app ? { app, ...(appLabel ? { appLabel } : {}) } : { app: undefined, appLabel: undefined }),
      }
      : item));
    commitSubjects(next, { clearTopApp: !!app });
  };

  const handleModeChange = (nextMode: RunMode) => {
    if (nextMode === 'manual') {
      setDraftSubjects(null);
      setRotationExpanded(false);
      set({ minutes: undefined, pomodoro: undefined });
      return;
    }
    if (nextMode === 'timer') {
      setDraftSubjects(null);
      setRotationExpanded(false);
      set({ minutes: value.minutes ?? BUILT_IN_MINUTES, pomodoro: undefined });
      return;
    }
    if (!pomodoro) {
      setPomodoro(POMODORO_PATTERNS[0]);
    }
  };

  const isCustomPattern = !!pomodoro && !POMODORO_PATTERNS.some(
    (pattern) => pattern.focus === pomodoro.focus && pattern.rest === pomodoro.rest,
  );

  const addedHabitIds = useMemo(() => {
    const ids = new Set<string>();
    if (excludeHabitId) ids.add(excludeHabitId);
    for (const item of subjects) {
      if (item.habitId) ids.add(item.habitId);
    }
    return ids;
  }, [excludeHabitId, subjects]);

  const openAddSubject = () => {
    setSubjectDraft({ name: '', minutesText: '' });
    setActiveSheet({ kind: 'addSubject' });
  };

  const openEditSubject = (index: number) => {
    const target = subjects[index];
    if (!target) return;
    setSubjectDraft(subjectToDraft(target));
    setActiveSheet({ kind: 'editSubject', index });
  };

  const editingSubjectIndex = activeSheet?.kind === 'editSubject' ? activeSheet.index : -1;
  const quickSubjectAppIndex = activeSheet?.kind === 'subjectApp' ? activeSheet.index : -1;
  const isPickingSubjectApp = (activeSheet?.kind === 'editSubject' && !!activeSheet.pickingApp)
    || (activeSheet?.kind === 'addSubject' && !!activeSheet.pickingApp)
    || activeSheet?.kind === 'subjectApp';
  const hasAnySubjectApp = subjects.some((item) => !!item.app);
  const showTopAppRow = Platform.OS === 'android' && (!isInterleaved || (!!value.app && !hasAnySubjectApp));

  return (
    <View style={{ gap: space.md }}>
      {heading ? <Txt variant="eyebrow" tone="muted" accessibilityRole="header">루틴 실행</Txt> : null}

      {showTopAppRow ? (
        <>
          <View style={styles.appKeyValueWrap}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${isInterleaved ? '공통 실행 앱' : '실행할 앱'}, ${value.app ? (value.appLabel || value.app) : '없음'}`}
              onPress={() => {
                haptic.tap();
                setActiveSheet({ kind: 'app' });
              }}
              style={({ pressed }) => [styles.appRow, pressed && { backgroundColor: colors.surfaceMuted }]}>
              <Icon name="smartphone" size={16} color={value.app ? colors.accentText : colors.textMuted} />
              <Txt variant="body" style={{ flex: 1 }}>{isInterleaved ? '공통 실행 앱' : '실행할 앱'}</Txt>
              <Txt variant="small" tone={value.app ? 'accent' : 'muted'} numberOfLines={1} style={styles.appValue}>
                {value.app ? (value.appLabel || value.app) : '없음'}
              </Txt>
              <Icon name="chevron-right" size={16} color={colors.textFaint} />
            </Pressable>
            {value.app ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="실행할 앱 연결 해제"
                hitSlop={CTRL_HIT_SLOP}
                onPress={() => {
                  haptic.tap();
                  set({ app: undefined, appLabel: undefined });
                }}
                style={({ pressed }) => [
                  styles.unlinkBtn,
                  { backgroundColor: pressed ? colors.surfaceMuted : 'transparent' },
                ]}>
                <Icon name="x" size={15} color={colors.textFaint} />
              </Pressable>
            ) : null}
          </View>
          {isInterleaved ? (
            <Txt variant="caption" tone="muted">아래 각 과목에서 실행할 앱을 따로 지정할 수 있어요.</Txt>
          ) : null}
          <Divider />
        </>
      ) : null}

      <Segmented tall wrap={width / fontScale < 300}
        value={mode}
        onChange={handleModeChange}
        options={[
          { value: 'manual', label: '직접 완료' },
          { value: 'timer', label: '타이머' },
          { value: 'pomodoro', label: '뽀모도로' },
        ]}
      />

      {mode === 'manual' ? (
        <Txt variant="small" tone="muted">완료할 때까지 직접 진행해요.</Txt>
      ) : null}

      {mode === 'timer' ? (
        <View style={{ gap: space.sm }}>
          <View style={styles.chipRow}>
            {durationChips(saved, minutes).map((chip) => (chip.removable ? (
              <RemovableChip
                key={chip.minutes}
                label={minutesLabel(chip.minutes)}
                selected={minutes === chip.minutes}
                onPress={() => set({ minutes: chip.minutes, pomodoro: undefined })}
                // Only the saved list loses it: a habit using it keeps its length until another is picked.
                onRemove={() => routineDurations.set((list) => removeDuration(list, chip.minutes))}
              />
            ) : (
              <Chip
                key={chip.minutes}
                label={minutesLabel(chip.minutes)}
                selected={minutes === chip.minutes}
                onPress={() => set({ minutes: chip.minutes, pomodoro: undefined })}
              />
            )))}
            <Chip icon="plus" label="직접 입력" onPress={() => setActiveSheet({ kind: 'duration' })} />
          </View>
          <Txt variant="small" tone="muted">타이머가 끝나면 자동으로 완료되고 다음 루틴으로 넘어가요.</Txt>
        </View>
      ) : null}

      {mode === 'pomodoro' && pomodoro ? (
        <View style={[styles.pomoPanel, { backgroundColor: colors.surfaceMuted }]}>
          {/* 집중 · 휴식 */}
          <View style={{ gap: space.sm }}>
            <View style={styles.panelHead}>
              <Txt variant="metaStrong" tone="muted">집중 · 휴식</Txt>
              <Txt variant="meta" tone="faint" tabular>
                {`${minutesLabel(pomodoro.focus)} 집중 · ${pomodoro.rest > 0 ? `${minutesLabel(pomodoro.rest)} 휴식` : '휴식 없음'}`}
              </Txt>
            </View>
            <View style={styles.chipRow}>
              {POMODORO_PATTERNS.map((pattern) => (
                <Chip
                  key={`${pattern.focus}-${pattern.rest}`}
                  label={`${minutesLabel(pattern.focus)} · ${minutesLabel(pattern.rest)}`}
                  selected={pomodoro.focus === pattern.focus && pomodoro.rest === pattern.rest}
                  onPress={() => updatePomodoroTiming(pattern.focus, pattern.rest)}
                  style={!isCustomPattern && pomodoro.focus === pattern.focus && pomodoro.rest === pattern.rest
                    ? undefined
                    : { backgroundColor: colors.surface }}
                />
              ))}
              <Chip
                icon="sliders"
                label={isCustomPattern
                  ? `${minutesLabel(pomodoro.focus)} · ${pomodoro.rest > 0 ? minutesLabel(pomodoro.rest) : '휴식 없음'}`
                  : '직접 설정'}
                selected={isCustomPattern}
                onPress={() => setActiveSheet({ kind: 'timing' })}
                style={isCustomPattern ? undefined : { backgroundColor: colors.surface }}
              />
            </View>
          </View>

          <Divider />

          {/* 반복 */}
          <View style={{ gap: space.sm }}>
            <Txt variant="metaStrong" tone="muted">반복</Txt>
            <View style={styles.chipRow}>
              {POMODORO_ROUNDS.map((rounds) => {
                const selected = pomodoro.rounds === rounds;
                const label = isInterleaved
                  ? (rounds ? `${rounds}바퀴` : '계속 반복')
                  : (rounds ? `${rounds}회` : '계속');
                return (
                  <Chip
                    key={rounds ?? 0}
                    icon={isInterleaved && rounds === undefined ? 'repeat' : undefined}
                    label={label}
                    selected={selected}
                    onPress={() => updatePomodoroRounds(rounds)}
                    style={selected ? undefined : { backgroundColor: colors.surface }}
                  />
                );
              })}
            </View>
          </View>

          <Divider />

          {/* 과목 번갈아 하기 (교차 뽀모도로) */}
          {subjects.length === 0 && !rotationExpanded ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="번갈아 집중 추가"
              onPress={() => {
                haptic.tap();
                setRotationExpanded(true);
              }}
              style={({ pressed }) => [
                styles.interleaveToggle,
                pressed && { opacity: 0.72 },
              ]}>
              <Icon name="repeat" size={16} color={colors.textMuted} />
              <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                <Txt variant="smallStrong">번갈아 집중</Txt>
                <Txt variant="meta" tone="muted">여러 과목·습관을 순서대로 돌아가며 집중</Txt>
              </View>
              <Txt variant="smallStrong" tone="accent">+ 추가</Txt>
            </Pressable>
          ) : (
            <View style={{ gap: space.sm }}>
              <View style={styles.panelHead}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Icon name="repeat" size={14} color={isInterleaved ? colors.accentText : colors.textMuted} />
                  <Txt variant="metaStrong" tone={isInterleaved ? 'accent' : 'muted'}>번갈아 집중</Txt>
                </View>
                {subjects.length > 0 ? (
                  <Txt variant="meta" tone="faint" tabular>{`${subjects.length}과목`}</Txt>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="번갈아 집중 닫기"
                    hitSlop={CTRL_HIT_SLOP}
                    onPress={() => {
                      haptic.tap();
                      setRotationExpanded(false);
                    }}>
                    <Txt variant="meta" tone="faint">닫기</Txt>
                  </Pressable>
                )}
              </View>

              {isInterleaved ? (
                <RotationFlowStrip
                  subjects={subjects}
                  focus={pomodoro.focus}
                  rest={pomodoro.rest}
                  rounds={pomodoro.rounds}
                />
              ) : subjects.length === 1 ? (
                <Txt variant="meta" tone="muted">과목을 1개 더 추가하면 번갈아 진행해요.</Txt>
              ) : habitName?.trim() ? (
                <Txt variant="meta" tone="muted">
                  함께할 과목이나 습관을 추가하면 ‘{habitName.trim()}’{josa(habitName.trim(), '와/과')} 순서대로 번갈아 집중해요.
                </Txt>
              ) : (
                <Txt variant="meta" tone="muted">여러 과목이나 습관을 추가해 순서대로 번갈아 집중해요.</Txt>
              )}

              {subjects.length > 0 ? (
                <RotationSubjectList
                  subjects={subjects}
                  defaultFocus={pomodoro.focus}
                  onEdit={openEditSubject}
                  onPickApp={Platform.OS === 'android' ? (idx) => setActiveSheet({ kind: 'subjectApp', index: idx }) : undefined}
                  onClearApp={Platform.OS === 'android' ? (idx) => updateSubjectApp(idx, undefined, undefined) : undefined}
                  onMove={moveSubject}
                  onRemove={removeSubject}
                />
              ) : null}

              {subjects.length < MAX_POMODORO_SUBJECTS ? (
                <RotationAddActions
                  onAddHabit={() => setActiveSheet({ kind: 'pickHabit' })}
                  onAddCustom={openAddSubject}
                />
              ) : null}
            </View>
          )}
        </View>
      ) : null}

      {mode === 'pomodoro' && pomodoro && !isInterleaved ? (
        <Txt variant="small" tone="muted">
          {`${minutesLabel(pomodoro.focus)} 집중, ${pomodoro.rest > 0 ? `${minutesLabel(pomodoro.rest)} 휴식으로` : '휴식 없이'} `
            + (pomodoro.rounds ? `${pomodoro.rounds}회 하면 완료되고 다음 루틴으로 넘어가요.` : '완료할 때까지 이어 가요.')}
        </Txt>
      ) : null}

      {Platform.OS === 'android' ? (
        <AppPickerSheet
          visible={activeSheet?.kind === 'app'}
          title="루틴 시작할 때 실행할 앱"
          selected={value.app ? [value.app] : []}
          onPick={(app) => {
            set({ app: app.package, appLabel: app.label });
            setActiveSheet(null);
          }}
          onClose={() => setActiveSheet(null)}
        />
      ) : null}

      {Platform.OS === 'android' ? (
        <AppPickerSheet
          visible={isPickingSubjectApp}
          title={quickSubjectAppIndex >= 0 && subjects[quickSubjectAppIndex]
            ? `‘${subjects[quickSubjectAppIndex].name}’ 실행할 앱`
            : '과목에 연결할 앱'}
          selected={quickSubjectAppIndex >= 0
            ? (subjects[quickSubjectAppIndex]?.app ? [subjects[quickSubjectAppIndex].app!] : [])
            : (subjectDraft.app ? [subjectDraft.app] : [])}
          onPick={(app) => {
            if (quickSubjectAppIndex >= 0) {
              updateSubjectApp(quickSubjectAppIndex, app.package, app.label);
              setActiveSheet(null);
            } else {
              setSubjectDraft((prev) => ({ ...prev, app: app.package, appLabel: app.label }));
              if (editingSubjectIndex >= 0) setActiveSheet({ kind: 'editSubject', index: editingSubjectIndex });
              else setActiveSheet({ kind: 'addSubject' });
            }
          }}
          onClose={() => {
            if (editingSubjectIndex >= 0) setActiveSheet({ kind: 'editSubject', index: editingSubjectIndex });
            else if (activeSheet?.kind === 'addSubject') setActiveSheet({ kind: 'addSubject' });
            else setActiveSheet(null);
          }}
        />
      ) : null}

      <DurationEntrySheet
        visible={activeSheet?.kind === 'duration'}
        onClose={() => setActiveSheet(null)}
        onAdd={(entered) => {
          routineDurations.set((list) => addDuration(list, entered));
          set({ minutes: entered, pomodoro: undefined });
          setActiveSheet(null);
        }}
      />

      <Sheet
        visible={activeSheet?.kind === 'timing'}
        onClose={() => setActiveSheet(null)}
        title="집중 · 휴식 시간">
        {pomodoro ? (
          <PomodoroTimingBody
            initialFocus={pomodoro.focus}
            initialRest={pomodoro.rest}
            onCancel={() => setActiveSheet(null)}
            onApply={(focus, rest) => {
              updatePomodoroTiming(focus, rest);
              setActiveSheet(null);
            }}
          />
        ) : null}
      </Sheet>

      <Sheet
        visible={activeSheet?.kind === 'pickHabit'}
        onClose={() => setActiveSheet(null)}
        title="기존 습관 추가">
        <HabitSubjectPickerBody
          excludeIds={addedHabitIds}
          onPick={(subject) => {
            addSubject(subject);
            setActiveSheet(null);
          }}
          onCancel={() => setActiveSheet(null)}
        />
      </Sheet>

      <Sheet
        visible={activeSheet?.kind === 'addSubject' && !activeSheet.pickingApp}
        onClose={() => setActiveSheet(null)}
        title="과목 직접 입력">
        <SubjectEditorBody
          draft={subjectDraft}
          onChangeDraft={setSubjectDraft}
          defaultFocus={pomodoro?.focus ?? POMODORO_PATTERNS[0].focus}
          submitLabel="추가"
          showAppPicker={Platform.OS === 'android'}
          onOpenAppPicker={() => setActiveSheet({ kind: 'addSubject', pickingApp: true })}
          onCancel={() => setActiveSheet(null)}
          onSubmit={(subject) => {
            addSubject(subject);
            setActiveSheet(null);
          }}
        />
      </Sheet>

      <Sheet
        visible={activeSheet?.kind === 'editSubject' && !activeSheet.pickingApp}
        onClose={() => setActiveSheet(null)}
        title="과목 수정">
        <SubjectEditorBody
          draft={subjectDraft}
          onChangeDraft={setSubjectDraft}
          defaultFocus={pomodoro?.focus ?? POMODORO_PATTERNS[0].focus}
          submitLabel="저장"
          showAppPicker={Platform.OS === 'android'}
          onOpenAppPicker={() => {
            if (editingSubjectIndex >= 0) {
              setActiveSheet({ kind: 'editSubject', index: editingSubjectIndex, pickingApp: true });
            }
          }}
          onCancel={() => setActiveSheet(null)}
          onSubmit={(updated) => {
            if (editingSubjectIndex >= 0 && editingSubjectIndex < subjects.length) {
              const next = [...subjects];
              next[editingSubjectIndex] = updated;
              commitSubjects(next);
            }
            setActiveSheet(null);
          }}
        />
      </Sheet>
    </View>
  );
}

/** Visual flow preview strip shared by `RoutineRunSetup` and `RotationSheet`. */
export function RotationFlowStrip({
  subjects,
  focus,
  rest,
  rounds,
  surface = 'card',
  repeatSuffix = false,
}: {
  subjects: readonly PomodoroSubject[];
  focus: number;
  rest: number;
  rounds?: number;
  surface?: 'card' | 'muted';
  repeatSuffix?: boolean;
}) {
  const { colors } = useTheme();
  const endless = !rounds;
  const flowText = buildRotationFlowText(subjects, focus, rest, { endless, repeatSuffix });
  const cycleMin = pomodoroCycleMinutes({ focus, rest, subjects: [...subjects] });
  const summaryText = `1바퀴 ${minutesLabel(cycleMin)} · ${rounds ? `${rounds}바퀴 진행` : '완료할 때까지 계속 반복'}`;

  return (
    <View
      style={[
        styles.flowStrip,
        {
          backgroundColor: surface === 'muted' ? colors.surfaceMuted : colors.surface,
          borderColor: colors.border,
        },
      ]}>
      <View style={styles.flowLine}>
        <View style={{ marginTop: 2 }}>
          <Icon name="repeat" size={14} color={colors.accentText} />
        </View>
        <Txt variant="smallStrong" style={styles.flowText}>{flowText}</Txt>
      </View>
      <Txt variant="meta" tone="muted" tabular>{summaryText}</Txt>
    </View>
  );
}

/** Numbered, reorderable subject list shared by `RoutineRunSetup` and `RotationSheet`. */
export function RotationSubjectList({
  subjects,
  defaultFocus,
  onEdit,
  onPickApp,
  onClearApp,
  onMove,
  onRemove,
}: {
  subjects: readonly PomodoroSubject[];
  defaultFocus: number;
  onEdit: (index: number) => void;
  onPickApp?: (index: number) => void;
  onClearApp?: (index: number) => void;
  onMove: (from: number, to: number) => void;
  onRemove: (index: number) => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.subjectList, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      {subjects.map((subject, index) => {
        const appName = subject.app ? (subject.appLabel || subject.app) : '';
        const detail = [
          minutesLabel(subject.minutes ?? defaultFocus),
          !onPickApp ? appName : '',
          subject.habitId ? '연결 습관' : '',
        ].filter(Boolean).join(' · ');
        const isFirst = index === 0;
        const isLast = index === subjects.length - 1;
        return (
          <View key={`${subject.habitId ?? 'sub'}-${index}`}>
            {index > 0 ? <Divider /> : null}
            <View style={styles.subjectRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${index + 1}번 ${subject.name}, ${detail}, 수정`}
                onPress={() => {
                  haptic.tap();
                  onEdit(index);
                }}
                style={({ pressed }) => [
                  styles.subjectMain,
                  pressed && { backgroundColor: colors.surfaceMuted },
                ]}>
                <View style={[styles.indexBadge, { backgroundColor: colors.accentSoft }]}>
                  <Txt variant="metaStrong" tone="accent" tabular>{index + 1}</Txt>
                </View>
                <View style={styles.subjectInfo}>
                  <Txt variant="bodyStrong" numberOfLines={1}>{subject.name}</Txt>
                  <Txt variant="meta" tone="muted" numberOfLines={1} tabular>{detail}</Txt>
                </View>
              </Pressable>
              <View style={styles.subjectControls}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${subject.name} 위로 옮기기`}
                  accessibilityState={{ disabled: isFirst }}
                  disabled={isFirst}
                  hitSlop={CTRL_HIT_SLOP}
                  onPress={() => {
                    haptic.tap();
                    onMove(index, index - 1);
                  }}
                  style={({ pressed }) => [
                    styles.ctrlBtn,
                    { opacity: isFirst ? 0.28 : pressed ? 0.6 : 1 },
                  ]}>
                  <Icon name="chevron-up" size={16} color={colors.textMuted} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${subject.name} 아래로 옮기기`}
                  accessibilityState={{ disabled: isLast }}
                  disabled={isLast}
                  hitSlop={CTRL_HIT_SLOP}
                  onPress={() => {
                    haptic.tap();
                    onMove(index, index + 1);
                  }}
                  style={({ pressed }) => [
                    styles.ctrlBtn,
                    { opacity: isLast ? 0.28 : pressed ? 0.6 : 1 },
                  ]}>
                  <Icon name="chevron-down" size={16} color={colors.textMuted} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${subject.name} 삭제`}
                  hitSlop={CTRL_HIT_SLOP}
                  onPress={() => {
                    haptic.tap();
                    onRemove(index);
                  }}
                  style={({ pressed }) => [
                    styles.ctrlBtn,
                    { opacity: pressed ? 0.55 : 1 },
                  ]}>
                  <Icon name="x" size={15} color={colors.textFaint} />
                </Pressable>
              </View>
            </View>
            {onPickApp ? (
              <View style={styles.subjectAppRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${subject.name} 실행할 앱, ${appName || '선택 안 함'}`}
                  onPress={() => {
                    haptic.tap();
                    onPickApp(index);
                  }}
                  style={({ pressed }) => [
                    styles.subjectAppChip,
                    {
                      backgroundColor: appName ? colors.accentSoft : colors.surfaceMuted,
                      opacity: pressed ? 0.72 : 1,
                    },
                  ]}>
                  <Icon name="smartphone" size={13} color={appName ? colors.accentText : colors.textMuted} />
                  <Txt
                    variant="caption"
                    tone={appName ? 'accent' : 'muted'}
                    numberOfLines={1}
                    style={styles.subjectAppLabel}>
                    {appName || '실행할 앱 선택'}
                  </Txt>
                </Pressable>
                {appName && onClearApp ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${subject.name} 앱 연결 해제`}
                    hitSlop={CTRL_HIT_SLOP}
                    onPress={() => {
                      haptic.tap();
                      onClearApp(index);
                    }}
                    style={({ pressed }) => [
                      styles.subjectAppClear,
                      { opacity: pressed ? 0.55 : 1 },
                    ]}>
                    <Icon name="x" size={13} color={colors.textFaint} />
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

/** Two crisp add buttons (`기존 습관 추가` · `과목 직접 입력`) shared by `RoutineRunSetup` and `RotationSheet`. */
export function RotationAddActions({
  onAddHabit,
  onAddCustom,
}: {
  onAddHabit: () => void;
  onAddCustom: () => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={styles.addRow}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="기존 습관 추가"
        onPress={() => {
          haptic.tap();
          onAddHabit();
        }}
        style={({ pressed }) => [
          styles.addBtn,
          {
            backgroundColor: pressed ? colors.border : colors.surface,
            borderColor: colors.border,
          },
        ]}>
        <Icon name="link" size={14} color={colors.accentText} />
        <Txt variant="smallStrong" numberOfLines={1}>기존 습관 추가</Txt>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="과목 직접 입력"
        onPress={() => {
          haptic.tap();
          onAddCustom();
        }}
        style={({ pressed }) => [
          styles.addBtn,
          {
            backgroundColor: pressed ? colors.border : colors.surface,
            borderColor: colors.border,
          },
        ]}>
        <Icon name="plus" size={14} color={colors.accentText} />
        <Txt variant="smallStrong" numberOfLines={1}>과목 직접 입력</Txt>
      </Pressable>
    </View>
  );
}

/** Active habit picker body for adding a linked habit into a multi-subject Pomodoro rotation. */
export function HabitSubjectPickerBody({
  excludeIds,
  onPick,
  onCancel,
}: {
  excludeIds: ReadonlySet<string>;
  onPick: (subject: PomodoroSubject) => void;
  onCancel: () => void;
}) {
  const { data: habits } = useHabits();
  const habitMeta = useHabitMetaMap();

  const choices = useMemo(() => {
    const all = habits ?? [];
    const known = new Set(all.map((habit) => habit.id));
    const live = all.filter((habit) => !habit.archived_at);
    return habitDisplayOrder(live, (id) => habitMeta[id], known).filter((habit) => !excludeIds.has(habit.id));
  }, [habits, habitMeta, excludeIds]);

  return (
    <View style={{ gap: space.sm }}>
      <ScrollView style={{ maxHeight: 340 }} keyboardShouldPersistTaps="handled">
        {choices.map((habit) => {
          const info = habitMeta[habit.id];
          const habitPomo = info?.pomodoro ? normalizePomodoro(info.pomodoro) : null;
          const carriedMinutes = habitPomo?.focus
            ?? (info?.minutes && info.minutes >= MIN_MINUTES && info.minutes <= MAX_MINUTES ? info.minutes : undefined);
          const detail = [
            carriedMinutes ? minutesLabel(carriedMinutes) : '',
            info?.appLabel ?? '',
          ].filter(Boolean).join(' · ') || undefined;
          const look = habitLook(habit.name, info);
          return (
            <Row
              key={habit.id}
              label={habit.name}
              detail={detail}
              leading={<HabitAvatar name={habit.name} emoji={look.emoji} size={28} />}
              onPress={() => {
                haptic.tap();
                onPick({
                  name: habit.name.trim(),
                  habitId: habit.id,
                  ...(carriedMinutes !== undefined ? { minutes: carriedMinutes } : {}),
                  ...(info?.app ? { app: info.app, ...(info.appLabel ? { appLabel: info.appLabel } : {}) } : {}),
                });
              }}
            />
          );
        })}
        {choices.length === 0 ? (
          <Txt tone="muted" style={{ paddingVertical: space.md }}>추가할 수 있는 다른 습관이 없어요.</Txt>
        ) : null}
      </ScrollView>
      <Button label="닫기" kind="ghost" onPress={onCancel} />
    </View>
  );
}

/** Form body for adding or editing one rotation subject (name, optional focus override, optional Android app). */
export function SubjectEditorBody({
  draft,
  onChangeDraft,
  defaultFocus,
  submitLabel,
  showAppPicker,
  onOpenAppPicker,
  onSubmit,
  onCancel,
}: {
  draft: SubjectDraft;
  onChangeDraft: (next: SubjectDraft) => void;
  defaultFocus: number;
  submitLabel: string;
  showAppPicker: boolean;
  onOpenAppPicker?: () => void;
  onSubmit: (subject: PomodoroSubject) => void;
  onCancel: () => void;
}) {
  const { colors } = useTheme();
  const { subject, minutesError } = draftToSubject(draft);
  const usingDefaultMinutes = !draft.minutesText.trim();

  const submit = () => {
    if (!subject) return;
    haptic.success();
    onSubmit(subject);
  };

  return (
    <View style={{ gap: space.md }}>
      <View style={{ gap: space.xs }}>
        <Txt variant="metaStrong" tone="muted">과목 이름</Txt>
        <TextInput
          value={draft.name}
          onChangeText={(name) => onChangeDraft({ ...draft, name })}
          placeholder="예: 일본어 공부, 독서"
          placeholderTextColor={colors.textFaint}
          accessibilityLabel="과목 이름"
          maxLength={60}
          autoFocus={!draft.name}
          returnKeyType="done"
          onSubmitEditing={submit}
          style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text }]}
        />
      </View>

      <View style={{ gap: space.xs }}>
        <View style={styles.panelHead}>
          <Txt variant="metaStrong" tone="muted">집중 시간 (선택)</Txt>
          {!usingDefaultMinutes ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="기본 집중 시간 사용"
              hitSlop={CTRL_HIT_SLOP}
              onPress={() => {
                haptic.tap();
                onChangeDraft({ ...draft, minutesText: '' });
              }}>
              <Txt variant="metaStrong" tone="accent">기본값 사용</Txt>
            </Pressable>
          ) : (
            <Txt variant="meta" tone="faint" tabular>{`기본 ${minutesLabel(defaultFocus)}`}</Txt>
          )}
        </View>
        <TextInput
          value={draft.minutesText}
          onChangeText={(minutesText) => onChangeDraft({ ...draft, minutesText })}
          placeholder={`비워 두면 기본값 (${minutesLabel(defaultFocus)})`}
          placeholderTextColor={colors.textFaint}
          accessibilityLabel="집중 시간 (분)"
          inputMode="text"
          autoCorrect={false}
          returnKeyType="done"
          onSubmitEditing={submit}
          style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text }]}
        />
        {minutesError ? (
          <Txt variant="small" tone="danger">{minutesError}</Txt>
        ) : subject?.minutes !== undefined ? (
          <Txt variant="small" tone="muted" tabular>{`${minutesLabel(subject.minutes)} 집중`}</Txt>
        ) : null}
      </View>

      {showAppPicker && onOpenAppPicker ? (
        <View style={{ gap: space.xs }}>
          <Txt variant="metaStrong" tone="muted">실행할 앱 (선택)</Txt>
          <View style={styles.appKeyValueWrap}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`과목 실행할 앱, ${draft.app ? (draft.appLabel || draft.app) : '없음'}`}
              onPress={() => {
                haptic.tap();
                onOpenAppPicker();
              }}
              style={({ pressed }) => [
                styles.sheetAppRow,
                { backgroundColor: pressed ? colors.border : colors.surfaceMuted },
              ]}>
              <Icon name="smartphone" size={16} color={draft.app ? colors.accentText : colors.textMuted} />
              <Txt variant="body" tone={draft.app ? 'default' : 'muted'} numberOfLines={1} style={{ flex: 1 }}>
                {draft.app ? (draft.appLabel || draft.app) : '연결된 앱 없음'}
              </Txt>
              <Icon name="chevron-right" size={16} color={colors.textFaint} />
            </Pressable>
            {draft.app ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="과목 앱 연결 해제"
                hitSlop={CTRL_HIT_SLOP}
                onPress={() => {
                  haptic.tap();
                  onChangeDraft({ ...draft, app: undefined, appLabel: undefined });
                }}
                style={({ pressed }) => [
                  styles.unlinkBtn,
                  { backgroundColor: pressed ? colors.surfaceMuted : 'transparent' },
                ]}>
                <Icon name="x" size={15} color={colors.textFaint} />
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      <View style={styles.sheetButtons}>
        <Button label="취소" kind="secondary" onPress={onCancel} style={{ flex: 1 }} />
        <Button label={submitLabel} disabled={!subject} onPress={submit} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

/** Form body for setting custom Pomodoro focus (1..480m) and rest (0..120m) minutes. */
export function PomodoroTimingBody({
  initialFocus,
  initialRest,
  onApply,
  onCancel,
}: {
  initialFocus: number;
  initialRest: number;
  onApply: (focus: number, rest: number) => void;
  onCancel: () => void;
}) {
  const { colors } = useTheme();
  const [focusText, setFocusText] = useState(String(initialFocus));
  const [restText, setRestText] = useState(String(initialRest));

  const parsedFocus = parseDurationInput(focusText);
  const parsedRest = parseRestMinutesInput(restText);
  const valid = parsedFocus !== null && parsedRest !== null;

  const apply = () => {
    if (parsedFocus === null || parsedRest === null) return;
    haptic.success();
    onApply(parsedFocus, parsedRest);
  };

  return (
    <View style={{ gap: space.md }}>
      <View style={styles.timingInputs}>
        <View style={styles.timingCol}>
          <Txt variant="metaStrong" tone="muted">집중 시간 (분)</Txt>
          <TextInput
            value={focusText}
            onChangeText={setFocusText}
            placeholder="25"
            placeholderTextColor={colors.textFaint}
            accessibilityLabel="집중 시간 (분)"
            inputMode="numeric"
            keyboardType="number-pad"
            autoFocus
            returnKeyType="next"
            style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text }]}
          />
          <Txt variant="meta" tone={parsedFocus === null && focusText.trim() ? 'danger' : 'faint'}>
            {parsedFocus !== null ? minutesLabel(parsedFocus) : '1~480분'}
          </Txt>
        </View>
        <View style={styles.timingCol}>
          <Txt variant="metaStrong" tone="muted">휴식 시간 (분)</Txt>
          <TextInput
            value={restText}
            onChangeText={setRestText}
            placeholder="5"
            placeholderTextColor={colors.textFaint}
            accessibilityLabel="휴식 시간 (분)"
            inputMode="numeric"
            keyboardType="number-pad"
            returnKeyType="done"
            onSubmitEditing={apply}
            style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text }]}
          />
          <Txt variant="meta" tone={parsedRest === null && restText.trim() ? 'danger' : 'faint'}>
            {parsedRest === 0 ? '휴식 없음' : parsedRest !== null ? minutesLabel(parsedRest) : '0~120분'}
          </Txt>
        </View>
      </View>

      <View style={styles.sheetButtons}>
        <Button label="취소" kind="secondary" onPress={onCancel} style={{ flex: 1 }} />
        <Button label="적용" disabled={!valid} onPress={apply} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

/** A saved length: the chip picks it, the × beside its label takes it off the saved list. */
function RemovableChip({ label, selected, onPress, onRemove }: {
  label: string; selected: boolean; onPress: () => void; onRemove: () => void;
}) {
  const { colors } = useTheme();
  return (
    <View>
      <Chip label={label} selected={selected} onPress={onPress} style={styles.removableChip} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label} 지우기`}
        hitSlop={REMOVE_HIT_SLOP}
        onPress={() => {
          haptic.tap();
          onRemove();
        }}
        style={({ pressed }) => [styles.remove, { opacity: pressed ? 0.5 : 1 }]}>
        <Icon name="x" size={13} color={selected ? colors.accentText : colors.textFaint} />
      </Pressable>
    </View>
  );
}

/** A length of one's own, typed as minutes ("90") or hours and minutes ("1:30", "1시간 30분"). */
function DurationEntrySheet({ visible, onClose, onAdd }: { visible: boolean; onClose: () => void; onAdd: (minutes: number) => void }) {
  const { colors } = useTheme();
  const [text, setText] = useState('');
  const minutes = parseDurationInput(text);
  const close = () => {
    setText('');
    onClose();
  };
  return (
    <Sheet visible={visible} onClose={close} title="루틴 시간">
      <TextInput
        value={text}
        onChangeText={setText}
        placeholder="예: 45, 1:30"
        placeholderTextColor={colors.textFaint}
        accessibilityLabel="루틴 시간 (분)"
        autoFocus
        inputMode="text"
        autoCorrect={false}
        onSubmitEditing={() => {
          if (minutes !== null) {
            onAdd(minutes);
            setText('');
          }
        }}
        style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text, marginBottom: space.sm }]}
      />
      <Txt variant="small" tone={minutes === null && text.trim() ? 'danger' : 'muted'}>
        {minutes !== null ? minutesLabel(minutes) : text.trim() ? '1분부터 8시간까지 넣을 수 있어요.' : '숫자(분)나 1:30처럼 입력해요.'}
      </Txt>
      <Button
        label="추가"
        kind="secondary"
        disabled={minutes === null}
        style={{ marginTop: space.sm }}
        onPress={() => {
          if (minutes !== null) {
            onAdd(minutes);
            setText('');
          }
        }}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  appKeyValueWrap: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  appRow: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44,
    borderRadius: radius.sm, paddingHorizontal: space.xs, marginHorizontal: -space.xs,
  },
  appValue: { maxWidth: '45%', textAlign: 'right' },
  unlinkBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  removableChip: { paddingRight: 32 },
  remove: { position: 'absolute', right: 0, top: 0, bottom: 0, width: 32, alignItems: 'center', justifyContent: 'center' },
  pomoPanel: { borderRadius: radius.md, padding: space.md, gap: space.md },
  panelHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  interleaveToggle: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44 },
  flowStrip: { borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, padding: space.md, gap: space.xs },
  flowLine: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  flowText: { flex: 1, minWidth: 0 },
  subjectList: { borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  subjectRow: { flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingRight: space.xs },
  subjectMain: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 48, minWidth: 0,
    paddingHorizontal: space.md, paddingVertical: space.xs,
  },
  indexBadge: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  subjectInfo: { flex: 1, minWidth: 0, gap: 1 },
  subjectControls: { flexDirection: 'row', alignItems: 'center', flexShrink: 0 },
  ctrlBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  subjectAppRow: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingLeft: space.md + 24 + space.sm, paddingRight: space.md, paddingBottom: space.sm,
  },
  subjectAppChip: {
    flexDirection: 'row', alignItems: 'center', gap: 5, maxWidth: '88%',
    minHeight: 28, paddingHorizontal: space.sm, paddingVertical: 4, borderRadius: radius.pill,
  },
  subjectAppLabel: { flexShrink: 1 },
  subjectAppClear: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  addRow: { flexDirection: 'row', gap: space.sm },
  addBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    minHeight: 40, paddingHorizontal: space.sm, borderRadius: radius.pill, borderWidth: 1,
  },
  input: { minHeight: 44, borderRadius: radius.md, paddingHorizontal: space.md, fontFamily, fontSize: 16 },
  sheetAppRow: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44,
    borderRadius: radius.md, paddingHorizontal: space.md,
  },
  timingInputs: { flexDirection: 'row', gap: space.md },
  timingCol: { flex: 1, gap: space.xs },
  sheetButtons: { flexDirection: 'row', gap: space.sm, marginTop: space.xs },
});
