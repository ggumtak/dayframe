import * as Clipboard from 'expo-clipboard';
import { router, useFocusEffect } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputInstance,
  useWindowDimensions,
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
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useMinute } from '@/lib/clock';
import { Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { fontFamily, radius, space, type, useTheme } from '@/theme';

import { appendDayReview } from './dayReview';
import { DayReview } from './DayReviewSheet';
import {
  applyDiaryQuickInsert,
  buildChronologicalDiaryDates,
  caretComfortScrollTarget,
  caretOnLastLine,
  comfortScrollInFlight,
  DIARY_EDITOR_LINE_HEIGHT,
  diaryAnchorMinHeight,
  diaryDatesSet,
  diaryEditorMinHeight,
  diaryEndRoom,
  type DiaryQuickInsertKind,
  extractDiarySearchSnippet,
  formatCurrentHHMM,
  formatDiaryDateStamp,
  formatDiaryDividerDate,
  formatDiaryStreamDate,
  insertPromptIntoContent,
  keyboardFreeListHeight,
  MAX_DIARY_CHARS,
  parsePlainDate,
  pickFallbackPrompts,
  planDiaryDateJump,
  recentDiaryThemes,
  resolveScrollTargetIndex,
  searchDiaryEntries,
} from './model';
import { useWritingInput } from './useWritingInput';
import { clearDiaryOtherTexts, getDiaryMap, saveDiaryContent, useDiaryMap } from './store';

const needsWebHeightFallback = Platform.OS === 'web' && typeof document !== 'undefined'
  && !globalThis.CSS?.supports('field-sizing', 'content');
const AUTOSAVE_DELAY_MS = 300;
const INITIAL_DAYS = 7;
const PAGE_SIZE = 14;
const MAX_INLINE_EXPAND_DAYS = 60;
const MAX_STREAM_DAYS = 3650; // Up to 10 years of continuous upward history scroll.
const STREAM_BOUNDS = {
  initialDays: INITIAL_DAYS,
  pageSize: PAGE_SIZE,
  maxInlineExpandDays: MAX_INLINE_EXPAND_DAYS,
  maxStreamDays: MAX_STREAM_DAYS,
} as const;
const TOP_LOAD_THRESHOLD_PX = 140;
const VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 15, minimumViewTime: 80 } as const;
const MAINTAIN_VISIBLE_POSITION = { minIndexForVisible: 0 } as const;
const KEY_PROBLEM_KINDS = new Set<AiErrorKind>([
  'no_key', 'bad_key', 'no_credit', 'permission', 'model_unavailable', 'spend_limit',
]);
const keyExtractorIso = (iso: string) => iso;

interface DraftLenSnapshot {
  iso: string;
  length: number;
}

interface DraftLenStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => DraftLenSnapshot | null;
  set: (iso: string, length: number) => void;
}

function createDraftLenStore(): DraftLenStore {
  let current: DraftLenSnapshot | null = null;
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => current,
    set: (iso, length) => {
      if (current && current.iso === iso && current.length === length) return;
      current = { iso, length };
      listeners.forEach((listener) => listener());
    },
  };
}

/** Leaf component so minute ticks only re-render the timestamp pill, never the diary FlatList. */
const DiaryQuickBarTimestamp = memo(function DiaryQuickBarTimestamp({
  timeZone,
  onPress,
}: {
  timeZone: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const minute = useMinute();
  const currentHHMM = useMemo(
    () => formatCurrentHHMM(Temporal.Instant.fromEpochMilliseconds(minute * 60_000), timeZone),
    [minute, timeZone],
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`현재 시각 ${currentHHMM} 넣기`}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [
        styles.quickKey,
        { backgroundColor: colors.surfaceMuted, opacity: pressed ? 0.65 : 1 },
      ]}>
      <Icon name="clock" size={12} color={colors.textFaint} />
      <Txt variant="meta" tone="muted" tabular>{currentHHMM}</Txt>
    </Pressable>
  );
});

/** Leaf component so per-keystroke character count updates never re-render ThoughtDiaryView or its FlatList. */
const DiaryCharCount = memo(function DiaryCharCount({
  store,
  displayDateIso,
  storedLength,
}: {
  store: DraftLenStore;
  displayDateIso: string;
  storedLength: number;
}) {
  const live = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const charCount = live?.iso === displayDateIso ? live.length : storedLength;
  return (
    <Txt variant="caption" tone="faint" tabular accessibilityLabel={`글자 수 ${charCount}자`}>
      {`${charCount.toLocaleString('en-US')}자`}
    </Txt>
  );
});

interface DayBlockHandle {
  flush: () => void;
  discard: () => void;
  focus: () => void;
  isFocused: () => boolean;
  getDraft: () => string;
  insertPrompt: (prompt: string) => void;
  applyReview: (content: string) => void;
  quickInsert: (kind: DiaryQuickInsertKind, hhmm: string) => void;
  /** The focused editor and the bottom of its caret's line inside it, while the caret is on the last line. */
  caretLine: () => { input: TextInputInstance; bottom: number } | null;
}

export interface ThoughtDiaryActions {
  quickInsert: (kind: DiaryQuickInsertKind) => void;
  flush: () => void;
  discard: (dateIso?: string) => void;
  scrollToDate: (iso: string) => void;
}

export interface ThoughtDiaryViewProps {
  today: Temporal.PlainDate;
  timeZone: string;
  activeDateIso: string;
  isViewingToday: boolean;
  jumpRequest?: { iso: string; nonce: number } | null;
  reviewDate: string | null;
  onReviewDateChange: (iso: string | null) => void;
  onSelectDate: (iso: string) => void;
  onDisplayDateChange?: (iso: string) => void;
  onReturnToday: () => void;
  calendarOpen: boolean;
  onCalendarOpenChange: (open: boolean) => void;
  searchOpen: boolean;
  onSearchOpenChange: (open: boolean) => void;
  listRef: React.RefObject<FlatList<string> | null>;
  actionsRef: React.RefObject<ThoughtDiaryActions | null>;
}

interface DiaryDayBlockProps {
  dateIso: string;
  dividerLabel: string;
  isToday: boolean;
  isActive: boolean;
  storedContent: string;
  otherTexts?: string[];
  viewportHeight?: number;
  onFocusDay: (iso: string) => void;
  onDraftLengthChange: (iso: string, length: number) => void;
  registerHandle: (iso: string, handle: DayBlockHandle | null) => void;
  /** The text or caret of an editor changed (see `caretComfortScrollTarget`). */
  onCaretMove: () => void;
}

