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
  TextInput,
  type TextInputInstance,
  View,
} from 'react-native';

import { AiIcon } from '@/components/AiIcon';
import { MonthCalendar } from '@/components/MonthCalendar';
import { Button, Chip, Divider, EmptyState, Icon, IconButton, Sheet, Txt } from '@/components/ui';
import { runAi } from '@/features/ai/client';
import { ErrorDetail } from '@/features/ai/components';
import { AI_ERROR_TEXT, type AiErrorKind } from '@/features/ai/errors';
import { useAiKeyStatus } from '@/features/ai/keyStore';
import { DIARY_PROMPT_SYSTEM, diaryPromptUser } from '@/features/ai/prompts';
import { AI_ROUTES } from '@/features/ai/routes';
import { type DiaryPromptsReply, diaryPromptSchema } from '@/features/ai/schemas';
import { nowContext } from '@/features/ai/time';
import { useAiRequest } from '@/features/ai/useAiRequest';
import { Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { fontFamily, radius, space, type, useTheme } from '@/theme';

import {
  diaryDatesSet,
  formatDiaryDateStamp,
  formatDiaryStreamDate,
  insertPromptIntoContent,
  MAX_DIARY_CHARS,
  parsePlainDate,
  pickFallbackPrompts,
  recentDiaryThemes,
  searchDiaryEntries,
  sortedDiaryEntries,
} from './model';
import { saveDiaryContent, useDiaryMap } from './store';

const AUTOSAVE_DELAY_MS = 300;
const KEY_PROBLEM_KINDS = new Set<AiErrorKind>([
  'no_key', 'bad_key', 'no_credit', 'permission', 'model_unavailable', 'spend_limit',
]);

export interface ThoughtDiaryActions {
  flush: () => void;
  discard: () => void;
}

export interface ThoughtDiaryViewProps {
  today: Temporal.PlainDate;
  timeZone: string;
  activeDateIso: string;
  isViewingToday: boolean;
  onSelectDate: (iso: string) => void;
  onReturnToday: () => void;
  calendarOpen: boolean;
  onCalendarOpenChange: (open: boolean) => void;
  searchOpen: boolean;
  onSearchOpenChange: (open: boolean) => void;
  scrollRef: React.RefObject<ScrollViewInstance | null>;
  actionsRef: React.RefObject<ThoughtDiaryActions | null>;
}

/**
 * 생각일기: Samsung Notes–style distraction-free writing canvas with continuous autosave,
 * a quiet auto-updating top-right date stamp, AI topic prompts, calendar jump, and a continuous
 * stream of past entries below.
 */
export function ThoughtDiaryView({
  today,
  timeZone,
  activeDateIso,
  isViewingToday,
  onSelectDate,
  onReturnToday,
  calendarOpen,
  onCalendarOpenChange,
  searchOpen,
  onSearchOpenChange,
  scrollRef,
  actionsRef,
}: ThoughtDiaryViewProps) {
  const { colors } = useTheme();
  const diaryMap = useDiaryMap();
  const aiKey = useAiKeyStatus();
  const {
    state: promptState,
    run: runPromptAi,
    cancel: cancelPromptAi,
    reset: resetPromptAi,
  } = useAiRequest<DiaryPromptsReply>();

  const activeDate = useMemo(() => parsePlainDate(activeDateIso) ?? today, [activeDateIso, today]);
  const storedEntry = diaryMap[activeDateIso];
  const storedContent = storedEntry?.content ?? '';

  const [draft, setDraft] = useState(storedContent);
  const [savePhase, setSavePhase] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [searchQuery, setSearchQuery] = useState('');

  // AI writing prompt state
  const [promptVisible, setPromptVisible] = useState(false);
  const [promptBatch, setPromptBatch] = useState<string[]>([]);
  const [promptIndex, setPromptIndex] = useState(0);
  const [promptSource, setPromptSource] = useState<'ai' | 'fallback' | null>(null);
  const [seenPrompts, setSeenPrompts] = useState<string[]>([]);
  const [fallbackCycle, setFallbackCycle] = useState(0);

  const editorRef = useRef<TextInputInstance>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftRef = useRef(draft);
  const activeDateRef = useRef(activeDateIso);
  const dirtyRef = useRef(false);
  const pendingPromptRef = useRef<string | null | undefined>(undefined);

  const flushDraft = useCallback((targetDate?: string) => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!dirtyRef.current) return;
    const dateToSave = targetDate ?? activeDateRef.current;
    const contentToSave = draftRef.current;
    const promptUsed = pendingPromptRef.current;
    dirtyRef.current = false;
    pendingPromptRef.current = undefined;
    saveDiaryContent(dateToSave, contentToSave, promptUsed);
    setSavePhase(contentToSave.trim() ? 'saved' : 'idle');
  }, []);

  /** Discards pending unsaved edits (called before deleting the active day so the timer never resurrects it). */
  const discardDraft = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    dirtyRef.current = false;
    pendingPromptRef.current = undefined;
    draftRef.current = '';
    setDraft('');
    setSavePhase('idle');
  }, []);

  useEffect(() => {
    actionsRef.current = { flush: () => flushDraft(), discard: discardDraft };
    return () => {
      actionsRef.current = null;
    };
  }, [actionsRef, discardDraft, flushDraft]);

  // Switch active date safely: flush edits to the previous date, cancel any in-flight prompt for it, and load the new day.
  useEffect(() => {
    if (activeDateRef.current !== activeDateIso) {
      flushDraft(activeDateRef.current);
      activeDateRef.current = activeDateIso;
      const nextStored = diaryMap[activeDateIso]?.content ?? '';
      draftRef.current = nextStored;
      setDraft(nextStored);
      setSavePhase('idle');
      cancelPromptAi();
      setPromptVisible(false);
      setPromptBatch([]);
      setPromptIndex(0);
      setPromptSource(null);
    }
  }, [activeDateIso, cancelPromptAi, diaryMap, flushDraft]);

  // Keep draft synchronized with store hydration or external changes (e.g., backup restore or delete) when not editing.
  useEffect(() => {
    if (dirtyRef.current) return;
    if (storedContent !== draftRef.current) {
      draftRef.current = storedContent;
      setDraft(storedContent);
      setSavePhase('idle');
    }
  }, [storedContent]);

  // Flush when leaving the tab, backgrounding the app, or unmounting so nothing is ever lost.
  useFocusEffect(useCallback(() => () => flushDraft(), [flushDraft]));

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') flushDraft();
    });
    return () => {
      sub.remove();
      flushDraft();
    };
  }, [flushDraft]);

  const handleChangeText = useCallback((text: string) => {
    const bounded = text.slice(0, MAX_DIARY_CHARS);
    draftRef.current = bounded;
    dirtyRef.current = true;
    setDraft(bounded);
    setSavePhase('saving');
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      const dateToSave = activeDateRef.current;
      const contentToSave = draftRef.current;
      const promptUsed = pendingPromptRef.current;
      dirtyRef.current = false;
      pendingPromptRef.current = undefined;
      saveDiaryContent(dateToSave, contentToSave, promptUsed);
      setSavePhase(contentToSave.trim() ? 'saved' : 'idle');
    }, AUTOSAVE_DELAY_MS);
  }, []);

  const diaryDates = useMemo(() => diaryDatesSet(diaryMap), [diaryMap]);
  const pastEntries = useMemo(
    () => sortedDiaryEntries(diaryMap).filter((entry) => entry.date !== activeDateIso),
    [diaryMap, activeDateIso],
  );
  const searchResults = useMemo(
    () => (searchOpen ? searchDiaryEntries(diaryMap, searchQuery) : []),
    [diaryMap, searchOpen, searchQuery],
  );

  const showFallbackPrompts = useCallback(() => {
    const nextCycle = fallbackCycle + 1;
    const next = pickFallbackPrompts(`${activeDateIso}-${nextCycle}`, seenPrompts, 3);
    setFallbackCycle(nextCycle);
    setPromptBatch(next);
    setPromptIndex(0);
    setPromptSource('fallback');
    setSeenPrompts((prev) => [...prev.slice(-12), ...next]);
    resetPromptAi();
  }, [activeDateIso, fallbackCycle, resetPromptAi, seenPrompts]);

  const requestAiPrompts = useCallback(async () => {
    setPromptVisible(true);
    if (aiKey.ready && !aiKey.hasKey) {
      setPromptBatch([]);
      setPromptSource(null);
      resetPromptAi();
      return;
    }
    const recent = recentDiaryThemes(diaryMap, activeDateIso, 5);
    const now = nowContext(Temporal.Now.instant(), timeZone);
    const userMessage = diaryPromptUser(now, recent, draftRef.current, seenPrompts.slice(-9));
    const result = await runPromptAi((signal) => runAi<DiaryPromptsReply>({
      feature: 'diaryPrompt',
      system: DIARY_PROMPT_SYSTEM,
      user: userMessage,
      schema: diaryPromptSchema(),
      effort: 'low',
      signal,
    }));
    if (!result) return;
    setPromptBatch(result.data.prompts);
    setPromptIndex(0);
    setPromptSource('ai');
    setSeenPrompts((prev) => [...prev.slice(-12), ...result.data.prompts]);
  }, [activeDateIso, aiKey.hasKey, aiKey.ready, diaryMap, resetPromptAi, runPromptAi, seenPrompts, timeZone]);

  const handleOpenPrompt = useCallback(() => {
    haptic.tap();
    if (promptVisible && promptBatch.length > 0 && promptState.status !== 'loading') {
      if (promptIndex + 1 < promptBatch.length) {
        setPromptIndex((idx) => idx + 1);
      } else if (promptSource === 'fallback') {
        showFallbackPrompts();
      } else {
        void requestAiPrompts();
      }
      return;
    }
    void requestAiPrompts();
  }, [promptBatch.length, promptIndex, promptSource, promptState.status, promptVisible, requestAiPrompts, showFallbackPrompts]);

  const handleNextPrompt = useCallback(() => {
    haptic.tap();
    if (promptIndex + 1 < promptBatch.length) {
      setPromptIndex((idx) => idx + 1);
      return;
    }
    if (promptSource === 'fallback' || (aiKey.ready && !aiKey.hasKey)) {
      showFallbackPrompts();
      return;
    }
    void requestAiPrompts();
  }, [aiKey.hasKey, aiKey.ready, promptBatch.length, promptIndex, promptSource, requestAiPrompts, showFallbackPrompts]);

  const activePrompt = promptBatch[promptIndex] ?? null;

  const handleInsertPrompt = useCallback(() => {
    if (!activePrompt) return;
    haptic.light();
    const nextText = insertPromptIntoContent(draftRef.current, activePrompt);
    pendingPromptRef.current = activePrompt;
    handleChangeText(nextText);
    setPromptVisible(false);
    setTimeout(() => editorRef.current?.focus(), 60);
  }, [activePrompt, handleChangeText]);

  const handlePickDate = useCallback((date: Temporal.PlainDate) => {
    editorRef.current?.blur();
    flushDraft();
    onSelectDate(date.toString());
    onCalendarOpenChange(false);
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  }, [flushDraft, onCalendarOpenChange, onSelectDate, scrollRef]);

  const handleOpenPastEntry = useCallback((iso: string) => {
    haptic.tap();
    editorRef.current?.blur();
    flushDraft();
    onSelectDate(iso);
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  }, [flushDraft, onSelectDate, scrollRef]);

  const handleReturnTodayPress = useCallback(() => {
    haptic.tap();
    editorRef.current?.blur();
    flushDraft();
    onReturnToday();
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  }, [flushDraft, onReturnToday, scrollRef]);

  const handleCloseSearch = useCallback(() => {
    setSearchQuery('');
    onSearchOpenChange(false);
  }, [onSearchOpenChange]);

  const dateStamp = formatDiaryDateStamp(activeDate);
  const charCount = draft.trim().length;
  const statusLabel = savePhase === 'saving'
    ? '저장 중'
    : savePhase === 'saved'
      ? '저장됨'
      : charCount > 0
        ? `${charCount}자`
        : '';

  const noKeyNeedsNotice = promptVisible && aiKey.ready && !aiKey.hasKey && promptBatch.length === 0 && promptState.status !== 'loading';

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <ScrollView
        ref={scrollRef}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.scrollContent}>
        {/* Quiet paper header strip: AI topic button on left, unobtrusive auto-updating date stamp on top-right. */}
        <View style={styles.paperTopRow}>
          <View style={styles.paperTopLeft}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="AI 주제 받기"
              onPress={handleOpenPrompt}
              hitSlop={6}
              style={({ pressed }) => [
                styles.promptTrigger,
                { borderColor: colors.border, backgroundColor: pressed ? colors.surfaceMuted : 'transparent' },
              ]}>
              <AiIcon size={13} color={colors.textFaint} />
              <Txt variant="metaStrong" tone="muted">주제 받기</Txt>
            </Pressable>
            {statusLabel ? (
              <Txt variant="caption" tone="faint" tabular style={styles.statusText}>{statusLabel}</Txt>
            ) : null}
          </View>

          <View style={styles.paperTopRight}>
            {!isViewingToday ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="오늘 일기로 돌아가기"
                hitSlop={8}
                onPress={handleReturnTodayPress}
                style={({ pressed }) => [styles.todayLink, pressed && { opacity: 0.6 }]}>
                <Txt variant="metaStrong" tone="accent">오늘</Txt>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${dateStamp} 날짜 선택`}
              hitSlop={8}
              onPress={() => {
                haptic.tap();
                onCalendarOpenChange(true);
              }}
              style={({ pressed }) => [styles.dateStampBtn, pressed && { opacity: 0.6 }]}>
              <Txt variant="meta" tone={isViewingToday ? 'faint' : 'accent'} tabular>{dateStamp}</Txt>
              <Icon name="chevron-down" size={12} color={isViewingToday ? colors.textFaint : colors.accentText} />
            </Pressable>
          </View>
        </View>

        {/* Optional AI writing prompt strip */}
        {promptVisible ? (
          <View style={[styles.promptCard, { backgroundColor: colors.surfaceMuted }]}>
            <View style={[styles.promptAccentBar, { backgroundColor: colors.accent }]} />
            <View style={styles.promptInner}>
              {promptState.status === 'loading' ? (
                <View style={styles.promptLoadingRow}>
                  <ActivityIndicator size="small" color={colors.accent} />
                  <Txt variant="small" tone="muted" style={{ flex: 1 }}>생각할 주제를 고르고 있어요</Txt>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="주제 받기 취소"
                    hitSlop={8}
                    onPress={() => {
                      cancelPromptAi();
                      setPromptVisible(false);
                    }}>
                    <Txt variant="smallStrong" tone="muted">취소</Txt>
                  </Pressable>
                </View>
              ) : promptState.status === 'error' ? (
                <View style={{ gap: space.sm }}>
                  <View style={styles.promptHeaderRow}>
                    <Txt variant="smallStrong" style={{ flex: 1 }}>{AI_ERROR_TEXT[promptState.kind].title}</Txt>
                    <IconButton
                      name="x" label="주제 닫기" size={16} color={colors.textFaint}
                      onPress={() => { resetPromptAi(); setPromptVisible(false); }}
                      style={styles.closeTiny} />
                  </View>
                  <Txt variant="small" tone="muted">{AI_ERROR_TEXT[promptState.kind].message}</Txt>
                  <View style={styles.promptActionRow}>
                    {KEY_PROBLEM_KINDS.has(promptState.kind) ? (
                      <Chip label="AI 키 설정" icon="key" onPress={() => router.push(AI_ROUTES.key)} />
                    ) : (
                      <Chip label="다시 시도" icon="refresh-cw" onPress={() => void requestAiPrompts()} />
                    )}
                    <Chip label="기본 주제 보기" icon="feather" onPress={showFallbackPrompts} />
                  </View>
                  <ErrorDetail detail={promptState.detail} align="left" />
                </View>
              ) : noKeyNeedsNotice ? (
                <View style={{ gap: space.sm }}>
                  <View style={styles.promptHeaderRow}>
                    <Txt variant="smallStrong" style={{ flex: 1 }}>Anthropic 키 필요</Txt>
                    <IconButton
                      name="x" label="주제 닫기" size={16} color={colors.textFaint}
                      onPress={() => setPromptVisible(false)}
                      style={styles.closeTiny} />
                  </View>
                  <View style={styles.promptActionRow}>
                    <Chip label="AI 키 설정" icon="key" onPress={() => router.push(AI_ROUTES.key)} />
                    <Chip label="기본 주제 보기" icon="feather" onPress={showFallbackPrompts} />
                  </View>
                </View>
              ) : activePrompt ? (
                <View style={{ gap: space.sm }}>
                  <View style={styles.promptHeaderRow}>
                    <Txt variant="body" style={styles.promptText}>{activePrompt}</Txt>
                    <IconButton
                      name="x" label="주제 닫기" size={16} color={colors.textFaint}
                      onPress={() => setPromptVisible(false)}
                      style={styles.closeTiny} />
                  </View>
                  <View style={styles.promptActionRow}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="본문에 주제 넣기"
                      hitSlop={6}
                      onPress={handleInsertPrompt}
                      style={({ pressed }) => [styles.inlineLink, pressed && { opacity: 0.65 }]}>
                      <Icon name="corner-down-left" size={13} color={colors.accentText} />
                      <Txt variant="smallStrong" tone="accent">본문에 넣기</Txt>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="다른 주제 보기"
                      hitSlop={6}
                      onPress={handleNextPrompt}
                      style={({ pressed }) => [styles.inlineLink, pressed && { opacity: 0.65 }]}>
                      <Icon name="refresh-cw" size={13} color={colors.textMuted} />
                      <Txt variant="small" tone="muted">다른 주제</Txt>
                    </Pressable>
                  </View>
                </View>
              ) : null}
            </View>
          </View>
        ) : null}

        {/* Borderless Samsung Notes–style writing surface; keyed by activeDateIso so IME composing never bleeds across dates */}
        <TextInput
          key={activeDateIso}
          ref={editorRef}
          value={draft}
          onChangeText={handleChangeText}
          onBlur={() => flushDraft()}
          multiline
          scrollEnabled={false}
          textAlignVertical="top"
          placeholder="오늘 떠오른 생각이나 고민을 편하게 적어보세요"
          placeholderTextColor={colors.textFaint}
          accessibilityLabel="생각일기 본문"
          style={[styles.editor, { color: colors.text }]}
        />

        {/* Continuous journal stream of other dates below the active page */}
        {pastEntries.length > 0 ? (
          <View style={styles.streamSection}>
            <Divider />
            <View style={styles.streamHeader}>
              <Txt variant="eyebrow" tone="muted" accessibilityRole="header">이전 일기</Txt>
              <Txt variant="meta" tone="faint" tabular>{pastEntries.length}</Txt>
            </View>
            {pastEntries.map((entry, idx) => {
              const entryDate = parsePlainDate(entry.date);
              const label = entryDate ? formatDiaryStreamDate(entryDate, today) : entry.date;
              return (
                <View key={entry.date}>
                  {idx > 0 ? <Divider /> : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${label} 일기 보기`}
                    onPress={() => handleOpenPastEntry(entry.date)}
                    style={({ pressed }) => [
                      styles.streamRow,
                      pressed && { backgroundColor: colors.surfaceMuted },
                    ]}>
                    <Txt variant="metaStrong" tone="muted" tabular>{label}</Txt>
                    <Txt variant="body" numberOfLines={4} style={styles.streamBody}>
                      {entry.content.trim()}
                    </Txt>
                  </Pressable>
                </View>
              );
            })}
          </View>
        ) : null}
      </ScrollView>

      {/* Date Picker Sheet — mounted only while open so MonthCalendar always opens on activeDate's month */}
      <Sheet visible={calendarOpen} onClose={() => onCalendarOpenChange(false)} title="날짜 선택">
        {calendarOpen ? (
          <>
            <MonthCalendar
              initial={activeDate}
              selected={activeDate}
              today={today}
              max={today}
              dots={diaryDates}
              dotA11y={() => ', 일기 있음'}
              onSelect={handlePickDate}
            />
            {!isViewingToday ? (
              <View style={{ marginTop: space.md }}>
                <Button
                  label="오늘로 이동"
                  kind="secondary"
                  icon="calendar"
                  onPress={() => {
                    onCalendarOpenChange(false);
                    handleReturnTodayPress();
                  }}
                />
              </View>
            ) : null}
          </>
        ) : null}
      </Sheet>

      {/* Diary Search Sheet — mounted only while open so autoFocus works reliably and query resets cleanly */}
      <Sheet visible={searchOpen} onClose={handleCloseSearch} title="일기 검색">
        {searchOpen ? (
          <>
            <View style={[styles.searchBox, { backgroundColor: colors.surfaceMuted }]}>
              <Icon name="search" size={16} color={colors.textFaint} />
              <TextInput
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder="검색어를 입력하세요"
                placeholderTextColor={colors.textFaint}
                accessibilityLabel="일기 검색"
                autoFocus
                style={[styles.searchInput, { color: colors.text }]}
              />
              {searchQuery ? (
                <IconButton
                  name="x" label="검색어 지우기" size={16} color={colors.textFaint}
                  onPress={() => setSearchQuery('')}
                  style={styles.closeTiny} />
              ) : null}
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" style={styles.searchList}>
              {searchResults.length === 0 ? (
                <EmptyState
                  icon="book-open"
                  title={searchQuery.trim() ? '일치하는 일기가 없습니다' : '저장된 일기가 아직 없습니다'}
                />
              ) : (
                searchResults.map((entry, idx) => {
                  const entryDate = parsePlainDate(entry.date);
                  const label = entryDate ? formatDiaryStreamDate(entryDate, today) : entry.date;
                  return (
                    <View key={entry.date}>
                      {idx > 0 ? <Divider /> : null}
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`${label} 일기 열기`}
                        onPress={() => {
                          handleCloseSearch();
                          handleOpenPastEntry(entry.date);
                        }}
                        style={({ pressed }) => [
                          styles.searchResultRow,
                          pressed && { backgroundColor: colors.surfaceMuted },
                        ]}>
                        <Txt variant="metaStrong" tone="accent" tabular>{label}</Txt>
                        <Txt variant="small" numberOfLines={3} style={styles.searchSnippet}>
                          {entry.content.trim()}
                        </Txt>
                      </Pressable>
                    </View>
                  );
                })
              )}
            </ScrollView>
          </>
        ) : null}
      </Sheet>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.xxl * 2,
  },
  paperTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    marginBottom: space.md,
  },
  paperTopLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    flexShrink: 1,
  },
  paperTopRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    flexShrink: 0,
  },
  promptTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    minHeight: 30,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  statusText: {
    marginLeft: 2,
  },
  todayLink: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  dateStampBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingVertical: 4,
    paddingLeft: 4,
  },
  promptCard: {
    flexDirection: 'row',
    borderRadius: radius.md,
    overflow: 'hidden',
    marginBottom: space.lg,
  },
  promptAccentBar: {
    width: 2.5,
  },
  promptInner: {
    flex: 1,
    padding: space.md,
  },
  promptLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  promptHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
  },
  promptText: {
    flex: 1,
    lineHeight: 23,
  },
  promptActionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.md,
  },
  inlineLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 4,
  },
  closeTiny: {
    width: 28,
    height: 28,
    borderRadius: 14,
  },
  editor: {
    ...(type.body as object),
    fontFamily,
    fontSize: 16,
    lineHeight: 28,
    minHeight: 280,
    paddingTop: space.xs,
    paddingBottom: space.xl,
    paddingHorizontal: 0,
  },
  streamSection: {
    marginTop: space.xl,
  },
  streamHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingTop: space.lg,
    paddingBottom: space.sm,
  },
  streamRow: {
    paddingVertical: space.md,
    gap: 6,
    borderRadius: radius.sm,
  },
  streamBody: {
    lineHeight: 24,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    minHeight: 44,
    marginBottom: space.md,
  },
  searchInput: {
    flex: 1,
    fontFamily,
    fontSize: 15,
    paddingVertical: 8,
  },
  searchList: {
    maxHeight: 380,
  },
  searchResultRow: {
    paddingVertical: space.md,
    gap: 4,
    borderRadius: radius.sm,
  },
  searchSnippet: {
    lineHeight: 20,
  },
});
