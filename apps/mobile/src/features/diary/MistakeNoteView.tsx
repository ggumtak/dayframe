import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { useWritingInput } from './useWritingInput';
import { AiIcon } from '@/components/AiIcon';
import { Checkbox } from '@/components/Checkbox';
import { Button, Chip, Divider, EmptyState, Icon, IconButton, Row, Sheet, Txt } from '@/components/ui';
import { ErrorDetail, UsageLine } from '@/features/ai/components';
import { AI_ERROR_TEXT, type AiErrorKind } from '@/features/ai/errors';
import { useAiKeyStatus } from '@/features/ai/keyStore';
import { AI_ROUTES } from '@/features/ai/routes';
import { Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { fontFamily, radius, space, type, useTheme } from '@/theme';

import {
  appendWrittenPlans,
  diaryWeekday,
  formatReviewWeekRange,
  formatSaturdayTitle,
  isSaturday,
  MAX_COMMITMENT_CHARS,
  MAX_FIX_PLAN_CHARS,
  MAX_MISTAKE_RAW_CHARS,
  type MistakeEntry,
  mistakesForWeek,
  needsSonnetOrganization,
  parsePlainDate,
  shiftReviewWeek,
  weekReviewProgress,
  weekSaturdayFor,
} from './model';
import {
  cancelWeekOrganization,
  clearWeekOrganizerError,
  organizeWeekWithSonnet,
  scheduleWeekOrganization,
  useWeekOrganizerStatus,
} from './sonnetOrganizer';
import {
  createMistake,
  editMistake,
  getMistakeStore,
  mistakeMemo,
  removeMistake,
  saveMistakeFixPlan,
  saveWeeklyCommitment,
  toggleMistakeDone,
  useMistakeStore,
} from './store';

const AUTOSAVE_MS = 300;
const KEY_PROBLEM_KINDS = new Set<AiErrorKind>([
  'no_key', 'bad_key', 'no_credit', 'permission', 'model_unavailable', 'spend_limit',
]);

export interface MistakeNoteViewProps {
  today: Temporal.PlainDate;
  weekSaturdayIso: string;
  onChangeWeekSaturday: (iso: string) => void;
  scrollRef: React.RefObject<ScrollViewInstance | null>;
  flushAllRef: React.RefObject<(() => void) | null>;
}

/** Auto-saving field for Saturday fix plans and weekly Carnegie commitment, registered with a single screen-level flusher. */
function AutoSaveField({
  value,
  placeholder,
  accessibilityLabel,
  maxLength,
  leadingIcon,
  onSave,
  registerFlusher,
  autoFocus,
}: {
  autoFocus?: boolean;
  value: string;
  placeholder: string;
  accessibilityLabel: string;
  maxLength?: number;
  leadingIcon?: 'corner-down-right' | 'compass';
  onSave: (next: string) => void;
  registerFlusher: (fn: () => void) => () => void;
}) {
  const { colors } = useTheme();
  const { inputProps, typedText, replaceText } = useWritingInput(value);
  const draftRef = useRef(value);
  const dirtyRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSaveRef = useRef(onSave);
  useEffect(() => {
    onSaveRef.current = onSave;
  });

  const flush = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    onSaveRef.current(draftRef.current);
  }, []);

  useEffect(() => {
    if (dirtyRef.current) return;
    if (value !== draftRef.current) {
      draftRef.current = value;
      replaceText(value);
    }
  }, [value, replaceText]);

  useEffect(() => {
    const unregister = registerFlusher(flush);
    return () => {
      unregister();
      flush();
    };
  }, [flush, registerFlusher]);

  const handleChange = (text: string) => {
    const bounded = maxLength === undefined ? text : text.slice(0, maxLength);
    draftRef.current = bounded;
    dirtyRef.current = true;
    typedText(bounded);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      dirtyRef.current = false;
      onSaveRef.current(draftRef.current);
    }, AUTOSAVE_MS);
  };

  return (
    <View style={[styles.fixBox, { backgroundColor: colors.surfaceMuted }]}>
      {leadingIcon ? (
        <View style={styles.fixIconWrap}>
          <Icon name={leadingIcon} size={14} color={colors.textFaint} />
        </View>
      ) : null}
      <TextInput
        {...inputProps}
        maxLength={maxLength}
        onChangeText={handleChange}
        onBlur={flush}
        autoFocus={autoFocus}
        multiline
        scrollEnabled={false}
        placeholder={placeholder}
        placeholderTextColor={colors.textFaint}
        accessibilityLabel={accessibilityLabel}
        style={[styles.fixInput, { color: colors.text }]}
      />
    </View>
  );
}