function DiaryVersionsSection({
  dateIso,
  otherTexts,
  appendRef,
}: {
  dateIso: string;
  otherTexts: string[];
  appendRef: React.RefObject<((text: string) => void) | null>;
}) {
  const { height: windowHeight } = useWindowDimensions();
  const [versionsOpen, openVersions] = useState(false);

  return (
    <>
      <Button label={`이 날짜의 다른 기록 · ${otherTexts.length}개`} kind="ghost" onPress={() => openVersions(true)} />
      <Sheet visible={versionsOpen} onClose={() => openVersions(false)} title="이 날짜의 다른 기록">
        {versionsOpen ? (
          <>
            <ScrollView style={{ maxHeight: Math.min(400, Math.round(windowHeight * 0.5)) }}>
              {otherTexts.map((text, i) => (
                <View key={`${i}-${text.slice(0, 24)}`}>
                  {i > 0 ? <Divider /> : null}
                  <View style={styles.versionItem}>
                    <Txt selectable style={styles.versionText}>{text}</Txt>
                    <View style={styles.versionActions}>
                      <Chip
                        icon="copy"
                        label="복사"
                        onPress={() => {
                          void Clipboard.setStringAsync(text)
                            .then(() => showToast('다른 기록을 복사했습니다.'))
                            .catch(() => showToast('복사하지 못했습니다.', { tone: 'error' }));
                        }}
                      />
                      <Chip
                        icon="corner-down-left"
                        label="본문에 붙이기"
                        onPress={() => {
                          const lastOne = otherTexts.length <= 1;
                          if (appendRef.current) {
                            appendRef.current(text);
                          } else {
                            const existing = getDiaryMap()[dateIso]?.content ?? '';
                            const trimmed = text.trim();
                            if (trimmed) {
                              const merged = (existing.trim().length > 0 ? `${existing.trimEnd()}\n\n${trimmed}` : trimmed).slice(0, MAX_DIARY_CHARS);
                              saveDiaryContent(dateIso, merged);
                            }
                          }
                          clearDiaryOtherTexts(dateIso, i);
                          if (lastOne) openVersions(false);
                          showToast('본문에 붙였습니다.');
                        }}
                      />
                      <Chip
                        icon="trash-2"
                        label="지우기"
                        tone="danger"
                        onPress={() => {
                          const lastOne = otherTexts.length <= 1;
                          clearDiaryOtherTexts(dateIso, i);
                          if (lastOne) openVersions(false);
                          showToast('다른 기록을 지웠습니다.');
                        }}
                      />
                    </View>
                  </View>
                </View>
              ))}
            </ScrollView>
            {otherTexts.length > 1 ? (
              <View style={{ marginTop: space.sm }}>
                <Button
                  label="모두 지우기"
                  kind="ghost"
                  onPress={() => {
                    clearDiaryOtherTexts(dateIso);
                    openVersions(false);
                    showToast('다른 기록을 모두 지웠습니다.');
                  }}
                />
              </View>
            ) : null}
          </>
        ) : null}
      </Sheet>
    </>
  );
}

/**
 * Isolated per-day Logseq/feed journal block: centered date divider + dedicated auto-saving TextInput.
 * FlatList virtualizes mounted blocks so years of daily thoughts stay smooth and light on memory.
 */
const DiaryDayBlock = memo(function DiaryDayBlock({
  viewportHeight, otherTexts, ...props
}: DiaryDayBlockProps) {
  const { colors } = useTheme();
  const inputRef = useRef<TextInputInstance>(null);
  const appendRef = useRef<((text: string) => void) | null>(null);
  const { dateIso, dividerLabel, isToday, isActive, onFocusDay } = props;
  // Sizing the bottom anchor block (today) to `viewportHeight - bottomPadding` makes
  // `scrollToOffset(contentHeight - viewportHeight)` pin today's divider right at y=0 of the viewport
  // while keeping yesterday immediately above when scrolling up. `viewportHeight` is the keyboard-free height
  // (`keyboardFreeListHeight`), so the content keeps its height while the keyboard comes and goes.
  const blockMinHeight = viewportHeight ? diaryAnchorMinHeight(viewportHeight, space.lg) : undefined;
  // Scroll-past-end room inside the bottom block's editor, so its last line can rise to the comfort line.
  const endRoom = viewportHeight ? diaryEndRoom(viewportHeight) : 0;

  return (
    <View style={[isToday ? styles.todayBlock : styles.dayBlock, blockMinHeight ? { minHeight: blockMinHeight } : undefined]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${dividerLabel} 일기 편집`}
        onPress={() => {
          haptic.tap();
          onFocusDay(dateIso);
          inputRef.current?.focus();
        }}
        style={styles.dayDividerRow}>
        <View style={[styles.dayDividerLine, { backgroundColor: isActive ? colors.accent : colors.border }]} />
        <Txt
          variant="meta"
          tone={isActive ? 'accent' : 'faint'}
          tabular
          style={styles.dayDividerLabel}>
          {dividerLabel}
        </Txt>
        <View style={[styles.dayDividerLine, { backgroundColor: isActive ? colors.accent : colors.border }]} />
      </Pressable>

      {otherTexts?.length ? (
        <DiaryVersionsSection dateIso={dateIso} otherTexts={otherTexts} appendRef={appendRef} />
      ) : null}
      <DiaryEditor {...props} inputRef={inputRef} appendRef={appendRef} blockMinHeight={blockMinHeight} endRoom={endRoom} />
    </View>
  );
});

function DiaryEditor({
  dateIso, dividerLabel, isToday, isActive, storedContent, onFocusDay, onDraftLengthChange, registerHandle, onCaretMove, inputRef, appendRef,
  blockMinHeight, endRoom,
}: Omit<DiaryDayBlockProps, 'viewportHeight'> & {
  inputRef: React.RefObject<TextInputInstance | null>;
  appendRef: React.RefObject<((text: string) => void) | null>;
  blockMinHeight?: number;
  endRoom: number;
}) {
  const { colors } = useTheme();
  const { inputProps, typedText, replaceText } = useWritingInput(storedContent);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftRef = useRef(storedContent);
  const initialText = useRef(storedContent);
  const dirtyRef = useRef(false);
  const pendingPromptRef = useRef<string | null | undefined>(undefined);
  const selectionRef = useRef<{ start: number; end: number } | null>(null);
  // Height of the text inside the editor, paddings included (Android: compound paddings + text layout height).
  const textHeightRef = useRef(0);
  const [textHeight, setTextHeight] = useState(0);
  const [focused, setFocused] = useState(false);
  // Android keeps the room below the text as height (`diaryEditorMinHeight`), never as padding: a new line then
  // fits at once and the editor's own text never jumps. An entry being written always has a spare line.
  const growRoom = Platform.OS === 'android' ? Math.max(endRoom, focused ? DIARY_EDITOR_LINE_HEIGHT : 0) : 0;
  const bottomPadding = Platform.OS === 'android' ? space.xs : space.xs + endRoom;

  const minHeight = diaryEditorMinHeight(
    blockMinHeight
      ? Math.max(140, blockMinHeight - 60)
      : (isToday ? 180 : (isActive || storedContent.length > 0 ? 44 : 36)),
    textHeight,
    growRoom,
  );

  const flush = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!dirtyRef.current) return;
    const contentToSave = draftRef.current;
    const promptUsed = pendingPromptRef.current;
    dirtyRef.current = false;
    pendingPromptRef.current = undefined;
    saveDiaryContent(dateIso, contentToSave, promptUsed, initialText.current);
    initialText.current = contentToSave;
  }, [dateIso]);

  const discard = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    dirtyRef.current = false;
    pendingPromptRef.current = undefined;
    draftRef.current = '';
    selectionRef.current = { start: 0, end: 0 };
    replaceText('');
    onDraftLengthChange(dateIso, 0);
  }, [dateIso, onDraftLengthChange, replaceText]);

  const handleChangeText = useCallback((text: string) => {
    draftRef.current = text;
    dirtyRef.current = true;
    typedText(text);
    onDraftLengthChange(dateIso, text.length);
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(flush, AUTOSAVE_DELAY_MS);
  }, [dateIso, flush, onDraftLengthChange, typedText]);

  const moveCaret = useCallback((pos: number) => {
    selectionRef.current = { start: pos, end: pos };
    const originalText = draftRef.current;
    const apply = () => {
      if (draftRef.current !== originalText) return;
      const node = inputRef.current as unknown as {
        focus?: () => void;
        setSelection?: (s: number, e: number) => void;
        setSelectionRange?: (s: number, e: number) => void;
      } | null;
      if (!node) return;
      node.focus?.();
      if (Platform.OS === 'web') node.setSelectionRange?.(pos, pos);
      else node.setSelection?.(pos, pos);
    };
    if (Platform.OS === 'web') requestAnimationFrame(apply);
    else setTimeout(apply, 30);
  }, [inputRef]);

  const insertPrompt = useCallback((prompt: string) => {
    const nextText = insertPromptIntoContent(draftRef.current, prompt).slice(0, MAX_DIARY_CHARS);
    pendingPromptRef.current = prompt;
    handleChangeText(nextText);
    replaceText(nextText);
    moveCaret(nextText.length);
  }, [handleChangeText, moveCaret, replaceText]);

  const appendText = useCallback((text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const current = draftRef.current;
    const nextText = (current.trim().length > 0 ? `${current.trimEnd()}\n\n${trimmed}` : trimmed).slice(0, MAX_DIARY_CHARS);
    handleChangeText(nextText);
    replaceText(nextText);
    flush();
  }, [flush, handleChangeText, replaceText]);

  useEffect(() => {
    appendRef.current = appendText;
    return () => {
      appendRef.current = null;
    };
  }, [appendRef, appendText]);

  const quickInsert = useCallback((kind: DiaryQuickInsertKind, hhmm: string) => {
    const current = draftRef.current;
    const sel = selectionRef.current ?? { start: current.length, end: current.length };
    const { text: nextText, cursor } = applyDiaryQuickInsert(current, sel, kind, hhmm);
    handleChangeText(nextText);
    replaceText(nextText);
    moveCaret(cursor);
  }, [handleChangeText, moveCaret, replaceText]);

  // Modern browsers size the textarea in CSS. Older ones measure at most once per frame.
  const fallbackFrame = useRef<number | null>(null);
  const scheduleFallbackHeight = useCallback(() => {
    if (!needsWebHeightFallback || fallbackFrame.current !== null) return;
    fallbackFrame.current = requestAnimationFrame(() => {
      fallbackFrame.current = null;
      const node = inputRef.current as unknown as HTMLTextAreaElement | null;
      if (!node) return;
      node.style.height = 'auto';
      node.style.height = `${node.scrollHeight}px`;
    });
  }, [inputRef]);

  // Keep local draft synced with store hydration, backup restores, or external deletions when not actively dirty.
  useEffect(() => {
    if (dirtyRef.current) return;
    initialText.current = storedContent;
    if (storedContent !== draftRef.current) {
      draftRef.current = storedContent;
      replaceText(storedContent);
    }
  }, [storedContent, replaceText]);

  useEffect(() => {
    scheduleFallbackHeight();
  }, [inputProps.value, minHeight, scheduleFallbackHeight]);

  useEffect(() => {
    if (!needsWebHeightFallback) return;
    let mounted = true;
    void document.fonts?.ready.then(() => {
      if (mounted) scheduleFallbackHeight();
    });
    return () => {
      mounted = false;
      if (fallbackFrame.current !== null) cancelAnimationFrame(fallbackFrame.current);
      fallbackFrame.current = null;
    };
  }, [scheduleFallbackHeight]);

  const layoutWidth = useRef(0);

  // Register handle for parent actions and flush cleanly if FlatList unmounts an offscreen block.
  useEffect(() => {
    registerHandle(dateIso, {
      flush,
      discard,
      focus: () => inputRef.current?.focus(),
      isFocused: () => Boolean(inputRef.current?.isFocused()),
      getDraft: () => draftRef.current,
      insertPrompt,
      applyReview: content => {
        handleChangeText(content);
        replaceText(content);
        flush();
        moveCaret(content.length);
      },
      quickInsert,
      caretLine: () => {
        const input = inputRef.current;
        if (!input?.isFocused() || textHeightRef.current <= 0) return null;
        const end = selectionRef.current?.end ?? draftRef.current.length;
        if (!caretOnLastLine(draftRef.current, end, layoutWidth.current)) return null;
        return { input, bottom: textHeightRef.current - bottomPadding };
      },
    });
    return () => {
      flush();
      registerHandle(dateIso, null);
    };
  }, [bottomPadding, dateIso, discard, flush, handleChangeText, insertPrompt, moveCaret, quickInsert, registerHandle, replaceText, inputRef]);

  const placeholder = isToday
    ? '지금 떠오른 생각이나 고민을 편하게 적어보세요'
    : (isActive ? '이날의 생각을 편하게 적어보세요' : '생각 남기기');

  return (
    <TextInput
      ref={inputRef}
      nativeID={`thought-diary-body-${dateIso}`}
      {...inputProps}
      maxLength={MAX_DIARY_CHARS}
      onChangeText={handleChangeText}
      onSelectionChange={(e) => {
        selectionRef.current = e.nativeEvent.selection;
        onCaretMove();
      }}
      onContentSizeChange={(e) => {
        textHeightRef.current = e.nativeEvent.contentSize.height;
        if (Platform.OS === 'android') setTextHeight(textHeightRef.current);
        onCaretMove();
      }}
      onFocus={() => {
        setFocused(true);
        onFocusDay(dateIso);
      }}
      onBlur={() => {
        setFocused(false);
        flush();
      }}
      onLayout={(e) => {
        const width = e.nativeEvent.layout.width;
        if (width !== layoutWidth.current) {
          layoutWidth.current = width;
          if (needsWebHeightFallback) scheduleFallbackHeight();
        }
      }}
      multiline
      scrollEnabled={false}
      textAlignVertical="top"
      placeholder={placeholder}
      placeholderTextColor={colors.textFaint}
      accessibilityLabel={isToday ? '생각일기 본문' : `${dividerLabel} 일기 본문`}
      style={[
        styles.editor,
        { minHeight, paddingBottom: bottomPadding, color: colors.text },
      ]}
    />
  );
}

/**
 * 생각일기: Chronological infinite-scroll diary feed (KakaoTalk + Logseq hybrid).
 * Yesterday sits directly above today's writing space so scrolling up immediately surfaces prior context,
 * while data and FlatList virtualization stay cleanly split by date so years of notes never slow down.
 * Includes a one-tap quick-insert bar (`->`, newline `->`, current `HH:MM`) right above the keyboard.
 */
export function ThoughtDiaryView({
  today,
  timeZone,
  activeDateIso,
  isViewingToday,
  jumpRequest,
  reviewDate,
  onReviewDateChange,
  onSelectDate,
  onDisplayDateChange,
  onReturnToday,
  calendarOpen,
  onCalendarOpenChange,
  searchOpen,
  onSearchOpenChange,
  listRef,
  actionsRef,
}: ThoughtDiaryViewProps) {
  const { colors } = useTheme();
  const { height: windowHeight, width, fontScale } = useWindowDimensions();
  const { dayStartHour } = usePersonalPrefs();
  const diaryMap = useDiaryMap();
  const aiKey = useAiKeyStatus();
  const {
    state: promptState,
    run: runPromptAi,
    cancel: cancelPromptAi,
    reset: resetPromptAi,
  } = useAiRequest<DiaryPromptsReply>();

  const todayIso = today.toString();

  // If mounted directly on a deep-linked date, compute its stream window upfront so it loads & lands cleanly on frame 1.
  const [initialJumpState] = useState(() => {
    const plan = activeDateIso !== todayIso
      ? planDiaryDateJump(activeDateIso, today, null, INITIAL_DAYS, STREAM_BOUNDS)
      : null;
    return {
      streamBottomIso: plan?.streamBottomIso ?? null,
      loadedDays: plan?.loadedDays ?? INITIAL_DAYS,
      initialTargetIso: plan && !plan.toEnd ? activeDateIso : null,
      initialToEnd: Boolean(plan?.toEnd),
      initialNonce: jumpRequest?.nonce ?? 0,
    };
  });

  // Bottom anchor (null = follows today; set only when jumping > 60 days back via calendar/search/deep-link).
  const [streamBottomIso, setStreamBottomIso] = useState<string | null>(initialJumpState.streamBottomIso);
  const [loadedDays, setLoadedDays] = useState(initialJumpState.loadedDays);
  const [displayDateIso, setDisplayDateIso] = useState(activeDateIso);
  // The list's height with the keyboard down: what today's block is sized from (see `keyboardFreeListHeight`).
  const [listHeight, setListHeight] = useState(0);
  const [initialPositioned, setInitialPositioned] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [draftLenStore] = useState(createDraftLenStore);

  // AI writing prompt state
  const [promptVisible, setPromptVisible] = useState(false);
  const [promptBatch, setPromptBatch] = useState<string[]>([]);
  const [promptIndex, setPromptIndex] = useState(0);
  const [promptSource, setPromptSource] = useState<'ai' | 'fallback' | null>(null);
  const [seenPrompts, setSeenPrompts] = useState<string[]>([]);
  const [fallbackCycle, setFallbackCycle] = useState(0);

  const handlesRef = useRef<Map<string, DayBlockHandle>>(new Map());
  const activeDateRef = useRef(activeDateIso);
  const displayDateRef = useRef(displayDateIso);
  useEffect(() => {
    displayDateRef.current = displayDateIso;
    onDisplayDateChange?.(displayDateIso);
  }, [displayDateIso, onDisplayDateChange]);
  const pendingJumpRef = useRef<{ iso: string; focus: boolean; toEnd?: boolean; animated?: boolean } | null>(
    initialJumpState.initialTargetIso
      ? { iso: initialJumpState.initialTargetIso, focus: false, toEnd: false, animated: false }
      : null,
  );
  const pendingBottomSyncRef = useRef(initialJumpState.initialToEnd);
  const handledJumpNonceRef = useRef(initialJumpState.initialNonce);
  const initialPositionedRef = useRef(false);
  const hasReachedBottomRef = useRef(false);
  const userScrolledRef = useRef(Boolean(initialJumpState.initialTargetIso));
  const listHeightRef = useRef(0);
  const scrollOffsetRef = useRef(0);
  const contentHeightRef = useRef(0);
  const webPrependPrevHeightRef = useRef<number | null>(null);
  const loadingOlderRef = useRef(false);
  const comfortFrameRef = useRef<number | null>(null);
  const comfortScrollRef = useRef<{ target: number; at: number } | null>(null);
  const scrollTargetIsoRef = useRef<string | null>(null);
  const suppressTopLoadUntilRef = useRef(0);
  const scrollRetryCountRef = useRef(0);
  const scrollRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const streamBottomDate = useMemo(
    () => (streamBottomIso ? (parsePlainDate(streamBottomIso) ?? today) : today),
    [streamBottomIso, today],
  );
  const streamBottomDateIso = streamBottomDate.toString();
  const streamDates = useMemo(
    () => buildChronologicalDiaryDates(streamBottomDate, loadedDays),
    [streamBottomDate, loadedDays],
  );
  const streamDatesRef = useRef(streamDates);
  useEffect(() => {
    streamDatesRef.current = streamDates;
  }, [streamDates]);

  const diaryDates = useMemo(() => calendarOpen ? diaryDatesSet(diaryMap) : undefined, [calendarOpen, diaryMap]);
  const searchResults = useMemo(
    () => (searchOpen ? searchDiaryEntries(diaryMap, searchQuery) : []),
    [diaryMap, searchOpen, searchQuery],
  );

  // Never rely on FlatList.scrollToEnd() without getItemLayout — React Native's VirtualizedList
  // estimates the last cell height and stops halfway down on Android. Use exact measured pixel offsets.
  const scrollToBottomExact = useCallback((animated: boolean) => {
    const ch = contentHeightRef.current;
    const vh = listHeightRef.current;
    if (ch <= 0 || vh <= 0) return false;
    const targetY = Math.max(0, ch - vh);
    listRef.current?.scrollToOffset({ offset: targetY, animated });
    if (targetY > TOP_LOAD_THRESHOLD_PX) {
      hasReachedBottomRef.current = true;
    }
    return true;
  }, [listRef]);

  const markInitialPositioned = useCallback(() => {
    if (initialPositionedRef.current) return;
    initialPositionedRef.current = true;
    setInitialPositioned(true);
  }, []);

  const scrollToStreamIndex = useCallback((idx: number, iso: string, animated: boolean) => {
    scrollTargetIsoRef.current = iso;
    scrollRetryCountRef.current = 0;
    suppressTopLoadUntilRef.current = Date.now() + 650;
    listRef.current?.scrollToIndex({ index: idx, animated, viewPosition: 0 });
  }, [listRef]);

  // Safety reveal once listHeight is measured so the list can never remain hidden if onScroll is skipped.
  useEffect(() => {
    if (listHeight <= 0 || initialPositionedRef.current) return;
    const timer = setTimeout(() => {
      if ((!userScrolledRef.current && streamBottomIso === null) || pendingBottomSyncRef.current) {
        scrollToBottomExact(false);
        pendingBottomSyncRef.current = false;
      }
      markInitialPositioned();
    }, 180);
    return () => clearTimeout(timer);
  }, [listHeight, markInitialPositioned, scrollToBottomExact, streamBottomIso]);

  // Typing on the last line of an entry keeps that line no lower than the comfort line (`caretComfortScrollTarget`):
  // a short smooth scroll per new line, nothing while the line is higher or the caret is in earlier text. Measured a
  // frame later, once the editor's new height and any scroll Android did for the caret have reached JS.
  // `measureLayout` against the ScrollView is in content coordinates (Fabric leaves the scroll offset out of it).
  const ensureCaretComfort = useCallback(() => {
    if (Platform.OS === 'web') return;
    if (comfortFrameRef.current !== null) cancelAnimationFrame(comfortFrameRef.current);
    comfortFrameRef.current = requestAnimationFrame(() => {
      comfortFrameRef.current = null;
      let caret = handlesRef.current.get(activeDateRef.current)?.caretLine() ?? null;
      if (!caret) {
        for (const handle of handlesRef.current.values()) {
          const candidate = handle.caretLine();
          if (candidate) {
            caret = candidate;
            break;
          }
        }
      }
      const scrollNode = listRef.current?.getNativeScrollRef();
      if (!caret || !scrollNode) return;
      caret.input.measureLayout(scrollNode, (_x, y) => {
        const target = caretComfortScrollTarget({
          caretBottom: y + caret.bottom,
          scrollOffset: scrollOffsetRef.current,
          viewportHeight: listHeightRef.current,
          contentHeight: contentHeightRef.current,
        });
        if (target === null) return;
        // The same scroll is already running: let it finish instead of starting it over on every keystroke.
        const now = Date.now();
        if (comfortScrollInFlight(comfortScrollRef.current, target, now)) return;
        comfortScrollRef.current = { target, at: now };
        userScrolledRef.current = true;
        scrollOffsetRef.current = target;
        listRef.current?.scrollToOffset({ offset: target, animated: true });
      }, () => {});
    });
  }, [listRef]);

  useEffect(() => () => {
    if (comfortFrameRef.current !== null) cancelAnimationFrame(comfortFrameRef.current);
    if (scrollRetryTimerRef.current !== null) clearTimeout(scrollRetryTimerRef.current);
  }, []);

  // `listHeightRef` is the list's real height right now (scroll arithmetic); `listHeight` keeps the keyboard-free one.
  const handleContainerLayout = useCallback((e: { nativeEvent: { layout: { height: number } } }) => {
    const h = Math.round(e.nativeEvent.layout.height);
    if (h <= 0) return;
    const shrank = listHeightRef.current > 0 && h < listHeightRef.current - 2;
    listHeightRef.current = h;
    const keyboardVisible = Keyboard.isVisible();
    setListHeight((prev) => keyboardFreeListHeight(prev, h, keyboardVisible));
    // The soft keyboard took part of the list: bring the line being written back up to the comfort line.
    if (shrank) ensureCaretComfort();
  }, [ensureCaretComfort]);

  const registerHandle = useCallback((iso: string, handle: DayBlockHandle | null) => {
    if (handle) handlesRef.current.set(iso, handle);
    else handlesRef.current.delete(iso);
  }, []);

  const handleDraftLengthChange = useCallback((iso: string, length: number) => {
    draftLenStore.set(iso, length);
  }, [draftLenStore]);

  const flushAllBlocks = useCallback(() => {
    for (const handle of handlesRef.current.values()) {
      handle.flush();
    }
  }, []);

  const discardBlock = useCallback((dateIso?: string) => {
    const target = dateIso ?? displayDateRef.current;
    handlesRef.current.get(target)?.discard();
  }, []);

  const loadOlderDays = useCallback(() => {
    if (loadingOlderRef.current || loadedDays >= MAX_STREAM_DAYS) return;
    loadingOlderRef.current = true;
    if (Platform.OS === 'web') {
      webPrependPrevHeightRef.current = contentHeightRef.current;
    }
    setLoadedDays((prev) => Math.min(MAX_STREAM_DAYS, prev + PAGE_SIZE));
    setTimeout(() => {
      loadingOlderRef.current = false;
    }, 350);
  }, [loadedDays]);

  const jumpToDate = useCallback((iso: string, shouldFocus: boolean) => {
    const plan = planDiaryDateJump(iso, today, streamBottomIso, loadedDays, STREAM_BOUNDS);
    if (!plan) return;
    flushAllBlocks();
    userScrolledRef.current = true;
    activeDateRef.current = iso;
    setDisplayDateIso(iso);
    onSelectDate(iso);

    const sameWindow = plan.streamBottomIso === streamBottomIso && plan.loadedDays === loadedDays;
    const listReady = listHeightRef.current > 0 && Boolean(listRef.current);

    if (sameWindow && listReady) {
      const idx = streamDatesRef.current.indexOf(iso);
      if (idx >= 0) {
        pendingJumpRef.current = null;
        pendingBottomSyncRef.current = false;
        if (plan.toEnd || idx === streamDatesRef.current.length - 1) scrollToBottomExact(true);
        else scrollToStreamIndex(idx, iso, true);
        if (shouldFocus) setTimeout(() => handlesRef.current.get(iso)?.focus(), 140);
        return;
      }
    }

    pendingJumpRef.current = { iso, focus: shouldFocus, toEnd: plan.toEnd, animated: initialPositionedRef.current };
    pendingBottomSyncRef.current = plan.toEnd;
    if (plan.streamBottomIso !== streamBottomIso) setStreamBottomIso(plan.streamBottomIso);
    if (plan.loadedDays !== loadedDays) setLoadedDays(plan.loadedDays);
  }, [flushAllBlocks, listRef, loadedDays, onSelectDate, scrollToBottomExact, scrollToStreamIndex, streamBottomIso, today]);

  const handleReturnTodayPress = useCallback(() => {
    haptic.tap();
    flushAllBlocks();
    activeDateRef.current = todayIso;
    setDisplayDateIso(todayIso);
    onReturnToday();
    if (streamBottomIso !== null) {
      pendingJumpRef.current = { iso: todayIso, focus: false, toEnd: true, animated: true };
      pendingBottomSyncRef.current = true;
      setStreamBottomIso(null);
      setLoadedDays(INITIAL_DAYS);
    } else {
      pendingJumpRef.current = null;
      pendingBottomSyncRef.current = false;
      scrollToBottomExact(true);
    }
  }, [flushAllBlocks, onReturnToday, scrollToBottomExact, streamBottomIso, todayIso]);

  // Execute deferred jump once FlatList is mounted (`listHeight > 0`) and holds the target date.
  useEffect(() => {
    const pending = pendingJumpRef.current;
    if (!pending || listHeight <= 0) return;
    const idx = streamDates.indexOf(pending.iso);
    if (idx < 0) return;
    pendingJumpRef.current = null;
    const animated = pending.animated ?? true;
    const timer = setTimeout(() => {
      if (pending.toEnd || idx === streamDates.length - 1) {
        pendingBottomSyncRef.current = false;
        scrollToBottomExact(animated);
      } else {
        scrollToStreamIndex(idx, pending.iso, animated);
      }
      markInitialPositioned();
      if (pending.focus) {
        setTimeout(() => handlesRef.current.get(pending.iso)?.focus(), 140);
      }
    }, 80);
    return () => clearTimeout(timer);
  }, [listHeight, markInitialPositioned, scrollToBottomExact, scrollToStreamIndex, streamDates]);

  // Honor external deep-link jumps (e.g. /diary?date=2026-01-15 while already mounted).
  useEffect(() => {
    if (!jumpRequest || jumpRequest.nonce === handledJumpNonceRef.current) return;
    handledJumpNonceRef.current = jumpRequest.nonce;
    jumpToDate(jumpRequest.iso, false);
  }, [jumpRequest, jumpToDate]);

  // Keep activeDateRef synced and cancel in-flight prompt if user switches days.
  useEffect(() => {
    if (activeDateRef.current !== activeDateIso) {
      activeDateRef.current = activeDateIso;
      setDisplayDateIso(activeDateIso);
      cancelPromptAi();
      setPromptVisible(false);
      setPromptBatch([]);
      setPromptIndex(0);
      setPromptSource(null);
    }
  }, [activeDateIso, cancelPromptAi]);

  // Re-verify bottom position on tab focus if user hasn't scrolled away, and flush all blocks on blur.
  useFocusEffect(useCallback(() => {
    if (!userScrolledRef.current && streamBottomIso === null && contentHeightRef.current > 0 && listHeightRef.current > 0) {
      const targetY = Math.max(0, contentHeightRef.current - listHeightRef.current);
      if (Math.abs(scrollOffsetRef.current - targetY) > 8) {
        scrollToBottomExact(false);
      }
    }
    return () => flushAllBlocks();
  }, [flushAllBlocks, scrollToBottomExact, streamBottomIso]));

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') flushAllBlocks();
    });
    if (Platform.OS === 'web') window.addEventListener('pagehide', flushAllBlocks);
    return () => {
      if (Platform.OS === 'web') window.removeEventListener('pagehide', flushAllBlocks);
      sub.remove();
      flushAllBlocks();
    };
  }, [flushAllBlocks]);

  const handleFocusDay = useCallback((iso: string) => {
    activeDateRef.current = iso;
    setDisplayDateIso(iso);
    onSelectDate(iso);
  }, [onSelectDate]);

  const handleContentSizeChange = useCallback((_w: number, h: number) => {
    const prevWebHeight = webPrependPrevHeightRef.current;
    contentHeightRef.current = h;
    if (Platform.OS === 'web' && prevWebHeight !== null && h > prevWebHeight) {
      webPrependPrevHeightRef.current = null;
      const delta = h - prevWebHeight;
      listRef.current?.scrollToOffset({ offset: scrollOffsetRef.current + delta, animated: false });
      return;
    }
    const shouldPinBottom = (!initialPositionedRef.current && !userScrolledRef.current && streamBottomIso === null) || pendingBottomSyncRef.current;
    if (shouldPinBottom && listHeightRef.current > 0) {
      const targetY = Math.max(0, h - listHeightRef.current);
      scrollToBottomExact(false);
      if (targetY <= 2) {
        pendingBottomSyncRef.current = false;
        markInitialPositioned();
      } else {
        // Guard against Android Fabric committing ScrollView content height one frame after JS callback.
        requestAnimationFrame(() => {
          if ((!initialPositionedRef.current && !userScrolledRef.current && streamBottomIso === null) || pendingBottomSyncRef.current) {
            const latestTarget = Math.max(0, contentHeightRef.current - listHeightRef.current);
            if (Math.abs(scrollOffsetRef.current - latestTarget) > 6) {
              scrollToBottomExact(false);
            }
          }
        });
        setTimeout(() => {
          if ((!initialPositionedRef.current && !userScrolledRef.current && streamBottomIso === null) || pendingBottomSyncRef.current) {
            const latestTarget = Math.max(0, contentHeightRef.current - listHeightRef.current);
            if (Math.abs(scrollOffsetRef.current - latestTarget) > 6) {
              scrollToBottomExact(false);
            }
            pendingBottomSyncRef.current = false;
          }
          markInitialPositioned();
        }, 60);
      }
    }
  }, [listRef, markInitialPositioned, scrollToBottomExact, streamBottomIso]);

  const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const y = contentOffset.y;
    scrollOffsetRef.current = y;
    const targetY = Math.max(0, contentSize.height - layoutMeasurement.height);
    if (!initialPositionedRef.current && y >= targetY - 24) {
      markInitialPositioned();
    }
    if (y > TOP_LOAD_THRESHOLD_PX) {
      hasReachedBottomRef.current = true;
    }
    const hasScrollableOverflow = contentSize.height > layoutMeasurement.height + TOP_LOAD_THRESHOLD_PX;
    if (
      Date.now() >= suppressTopLoadUntilRef.current
      && hasReachedBottomRef.current
      && hasScrollableOverflow
      && y < TOP_LOAD_THRESHOLD_PX
    ) {
      userScrolledRef.current = true;
      loadOlderDays();
    }
  }, [loadOlderDays, markInitialPositioned]);

  const handleScrollBeginDrag = useCallback(() => {
    userScrolledRef.current = true;
    comfortScrollRef.current = null;
    pendingBottomSyncRef.current = false;
    suppressTopLoadUntilRef.current = 0;
    markInitialPositioned();
  }, [markInitialPositioned]);

  // Stable reference (empty deps) as required by React Native FlatList's onViewableItemsChanged invariant.
  const handleViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: { item: unknown }[] }) => {
    if (viewableItems.length === 0) return;
    const activeStillVisible = viewableItems.some((v) => v.item === activeDateRef.current);
    if (activeStillVisible) {
      setDisplayDateIso(activeDateRef.current);
      return;
    }
    const first = viewableItems[0]?.item;
    if (typeof first === 'string') setDisplayDateIso(first);
  }, []);

  const handleScrollToIndexFailed = useCallback((info: { index: number; averageItemLength: number }) => {
    const currentDates = streamDatesRef.current;
    const lengthAtFailure = currentDates.length;
    const targetIso = scrollTargetIsoRef.current ?? currentDates[info.index] ?? null;
    // Prevent the intermediate offset estimate near y=0 from triggering loadOlderDays() (+14 days).
    suppressTopLoadUntilRef.current = Date.now() + 650;
    const rawOffset = Math.max(0, info.averageItemLength * info.index);
    const maxOffset = contentHeightRef.current > listHeightRef.current
      ? contentHeightRef.current - listHeightRef.current
      : rawOffset;
    listRef.current?.scrollToOffset({
      offset: Math.min(rawOffset, maxOffset),
      animated: false,
    });
    if (scrollRetryTimerRef.current !== null) clearTimeout(scrollRetryTimerRef.current);
    scrollRetryTimerRef.current = setTimeout(() => {
      scrollRetryTimerRef.current = null;
      const latestDates = streamDatesRef.current;
      const lengthDelta = latestDates.length - lengthAtFailure;
      const resolvedIdx = resolveScrollTargetIndex(latestDates, targetIso, info.index, lengthDelta);
      if (resolvedIdx < 0) return;
      if (resolvedIdx === latestDates.length - 1) {
        scrollToBottomExact(true);
      } else if (scrollRetryCountRef.current < 2) {
        scrollRetryCountRef.current += 1;
        suppressTopLoadUntilRef.current = Date.now() + 650;
        listRef.current?.scrollToIndex({ index: resolvedIdx, animated: true, viewPosition: 0 });
      }
      markInitialPositioned();
    }, 120);
  }, [listRef, markInitialPositioned, scrollToBottomExact]);

  // Always target whichever editor currently holds keyboard focus; otherwise target the visible day on screen.
  const resolveTargetDateIso = useCallback((): string => {
    if (handlesRef.current.get(activeDateRef.current)?.isFocused()) {
      return activeDateRef.current;
    }
    for (const [iso, handle] of handlesRef.current) {
      if (handle.isFocused()) return iso;
    }
    return displayDateRef.current;
  }, []);

  const handleQuickInsert = useCallback((kind: DiaryQuickInsertKind) => {
    haptic.tap();
    const currentHHMM = formatCurrentHHMM(Temporal.Now.instant(), timeZone);
    const targetIso = resolveTargetDateIso();
    if (targetIso !== activeDateRef.current) {
      activeDateRef.current = targetIso;
      setDisplayDateIso(targetIso);
      onSelectDate(targetIso);
    }
    const mounted = handlesRef.current.get(targetIso);
    if (mounted) {
      // The editor's caret and height change follow, and the comfort scroll keeps the insertion in view.
      mounted.quickInsert(kind, currentHHMM);
      return;
    }
    const existing = getDiaryMap()[targetIso]?.content ?? '';
    const { text: nextText } = applyDiaryQuickInsert(
      existing,
      { start: existing.length, end: existing.length },
      kind,
      currentHHMM,
    );
    saveDiaryContent(targetIso, nextText);
    jumpToDate(targetIso, true);
  }, [jumpToDate, onSelectDate, resolveTargetDateIso, timeZone]);

  const handleTimestampInsert = useCallback(() => {
    handleQuickInsert('timestamp');
  }, [handleQuickInsert]);

  const handleDismissKeyboard = useCallback(() => {
    haptic.tap();
    Keyboard.dismiss();
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      (document.activeElement as HTMLElement | null)?.blur?.();
    }
  }, []);

  // Expose actions to parent screen (header menu copy/delete, tab re-tap, keyboard shortcut `t`).
  useEffect(() => {
    actionsRef.current = {
      quickInsert: handleQuickInsert,
      flush: flushAllBlocks,
      discard: discardBlock,
      scrollToDate: (iso: string) => {
        if (iso === todayIso) {
          flushAllBlocks();
          activeDateRef.current = todayIso;
          setDisplayDateIso(todayIso);
          if (streamBottomIso !== null) {
            pendingJumpRef.current = { iso: todayIso, focus: false, toEnd: true, animated: true };
            pendingBottomSyncRef.current = true;
            setStreamBottomIso(null);
            setLoadedDays(INITIAL_DAYS);
          } else {
            pendingJumpRef.current = null;
            pendingBottomSyncRef.current = false;
            scrollToBottomExact(true);
          }
        } else {
          jumpToDate(iso, false);
        }
      },
    };
    return () => {
      actionsRef.current = null;
    };
  }, [actionsRef, handleQuickInsert, discardBlock, flushAllBlocks, jumpToDate, scrollToBottomExact, streamBottomIso, todayIso]);

  const showFallbackPrompts = useCallback(() => {
    const nextCycle = fallbackCycle + 1;
    const next = pickFallbackPrompts(`${displayDateIso}-${nextCycle}`, seenPrompts, 3);
    setFallbackCycle(nextCycle);
    setPromptBatch(next);
    setPromptIndex(0);
    setPromptSource('fallback');
    setSeenPrompts((prev) => [...prev.slice(-12), ...next]);
    resetPromptAi();
  }, [displayDateIso, fallbackCycle, resetPromptAi, seenPrompts]);

  const requestAiPrompts = useCallback(async () => {
    setPromptVisible(true);
    if (aiKey.ready && !aiKey.hasKey) {
      setPromptBatch([]);
      setPromptSource(null);
      resetPromptAi();
      return;
    }
    const targetIso = displayDateRef.current;
    const recent = recentDiaryThemes(diaryMap, targetIso, 5);
    const now = nowContext(Temporal.Now.instant(), timeZone, dayStartHour);
    const currentDraft = handlesRef.current.get(targetIso)?.getDraft() ?? diaryMap[targetIso]?.content ?? '';
    const userMessage = diaryPromptUser(now, recent, currentDraft, seenPrompts.slice(-9));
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
  }, [aiKey.hasKey, aiKey.ready, dayStartHour, diaryMap, resetPromptAi, runPromptAi, seenPrompts, timeZone]);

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
    const targetIso = resolveTargetDateIso();
    const mounted = handlesRef.current.get(targetIso);
    setPromptVisible(false);
    if (mounted) {
      activeDateRef.current = targetIso;
      onSelectDate(targetIso);
      mounted.insertPrompt(activePrompt);
    } else {
      const existing = getDiaryMap()[targetIso]?.content ?? '';
      saveDiaryContent(targetIso, insertPromptIntoContent(existing, activePrompt), activePrompt);
      jumpToDate(targetIso, true);
    }
  }, [activePrompt, jumpToDate, onSelectDate, resolveTargetDateIso]);

  const handleOpenReview = () => {
    haptic.tap();
    const iso = resolveTargetDateIso();
    Keyboard.dismiss();
    flushAllBlocks();
    onReviewDateChange(iso);
  };

  const handleAppendReview = (lines: string[], starter: string | null) => {
    if (!reviewDate) return;
    const mounted = handlesRef.current.get(reviewDate);
    const current = mounted?.getDraft() ?? getDiaryMap()[reviewDate]?.content ?? '';
    const result = appendDayReview(current, lines, starter);
    if (result.status !== 'ok') {
      showToast(result.status === 'empty' ? '이미 일기에 있는 내용입니다.' : '일기 글자 수를 초과합니다. 항목을 줄여 주세요.');
      return;
    }
    onReviewDateChange(null);
    if (mounted) mounted.applyReview(result.content);
    else saveDiaryContent(reviewDate, result.content, undefined, current);
    jumpToDate(reviewDate, true);
  };

  const handlePickDate = useCallback((date: Temporal.PlainDate) => {
    const iso = date.toString();
    const isBlankDay = !diaryMap[iso]?.content.trim();
    onCalendarOpenChange(false);
    jumpToDate(iso, isBlankDay);
  }, [diaryMap, jumpToDate, onCalendarOpenChange]);

  const handleCloseSearch = useCallback(() => {
    setSearchQuery('');
    onSearchOpenChange(false);
  }, [onSearchOpenChange]);

  const renderDayItem = useCallback(({ item: dateIso }: { item: string }) => {
    const dateObj = parsePlainDate(dateIso);
    const dividerLabel = dateObj ? formatDiaryDividerDate(dateObj, today) : dateIso;
    const isBottomAnchor = dateIso === streamBottomDateIso;
    return (
      <DiaryDayBlock
        dateIso={dateIso}
        dividerLabel={dividerLabel}
        isToday={dateIso === todayIso}
        isActive={dateIso === activeDateIso}
        otherTexts={diaryMap[dateIso]?.otherTexts}
        storedContent={diaryMap[dateIso]?.content ?? ''}
        viewportHeight={isBottomAnchor ? listHeight : undefined}
        onFocusDay={handleFocusDay}
        onDraftLengthChange={handleDraftLengthChange}
        registerHandle={registerHandle}
        onCaretMove={ensureCaretComfort}
      />
    );
  }, [activeDateIso, diaryMap, ensureCaretComfort, handleDraftLengthChange, handleFocusDay, listHeight, registerHandle, streamBottomDateIso, today, todayIso]);

  const headerDate = useMemo(() => parsePlainDate(displayDateIso) ?? today, [displayDateIso, today]);
  const dateStamp = formatDiaryDateStamp(headerDate);
  const isAtToday = isViewingToday && displayDateIso === todayIso && streamBottomIso === null;
  const compactTools = width / fontScale < (isAtToday ? 390 : 428);
  const shortDate = compactTools && headerDate.year === today.year ? dateStamp.slice(5) : dateStamp;
  const noKeyNeedsNotice = promptVisible && aiKey.ready && !aiKey.hasKey && promptBatch.length === 0 && promptState.status !== 'loading';
  const calendarDate = useMemo(() => parsePlainDate(displayDateIso) ?? today, [displayDateIso, today]);

  const listHeader = loadedDays < MAX_STREAM_DAYS ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="이전 날짜 더 불러오기"
      onPress={() => {
        userScrolledRef.current = true;
        hasReachedBottomRef.current = true;
        loadOlderDays();
      }}
      style={({ pressed }) => [styles.loadOlderBtn, pressed && { opacity: 0.6 }]}>
      <Icon name="chevron-up" size={14} color={colors.textFaint} />
      <Txt variant="caption" tone="faint">이전 날짜 더 보기</Txt>
    </Pressable>
  ) : undefined;

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      {/* Local reflection and AI prompts share the toolbar, separate from the scrollable editor. */}
      <View style={styles.paperTopRow}>
        <View style={styles.paperTopLeft}>
          {displayDateIso <= todayIso ? (
            <Pressable
              accessibilityRole="button" accessibilityLabel="하루 돌아보기"
              onPress={handleOpenReview} hitSlop={4}
              style={({ pressed }) => [styles.promptTrigger, { borderColor: colors.border, backgroundColor: pressed ? colors.surfaceMuted : colors.surface }]}>
              <Icon name="sun" size={14} color={colors.accentText} />
              <Txt variant="metaStrong" tone="accent">{compactTools ? '돌아보기' : '하루 돌아보기'}</Txt>
            </Pressable>
          ) : null}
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
            <Txt variant="metaStrong" tone="muted">{compactTools ? '주제' : '주제 받기'}</Txt>
          </Pressable>
        </View>

        <View style={styles.paperTopRight}>
          {!isAtToday ? (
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
            <Txt variant="meta" tone={isAtToday ? 'faint' : 'accent'} tabular>{shortDate}</Txt>
            <Icon name="chevron-down" size={12} color={isAtToday ? colors.textFaint : colors.accentText} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="일기 검색"
            hitSlop={6}
            onPress={() => {
              haptic.tap();
              onSearchOpenChange(true);
            }}
            style={({ pressed }) => [
              styles.topIconBtn,
              pressed && { backgroundColor: colors.surfaceMuted },
            ]}>
            <Icon name="search" size={15} color={colors.textMuted} />
          </Pressable>
        </View>
      </View>

      {/* Optional AI writing prompt strip */}
      {promptVisible ? (
        <View style={styles.promptOuter}>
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
                      <Chip label="AI 비서 설정" icon="key" onPress={() => router.push(AI_ROUTES.key)} />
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
                    <Chip label="AI 비서 설정" icon="key" onPress={() => router.push(AI_ROUTES.key)} />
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
        </View>
      ) : null}

      {/* Virtualized chronological feed: measure container first so today mounts at full viewport height on frame 1 */}
      <View style={{ flex: 1 }} onLayout={handleContainerLayout}>
        {listHeight > 0 ? (
          <FlatList
            ref={listRef}
            data={streamDates}
            keyExtractor={keyExtractorIso}
            renderItem={renderDayItem}
            ListHeaderComponent={listHeader}
            style={{ flex: 1, opacity: initialPositioned ? 1 : 0 }}
            contentContainerStyle={styles.scrollContent}
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
            initialNumToRender={10}
            maxToRenderPerBatch={6}
            windowSize={5}
            updateCellsBatchingPeriod={40}
            removeClippedSubviews={false}
            maintainVisibleContentPosition={MAINTAIN_VISIBLE_POSITION}
            onContentSizeChange={handleContentSizeChange}
            onScroll={handleScroll}
            onScrollBeginDrag={handleScrollBeginDrag}
            scrollEventThrottle={100}
            viewabilityConfig={VIEWABILITY_CONFIG}
            onViewableItemsChanged={handleViewableItemsChanged}
            onScrollToIndexFailed={handleScrollToIndexFailed}
          />
        ) : null}
      </View>

      {/* Slim one-tap writing toolbar anchored cleanly above the keyboard */}
      <View style={[styles.quickBar, { borderTopColor: colors.border, backgroundColor: colors.background }]}>
        <View style={styles.quickBarLeft}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="화살표 넣기"
            onPress={() => handleQuickInsert('arrow')}
            hitSlop={4}
            style={({ pressed }) => [
              styles.quickKey,
              { backgroundColor: colors.surfaceMuted, opacity: pressed ? 0.65 : 1 },
            ]}>
            <Txt variant="smallStrong" tone="accent" tabular>{'->'}</Txt>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="다음 줄 화살표 넣기"
            onPress={() => handleQuickInsert('nextLineArrow')}
            hitSlop={4}
            style={({ pressed }) => [
              styles.quickKey,
              { backgroundColor: colors.surfaceMuted, opacity: pressed ? 0.65 : 1 },
            ]}>
            <Icon name="corner-down-right" size={13} color={colors.textMuted} />
            <Txt variant="smallStrong" tone="muted" tabular>{'->'}</Txt>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="목록 기호 넣기"
            onPress={() => handleQuickInsert('bullet')}
            hitSlop={4}
            style={({ pressed }) => [
              styles.quickKey,
              { backgroundColor: colors.surfaceMuted, opacity: pressed ? 0.65 : 1 },
            ]}>
            <Txt variant="smallStrong" tone="muted" tabular>{'- '}</Txt>
          </Pressable>
          <DiaryQuickBarTimestamp timeZone={timeZone} onPress={handleTimestampInsert} />
        </View>
        <View style={styles.quickBarRight}>
          <DiaryCharCount
            store={draftLenStore}
            displayDateIso={displayDateIso}
            storedLength={diaryMap[displayDateIso]?.content.length ?? 0}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="키보드 내리기"
            onPress={handleDismissKeyboard}
            hitSlop={6}
            style={({ pressed }) => [
              styles.dismissKey,
              { backgroundColor: pressed ? colors.surfaceMuted : 'transparent' },
            ]}>
            <Icon name="chevron-down" size={16} color={colors.textFaint} />
          </Pressable>
        </View>
      </View>

      <Sheet visible={!!reviewDate} onClose={() => onReviewDateChange(null)}
        title={reviewDate ? formatDiaryDividerDate(Temporal.PlainDate.from(reviewDate), today) + ' 돌아보기' : undefined}>
        {reviewDate ? (
          <DayReview key={reviewDate} date={reviewDate} today={today} timeZone={timeZone} dayStartHour={dayStartHour}
            onAppend={handleAppendReview} onCancel={() => onReviewDateChange(null)} />
        ) : null}
      </Sheet>

      {/* Date Picker Sheet — mounted only while open so MonthCalendar always opens on activeDate's month */}
      <Sheet visible={calendarOpen} onClose={() => onCalendarOpenChange(false)} title="날짜 선택">
        {calendarOpen ? (
          <>
            <MonthCalendar
              initial={calendarDate}
              selected={calendarDate}
              today={today}
              max={today}
              dots={diaryDates}
              dotA11y={() => ', 일기 있음'}
              onSelect={handlePickDate}
            />
            {!isAtToday ? (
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
            <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: Math.min(380, Math.round(windowHeight * 0.45)) }}>
              {searchResults.length === 0 ? (
                <EmptyState
                  icon="book-open"
                  title={searchQuery.trim() ? '일치하는 일기가 없습니다' : '저장된 일기가 아직 없습니다'}
                />
              ) : (
                searchResults.map((entry, idx) => {
                  const entryDate = parsePlainDate(entry.date);
                  const label = entryDate ? formatDiaryStreamDate(entryDate, today) : entry.date;
                  const snippet = extractDiarySearchSnippet(entry.content, searchQuery);
                  return (
                    <View key={entry.date}>
                      {idx > 0 ? <Divider /> : null}
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`${label} 일기 열기`}
                        onPress={() => {
                          handleCloseSearch();
                          jumpToDate(entry.date, false);
                        }}
                        style={({ pressed }) => [
                          styles.searchResultRow,
                          pressed && { backgroundColor: colors.surfaceMuted },
                        ]}>
                        <Txt variant="metaStrong" tone="accent" tabular>{label}</Txt>
                        <Txt variant="small" numberOfLines={3} style={styles.searchSnippet}>
                          {snippet.before}
                          {snippet.match ? (
                            <Text style={{ backgroundColor: colors.accentSoft, color: colors.accentText, fontWeight: '700' }}>
                              {snippet.match}
                            </Text>
                          ) : null}
                          {snippet.after}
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
  paperTopRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.md,
  },
  paperTopLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    flexShrink: 1,
  },
  paperTopRight: {
    flexDirection: 'row',
    marginLeft: 'auto',
    alignItems: 'center',
    gap: space.xs,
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
  topIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  promptOuter: {
    paddingHorizontal: space.lg,
    paddingBottom: space.xs,
  },
  promptCard: {
    flexDirection: 'row',
    borderRadius: radius.md,
    overflow: 'hidden',
    marginBottom: space.xs,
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
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'flex-end',
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: space.lg,
  },
  loadOlderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: space.md,
    marginBottom: space.sm,
  },
  dayBlock: {
    paddingTop: space.sm,
    paddingBottom: space.lg,
  },
  todayBlock: {
    paddingTop: space.sm,
    paddingBottom: space.md,
  },
  dayDividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    marginBottom: space.md,
  },
  dayDividerLine: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
  },
  dayDividerLabel: {
    flexShrink: 0,
  },
  editor: {
    ...(type.body as object),
    fontFamily,
    fontSize: 16,
    lineHeight: DIARY_EDITOR_LINE_HEIGHT,
    paddingTop: space.xs,
    paddingBottom: space.xs,
    paddingHorizontal: 0,
    ...Platform.select({ web: { outlineStyle: 'none', overflow: 'hidden', resize: 'none', fieldSizing: 'content' } as object, default: {} }),
  },
  quickBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: 7,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  quickBarLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  quickBarRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    flexShrink: 0,
  },
  quickKey: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 9,
    minHeight: 30,
    borderRadius: radius.sm,
  },
  dismissKey: {
    width: 30,
    height: 30,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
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
    ...Platform.select({ web: { outlineStyle: 'none' } as object, default: {} }),
  },
  searchResultRow: {
    paddingVertical: space.md,
    gap: 4,
    borderRadius: radius.sm,
  },
  searchSnippet: {
    lineHeight: 20,
  },
  versionItem: {
    paddingVertical: space.md,
    gap: space.sm,
  },
  versionText: {
    lineHeight: 22,
  },
  versionActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
});