function errorMessageFor(kind: AiErrorKind): string {
  if (kind === 'model_unavailable') {
    return '현재 계정에서 Claude Sonnet 모델을 사용할 수 없습니다.';
  }
  return AI_ERROR_TEXT[kind].message;
}

/**
 * 실수노트 (Dale Carnegie weekly self-audit):
 * Sun–Fri capture raw mistakes → Claude Sonnet automatically organizes & numbers them into Saturday's review →
 * Saturday review reflects on each numbered item, spots repeating patterns, and records concrete improvement actions.
 */
export function MistakeNoteView({
  today,
  weekSaturdayIso,
  onChangeWeekSaturday,
  scrollRef,
  flushAllRef,
}: MistakeNoteViewProps) {
  const { colors } = useTheme();
  const store = useMistakeStore();
  const memo = mistakeMemo.useValue();
  const aiKey = useAiKeyStatus();

  const currentSaturday = useMemo(() => weekSaturdayFor(today), [today]);
  const currentSaturdayIso = currentSaturday.toString();
  const selectedSaturday = useMemo(
    () => parsePlainDate(weekSaturdayIso) ?? currentSaturday,
    [weekSaturdayIso, currentSaturday],
  );
  const selectedSaturdayIso = selectedSaturday.toString();
  const isCurrentWeek = selectedSaturdayIso === currentSaturdayIso;
  const isReviewDay = isSaturday(today) && isCurrentWeek;
  const reviewFocusMode = isReviewDay || !isCurrentWeek;

  const weekEntries = useMemo(
    () => mistakesForWeek(store, selectedSaturdayIso),
    [store, selectedSaturdayIso],
  );
  const reviewMeta = store.reviews[selectedSaturdayIso];
  const progress = useMemo(() => weekReviewProgress(weekEntries), [weekEntries]);
  const repeatedCount = useMemo(() => weekEntries.filter((entry) => entry.aiRepeated).length, [weekEntries]);
  const organizer = useWeekOrganizerStatus(selectedSaturdayIso);
  const needsOrganize = useMemo(() => needsSonnetOrganization(weekEntries), [weekEntries]);

  const newRawText = useRef('');
  const [canAdd, setCanAdd] = useState(false);
  const composer = useWritingInput('');
  const resetComposer = composer.replaceText;
  const [composerOpenOnReview, setComposerOpenOnReview] = useState(false);
  const [expandedRawIds, setExpandedRawIds] = useState<Set<string>>(() => new Set());
  const [openFixIds, setOpenFixIds] = useState<ReadonlySet<string>>(() => new Set());
  const [menuEntry, setMenuEntry] = useState<MistakeEntry | null>(null);
  const [editingEntry, setEditingEntry] = useState<MistakeEntry | null>(null);
  const editDraft = useRef('');
  const [canSaveEdit, setCanSaveEdit] = useState(false);
  const editField = useWritingInput('');
  const [confirmDelete, setConfirmDelete] = useState<MistakeEntry | null>(null);

  // One shared flusher registry for all fix-plan inputs and the weekly commitment field.
  const flushersRef = useRef<Set<() => void>>(new Set());
  const registerFlusher = useCallback((fn: () => void) => {
    flushersRef.current.add(fn);
    return () => {
      flushersRef.current.delete(fn);
    };
  }, []);
  const flushAll = useCallback(() => {
    flushersRef.current.forEach((fn) => fn());
  }, []);

  const copyPlansToMemo = () => {
    flushAll();
    const entries = mistakesForWeek(getMistakeStore(), selectedSaturdayIso);
    const result = appendWrittenPlans(mistakeMemo.get(), entries);
    if (result.added) {
      mistakeMemo.set(result.memo);
      showToast(`개선 방법 ${result.added}개를 메모에 옮겼어요.`);
    } else {
      showToast(result.hasPlans ? '이미 메모에 있는 개선 방법이에요.' : '이 주에 직접 적은 개선 방법이 아직 없어요.');
    }
  };

  useEffect(() => {
    flushAllRef.current = flushAll;
    return () => {
      flushAllRef.current = null;
    };
  }, [flushAll, flushAllRef]);

  useFocusEffect(useCallback(() => () => flushAll(), [flushAll]));

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') flushAll();
    });
    return () => {
      sub.remove();
      flushAll();
    };
  }, [flushAll]);

  // Clear a stale "no API key" error banner as soon as the owner saves a key in AI settings.
  useEffect(() => {
    if (aiKey.ready && aiKey.hasKey && organizer.errorKind === 'no_key') {
      clearWeekOrganizerError(selectedSaturdayIso);
    }
  }, [aiKey.hasKey, aiKey.ready, organizer.errorKind, selectedSaturdayIso]);

  // On Saturday (review day), automatically trigger Claude Sonnet once if any Sun–Fri notes are still pending.
  const autoTriggeredWeekRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isReviewDay || !aiKey.ready || !aiKey.hasKey) return;
    if (!needsOrganize || organizer.running) return;
    if (autoTriggeredWeekRef.current === selectedSaturdayIso) return;
    autoTriggeredWeekRef.current = selectedSaturdayIso;
    scheduleWeekOrganization(selectedSaturdayIso, { silent: true, delayMs: 250 });
  }, [aiKey.hasKey, aiKey.ready, isReviewDay, needsOrganize, organizer.running, selectedSaturdayIso]);

  const handleAddMistake = useCallback(() => {
    const trimmed = newRawText.current.trim();
    if (!trimmed) return;
    haptic.light();
    const recordDate = isCurrentWeek ? today.toString() : selectedSaturdayIso;
    createMistake(recordDate, trimmed);
    newRawText.current = '';
    resetComposer('');
    setCanAdd(false);
    setComposerOpenOnReview(false);
    // Automatically ask Claude Sonnet to organize & number the week's mistakes into Saturday's review.
    scheduleWeekOrganization(selectedSaturdayIso, { silent: true, delayMs: 600 });
  }, [isCurrentWeek, resetComposer, selectedSaturdayIso, today]);

  const handleManualOrganize = useCallback(() => {
    haptic.tap();
    void organizeWeekWithSonnet(selectedSaturdayIso, { silent: false });
  }, [selectedSaturdayIso]);

  const handleSaveEdit = useCallback(() => {
    if (!editingEntry) return;
    const trimmed = editDraft.current.trim();
    if (!trimmed) return;
    haptic.light();
    editMistake(editingEntry.id, trimmed);
    const weekKey = editingEntry.weekSaturday;
    setEditingEntry(null);
    scheduleWeekOrganization(weekKey, { silent: true, delayMs: 500 });
  }, [editingEntry]);

  const handleConfirmDelete = useCallback(() => {
    if (!confirmDelete) return;
    haptic.medium();
    const targetWeek = confirmDelete.weekSaturday;
    removeMistake(confirmDelete.id);
    setConfirmDelete(null);
    showToast('실수 기록을 삭제했습니다.');
    const remaining = mistakesForWeek(getMistakeStore(), targetWeek);
    if (remaining.length === 0) {
      cancelWeekOrganization(targetWeek);
    } else {
      scheduleWeekOrganization(targetWeek, { silent: true, delayMs: 500 });
    }
  }, [confirmDelete]);

  const toggleRawPreview = useCallback((id: string) => {
    haptic.tap();
    setExpandedRawIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const canGoNext = Temporal.PlainDate.compare(selectedSaturday, currentSaturday) < 0;
  const showComposer = !reviewFocusMode || composerOpenOnReview;
  const progressRatio = progress.total > 0 ? progress.reviewed / progress.total : 0;

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <ScrollView
        ref={scrollRef}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.scrollContent}>
        {/* Week Navigator: Dale Carnegie Sun–Fri → Saturday Review Cycle */}
        <View style={styles.weekNav}>
          <IconButton
            name="chevron-left"
            label="이전 주 복습"
            size={20}
            color={colors.textMuted}
            onPress={() => {
              flushAll();
              haptic.tap();
              onChangeWeekSaturday(shiftReviewWeek(selectedSaturday, -1).toString());
            }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={isCurrentWeek ? `${formatSaturdayTitle(selectedSaturday, today)} 복습` : '이번 주로 돌아가기'}
            disabled={isCurrentWeek}
            onPress={() => {
              flushAll();
              haptic.tap();
              onChangeWeekSaturday(currentSaturdayIso);
            }}
            style={styles.weekCenter}>
            <Txt variant="eyebrow" tone={isReviewDay ? 'accent' : 'muted'}>
              {isReviewDay ? '오늘 실수 복습' : isCurrentWeek ? '이번 주 토요일 복습' : '지난 복습'}
            </Txt>
            <Txt variant="bodyStrong" tabular>{formatSaturdayTitle(selectedSaturday, today)}</Txt>
            <Txt variant="caption" tone="faint" tabular>{formatReviewWeekRange(selectedSaturday)}</Txt>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="다음 주 복습"
            accessibilityState={{ disabled: !canGoNext }}
            disabled={!canGoNext}
            hitSlop={8}
            onPress={() => {
              flushAll();
              haptic.tap();
              onChangeWeekSaturday(shiftReviewWeek(selectedSaturday, 1).toString());
            }}
            style={({ pressed }) => [
              styles.navButton,
              canGoNext && pressed && { backgroundColor: colors.surfaceMuted },
            ]}>
            <Icon name="chevron-right" size={20} color={canGoNext ? colors.textMuted : colors.border} />
          </Pressable>
        </View>

        {/* Saturday Review Progress Hairline (DESIGN.md rule 17: progress line alone, matching TodayHeader) */}
        {reviewFocusMode && progress.total > 0 ? (
          <View
            accessibilityRole="progressbar"
            accessibilityLabel="토요일 실수 복습 진행"
            accessibilityValue={{ min: 0, max: 100, now: Math.round(progressRatio * 100) }}
            style={[styles.progressTrack, { backgroundColor: colors.border }]}>
            <View style={[styles.progressFill, { width: `${progressRatio * 100}%`, backgroundColor: colors.accent }]} />
          </View>
        ) : null}

        {/* Mistake Capture Composer (always open Sun–Fri; expandable on Saturday / past weeks) */}
        <View style={[styles.composerBlock, !showComposer && { display: 'none' }]}>
            <TextInput
              {...composer.inputProps}
              maxLength={MAX_MISTAKE_RAW_CHARS}
              onChangeText={(text) => {
                newRawText.current = text;
                composer.typedText(text);
                setCanAdd(Boolean(text.trim()));
              }}
              multiline
              scrollEnabled={false}
              textAlignVertical="top"
              placeholder="오늘 있었던 실수를 편하게 적어두세요"
              placeholderTextColor={colors.textFaint}
              accessibilityLabel="실수 입력"
              style={[
                styles.composerInput,
                { backgroundColor: colors.surfaceMuted, color: colors.text },
              ]}
            />
            <View style={styles.composerActions}>
              {reviewFocusMode ? (
                <Button
                  label="닫기"
                  kind="ghost"
                  onPress={() => setComposerOpenOnReview(false)}
                  style={styles.compactBtn}
                />
              ) : null}
              <Button
                label="기록하기"
                kind="primary"
                icon="plus"
                disabled={!canAdd}
                onPress={handleAddMistake}
                style={styles.compactBtn}
              />
            </View>
          </View>
        {!showComposer && (
          <View style={styles.reviewAddRow}>
            <Chip
              label="실수 추가"
              icon="plus"
              onPress={() => setComposerOpenOnReview(true)}
            />
          </View>
        )}

        <Divider style={{ marginTop: space.md }} />

        {/* Numbered Saturday Review Bucket Header */}
        <View style={styles.bucketHeader}>
          <Txt variant="eyebrow" tone="muted" accessibilityRole="header">
            {reviewFocusMode ? '복습 목록' : '토요일 복습함'}
          </Txt>
          {weekEntries.length > 0 ? (
            <Txt variant="meta" tone="faint" tabular>{weekEntries.length}</Txt>
          ) : null}
          {repeatedCount > 0 ? (
            <View style={[styles.headerRepeatPill, { backgroundColor: colors.hpSoft }]}>
              <Icon name="repeat" size={11} color={colors.danger} />
              <Txt variant="caption" tone="danger" tabular style={{ fontWeight: '700' }}>반복 {repeatedCount}</Txt>
            </View>
          ) : null}
          <View style={{ flex: 1 }} />
          {organizer.running ? (
            <View style={styles.sonnetStatus}>
              <ActivityIndicator size="small" color={colors.accent} />
              <Txt variant="caption" tone="accent">Sonnet 정리 중</Txt>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Sonnet 정리 취소"
                hitSlop={6}
                onPress={() => cancelWeekOrganization(selectedSaturdayIso)}>
                <Icon name="x" size={13} color={colors.textFaint} />
              </Pressable>
            </View>
          ) : weekEntries.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Claude Sonnet으로 정리"
              hitSlop={8}
              onPress={handleManualOrganize}
              style={({ pressed }) => [styles.sonnetBtn, pressed && { opacity: 0.65 }]}>
              <AiIcon size={13} color={needsOrganize ? colors.accentText : colors.textFaint} />
              <Txt variant="caption" tone={needsOrganize ? 'accent' : 'faint'}>
                {needsOrganize ? 'Sonnet 정리' : '다시 정리'}
              </Txt>
            </Pressable>
          ) : null}
        </View>

        {/* Box-less Claude Sonnet Weekly Pattern Insight inside the review bucket */}
        {reviewMeta?.weeklyInsight && weekEntries.length > 0 ? (
          <View style={[styles.insightQuote, { borderLeftColor: colors.accent }]}>
            <Txt variant="small" tone="muted" style={styles.insightText}>{reviewMeta.weeklyInsight}</Txt>
          </View>
        ) : null}

        {/* Inline Sonnet Error Banner (gated on non-empty week) */}
        {weekEntries.length > 0 && organizer.errorKind && !organizer.running ? (
          <View style={[styles.errorStrip, { backgroundColor: colors.surfaceMuted }]}>
            <Txt variant="smallStrong">{AI_ERROR_TEXT[organizer.errorKind].title}</Txt>
            <Txt variant="small" tone="muted">{errorMessageFor(organizer.errorKind)}</Txt>
            <View style={styles.errorActions}>
              {KEY_PROBLEM_KINDS.has(organizer.errorKind) && organizer.errorKind !== 'model_unavailable' ? (
                <Chip label="AI 키 설정" icon="key" onPress={() => router.push(AI_ROUTES.key)} />
              ) : null}
              <Chip label="다시 시도" icon="refresh-cw" onPress={handleManualOrganize} />
            </View>
            <ErrorDetail detail={organizer.errorDetail} align="left" />
          </View>
        ) : null}

        {/* Numbered Mistake Review List (1. ~~~~~, 2. ~~~~~, 3. ~~~~~) */}
        {weekEntries.length === 0 ? (
          <EmptyState
            icon="check-circle"
            title={isCurrentWeek ? '이번 주에 기록한 실수가 없습니다' : '이 주에 기록된 실수가 없습니다'}
          />
        ) : (
          <View style={{ gap: 2 }}>
            {weekEntries.map((entry, idx) => {
              const num = idx + 1;
              const dayObj = parsePlainDate(entry.date);
              const dayMeta = dayObj ? `${dayObj.month}.${dayObj.day} ${diaryWeekday(dayObj)}` : entry.date;
              const displaySummary = entry.aiSummary ?? entry.rawText;
              const hasDifferentRaw = !!entry.aiSummary && entry.aiSummary.trim() !== entry.rawText.trim();
              const rawExpanded = expandedRawIds.has(entry.id);
              const metaParts = [dayMeta, entry.aiCategory].filter(Boolean).join(' · ');
              const showDivider = idx > 0;
              const hasDetails = hasDifferentRaw || (entry.aiRepeated && !!entry.aiRepeatNote);
              // An empty plan stays a small link until asked for, so a week's mistakes fit on one screen.
              const showFix = !!entry.fixPlan.trim() || openFixIds.has(entry.id);

              return (
                <View key={entry.id}>
                  {showDivider ? <Divider /> : null}
                  <View
                    style={[
                      styles.entryRow,
                      entry.aiRepeated && [styles.repeatedEntry, { borderLeftColor: colors.danger }],
                    ]}>
                    <View style={styles.entryHeaderRow}>
                      <View style={styles.checkboxWrap}>
                        <Checkbox
                          checked={entry.reviewed}
                          done={entry.reviewed}
                          onPress={() => toggleMistakeDone(entry.id)}
                          label={`${num}번 실수 복습 완료`}
                        />
                      </View>
                      <Txt
                        variant="body"
                        tone={entry.reviewed ? 'muted' : 'default'}
                        style={[styles.entrySummary, { flex: 1 }, entry.reviewed && styles.reviewedText]}>
                        <Text
                          style={[
                            styles.orderPrefix,
                            {
                              color: entry.reviewed
                                ? colors.textFaint
                                : entry.aiRepeated
                                  ? colors.danger
                                  : colors.accentText,
                            },
                          ]}>
                          {`${num}. `}
                        </Text>
                        {displaySummary}
                      </Txt>
                      <IconButton
                        name="more-horizontal"
                        label={`${num}번 실수 더 보기`}
                        size={18}
                        color={colors.textFaint}
                        onPress={() => setMenuEntry(entry)}
                        style={styles.entryMoreBtn}
                      />
                    </View>

                    <View style={styles.entryBody}>
                      <View style={styles.entryMetaLine}>
                        {entry.aiRepeated ? (
                          <View style={styles.repeatMark} accessible accessibilityLabel="반복 실수">
                            <Icon name="repeat" size={11} color={colors.danger} />
                            <Txt variant="caption" tone="danger" style={styles.repeatMarkText}>반복</Txt>
                          </View>
                        ) : null}
                        <Txt variant="meta" tone="faint" tabular numberOfLines={1} style={{ flexShrink: 1 }}>
                          {metaParts}
                          {entry.aiStatus === 'pending' && !entry.aiSummary ? ' · 정리 대기' : ''}
                        </Txt>
                        {hasDetails ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={rawExpanded ? '자세히 접기' : '자세히 보기'}
                            accessibilityState={{ expanded: rawExpanded }}
                            hitSlop={6}
                            onPress={() => toggleRawPreview(entry.id)}
                            style={styles.rawToggle}>
                            <Txt variant="caption" tone="faint">자세히</Txt>
                            <Icon name={rawExpanded ? 'chevron-up' : 'chevron-down'} size={12} color={colors.textFaint} />
                          </Pressable>
                        ) : null}
                        {!showFix ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`${num}번 실수 개선 방법 적기`}
                            hitSlop={6}
                            onPress={() => setOpenFixIds((open) => new Set(open).add(entry.id))}
                            style={styles.rawToggle}>
                            <Icon name="corner-down-right" size={12} color={colors.accentText} />
                            <Txt variant="caption" tone="accent">개선 방법</Txt>
                          </Pressable>
                        ) : null}
                      </View>

                      {rawExpanded && entry.aiRepeated && entry.aiRepeatNote ? (
                        <View style={styles.repeatNoteRow}>
                          <Icon name="alert-circle" size={13} color={colors.danger} />
                          <Txt variant="small" tone="danger" style={{ flex: 1, fontWeight: '500' }}>
                            {entry.aiRepeatNote}
                          </Txt>
                        </View>
                      ) : null}

                      {hasDifferentRaw && rawExpanded ? (
                        <Txt variant="small" tone="faint" style={styles.rawText}>{entry.rawText}</Txt>
                      ) : null}

                      {showFix ? <AutoSaveField
                        key={`fix-${entry.id}`}
                        autoFocus={!entry.fixPlan.trim()}
                        value={entry.fixPlan}
                        placeholder="다음엔 어떻게 고쳐나갈까요?"
                        accessibilityLabel={`${num}번 실수 개선 방법`}
                        maxLength={MAX_FIX_PLAN_CHARS}
                        leadingIcon="corner-down-right"
                        onSave={(next) => saveMistakeFixPlan(entry.id, next)}
                        registerFlusher={registerFlusher}
                      /> : null}
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        )}

        <View style={styles.commitmentSection}>
          <Divider />
          <Txt variant="eyebrow" tone="muted" accessibilityRole="header" style={styles.commitmentHeader}>
            자유 메모
          </Txt>
          <Button
            kind="ghost"
            leading={<AiIcon size={14} color={colors.accentText} />}
            label="내가 쓴 개선 방법 옮기기"
            onPress={copyPlansToMemo}
          />
          <AutoSaveField
            value={memo}
            placeholder="반복되는 실수나 기억해 둘 점을 자유롭게 적어 보세요."
            accessibilityLabel="실수노트 자유 메모"
            onSave={mistakeMemo.set}
            registerFlusher={registerFlusher}
          />
        </View>

        {/* Weekly Carnegie Commitment */}
        {weekEntries.length > 0 || (reviewMeta?.weeklyCommitment.trim().length ?? 0) > 0 ? (
          <View style={styles.commitmentSection}>
            <Divider />
            <Txt variant="eyebrow" tone="muted" accessibilityRole="header" style={styles.commitmentHeader}>
              다음 주 한 가지 다짐
            </Txt>
            <AutoSaveField
              key={`commit-${selectedSaturdayIso}`}
              value={reviewMeta?.weeklyCommitment ?? ''}
              placeholder="이번 주 실수를 돌아보며 다음 주에 지킬 한 가지 원칙"
              accessibilityLabel="다음 주 한 가지 다짐"
              maxLength={MAX_COMMITMENT_CHARS}
              leadingIcon="compass"
              onSave={(next) => saveWeeklyCommitment(selectedSaturdayIso, next)}
              registerFlusher={registerFlusher}
            />
          </View>
        ) : null}

        {organizer.lastResult && weekEntries.length > 0 ? <UsageLine result={organizer.lastResult} /> : null}
      </ScrollView>

      {/* Item Action Sheet */}
      <Sheet visible={!!menuEntry} onClose={() => setMenuEntry(null)} title="실수 기록">
        {menuEntry ? (
          <>
            <Row
              icon="edit-2"
              label="내용 수정"
              onPress={() => {
                const target = menuEntry;
                setMenuEntry(null);
                editDraft.current = target.rawText;
                editField.replaceText(target.rawText);
                setCanSaveEdit(Boolean(target.rawText.trim()));
                setEditingEntry(target);
              }}
            />
            <Row
              icon={menuEntry.reviewed ? 'circle' : 'check-circle'}
              label={menuEntry.reviewed ? '복습 완료 해제' : '복습 완료'}
              onPress={() => {
                toggleMistakeDone(menuEntry.id);
                setMenuEntry(null);
              }}
            />
            <Divider />
            <Row
              icon="trash-2"
              label="삭제"
              tone="danger"
              onPress={() => {
                const target = menuEntry;
                setMenuEntry(null);
                setConfirmDelete(target);
              }}
            />
          </>
        ) : null}
      </Sheet>

      {/* Edit Mistake Sheet — mounted only while open so autoFocus works reliably */}
      <Sheet visible={!!editingEntry} onClose={() => setEditingEntry(null)} title="실수 내용 수정">
        {editingEntry ? (
          <>
            <TextInput
              {...editField.inputProps}
              maxLength={MAX_MISTAKE_RAW_CHARS}
              onChangeText={(text) => {
                editDraft.current = text;
                editField.typedText(text);
                setCanSaveEdit(Boolean(text.trim()));
              }}
              multiline
              textAlignVertical="top"
              placeholder="실수 내용을 입력하세요"
              placeholderTextColor={colors.textFaint}
              accessibilityLabel="실수 내용 수정 입력"
              autoFocus
              style={[
                styles.editInput,
                { backgroundColor: colors.surfaceMuted, color: colors.text },
              ]}
            />
            <View style={{ gap: space.sm, marginTop: space.md }}>
              <Button label="저장" kind="primary" disabled={!canSaveEdit} onPress={handleSaveEdit} />
              <Button label="취소" kind="ghost" onPress={() => setEditingEntry(null)} />
            </View>
          </>
        ) : null}
      </Sheet>

      {/* Confirm Delete Sheet */}
      <Sheet visible={!!confirmDelete} onClose={() => setConfirmDelete(null)} title="기록을 삭제할까요?">
        <Txt tone="muted" style={{ marginBottom: space.lg }}>
          삭제한 실수 기록은 되돌릴 수 없습니다.
        </Txt>
        <View style={{ gap: space.sm }}>
          <Button label="삭제" kind="danger" onPress={handleConfirmDelete} />
          <Button label="취소" kind="secondary" onPress={() => setConfirmDelete(null)} />
        </View>
      </Sheet>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.xxl * 2,
  },
  weekNav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: space.xs,
  },
  navButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weekCenter: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
    paddingVertical: space.xs,
  },
  progressTrack: {
    height: 1.5,
    borderRadius: 1,
    overflow: 'hidden',
    marginTop: space.xs,
    marginBottom: space.xs,
  },
  progressFill: {
    height: 1.5,
    borderRadius: 1,
  },
  insightQuote: {
    borderLeftWidth: 2,
    paddingLeft: space.md,
    paddingVertical: 2,
    marginBottom: space.md,
  },
  insightText: {
    lineHeight: 20,
  },
  composerBlock: {
    gap: space.sm,
    marginTop: space.sm,
  },
  composerInput: {
    ...(type.body as object),
    fontFamily,
    fontSize: 15,
    lineHeight: 22,
    // One line while empty; it grows with what is written (scrollEnabled is off).
    minHeight: 48,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm + 2,
  },
  composerActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: space.sm,
  },
  compactBtn: {
    minHeight: 40,
    paddingHorizontal: space.lg,
  },
  reviewAddRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: space.sm,
  },
  bucketHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingTop: space.lg,
    paddingBottom: space.sm,
  },
  headerRepeatPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  sonnetStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sonnetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 4,
    paddingHorizontal: 4,
  },
  errorStrip: {
    borderRadius: radius.md,
    padding: space.md,
    gap: space.sm,
    marginBottom: space.md,
  },
  errorActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  entryRow: {
    paddingVertical: space.sm,
    gap: 2,
  },
  repeatedEntry: {
    borderLeftWidth: 2,
    paddingLeft: space.sm,
  },
  entryHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
  },
  checkboxWrap: {
    marginTop: 1,
  },
  orderPrefix: {
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  entryMoreBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    marginTop: -4,
  },
  entryMetaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  repeatMark: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  repeatMarkText: {
    fontWeight: '700',
  },
  entryBody: {
    paddingLeft: 32,
    gap: space.xs,
  },
  entrySummary: {
    lineHeight: 23,
  },
  reviewedText: {
    textDecorationLine: 'line-through',
  },
  repeatNoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rawToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingVertical: 1,
  },
  rawText: {
    lineHeight: 19,
  },
  fixBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: 6,
  },
  fixIconWrap: {
    marginTop: 3,
  },
  fixInput: {
    flex: 1,
    fontFamily,
    fontSize: 14,
    lineHeight: 20,
    paddingVertical: 0,
    minHeight: 22,
  },
  commitmentSection: {
    marginTop: space.lg,
    gap: space.sm,
  },
  commitmentHeader: {
    paddingTop: space.lg,
  },
  editInput: {
    ...(type.body as object),
    fontFamily,
    fontSize: 15,
    lineHeight: 22,
    minHeight: 120,
    borderRadius: radius.md,
    padding: space.md,
  },
});
