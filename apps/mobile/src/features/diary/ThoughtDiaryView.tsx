import * as Clipboard from 'expo-clipboard';
import { router, useFocusEffect } from 'expo-router';
import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Keyboard,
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
  type ViewInstance,
  type ViewProps,
} from 'react-native';

import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { Button, Chip, Divider, Icon, IconButton, Sheet, Txt } from '@/components/ui';
import { claimedAccountId } from '@/data/client';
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
import { showCopied } from '@/lib/copiedToast';
import { Temporal } from '@/lib/dates';
import { VoiceButton, VoiceStrip } from '@/features/voice/VoiceInput';
import { useVoice, voice } from '@/features/voice/useVoice';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { fontFamily, radius, space, type, useTheme } from '@/theme';

import { appendDayReview } from './dayReview';
import { DayReview } from './DayReviewSheet';
import { DiaryCalendarSheet, DiarySearchSheet } from './DiarySheets';
import { DictationTidySwitch, useDictationTidy } from './DictationTidy';
import {
  applyDiaryQuickInsert,
  buildChronologicalDiaryDates,
  caretComfortScrollTarget,
  caretOnLastLine,
  comfortScrollInFlight,
  DIARY_EDITOR_LINE_HEIGHT,
  diaryAnchorMinHeight,
  diaryDatesSet,
  diaryDayInView,
  diaryEditorMinHeight,
  diaryEndRoom,
  type DiaryQuickInsertKind,
  type EmptyDayRun,
  foldEmptyDays,
  formatCurrentHHMM,
  formatDiaryDay,
  formatDiaryDividerDate,
  formatDaySpan,
  insertPromptIntoContent,
  joinDiaryText,
  keyboardFreeListHeight,
  MAX_DIARY_CHARS,
  olderDaysToShow,
  parsePlainDate,
  pickFallbackPrompts,
  planDiaryDateJump,
  recentDiaryThemes,
  resolveScrollTargetIndex,
  searchDiaryEntries,
  quickInsertRange,
  startDiaryWriting,
} from './model';
import { useWritingInput } from './useWritingInput';
import { dismissOtherTexts, getDiaryMap, moveOtherTextIntoDiary, saveDiaryContent, useDiaryMap } from './store';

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
const MAINTAIN_VISIBLE_POSITION = { minIndexForVisible: 0 } as const;
const KEY_PROBLEM_KINDS = new Set<AiErrorKind>([
  'no_key', 'bad_key', 'no_credit', 'permission', 'model_unavailable', 'spend_limit',
]);
const keyExtractorIso = (iso: string) => iso;
/** In a browser a press on the bar would take the cursor out of the day it writes into. */
const keepFocus = (e: { preventDefault: () => void }) => { if (Platform.OS === 'web') e.preventDefault(); };
const QUICK_KEYS: readonly { kind: DiaryQuickInsertKind; text: string; label: string }[] = [
  { kind: 'arrow', text: '->', label: '화살표 넣기' },
  { kind: 'nextLineArrow', text: '줄바꿈 ->', label: '다음 줄 화살표 넣기' },
  { kind: 'bullet', text: '목록', label: '목록 기호 넣기' },
];

type DayBox = { y: number; height: number };
interface DayCellsValue {
  boxes: Map<string, () => DayBox | null>;
  moved: () => void;
}
const DayCells = createContext<DayCellsValue | null>(null);

/** The cell of one day in the feed, which knows where it stands. */
function DayCell({ item, children, style, onLayout, onFocusCapture }: Pick<ViewProps, 'children' | 'style' | 'onLayout' | 'onFocusCapture'> & { item: string }) {
  const cells = useContext(DayCells);
  const node = useRef<ViewInstance>(null);
  const box = useRef<DayBox | null>(null);
  useEffect(() => {
    if (!cells) return;
    const { boxes } = cells;
    boxes.set(item, () => {
      if (Platform.OS !== 'web') return box.current;
      // A browser tells only when a cell changes its size, not when one above moves it.
      const el = node.current as unknown as HTMLElement | null;
      return el && { y: el.offsetTop, height: el.offsetHeight };
    });
    return () => { boxes.delete(item); };
  }, [cells, item]);
  return (
    <View
      ref={node} style={style} onFocusCapture={onFocusCapture}
      onLayout={(e) => {
        const { y, height } = e.nativeEvent.layout;
        box.current = { y, height };
        onLayout?.(e);
        cells?.moved();
      }}>
      {children}
    </View>
  );
}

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

/** Leaf component so per-keystroke character count updates never re-render ThoughtDiaryView or its FlatList. */
const DiaryCharCount = memo(function DiaryCharCount({
  store,
  displayDateIso,
  storedLength,
  under,
  onTall,
}: {
  store: DraftLenStore;
  displayDateIso: string;
  storedLength: number;
  /** Below the word of the key beside it, where the bar has no room for one more thing. */
  under: boolean;
  /** Told whether the letters are too large to stand below that word. */
  onTall: (tall: boolean) => void;
}) {
  const live = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const charCount = live?.iso === displayDateIso ? live.length : storedLength;
  return (
    <Txt
      variant="caption" tone="muted" tabular numberOfLines={1} accessibilityLabel={`글자 수 ${charCount}자`}
      onLayout={(e) => onTall(e.nativeEvent.layout.height > 17)} style={under && styles.countUnder}>
      {`${charCount.toLocaleString('en-US')}자`}
    </Txt>
  );
});

/**
 * Leaf component so minute ticks only re-render the timestamp, never the diary FlatList. The one filled button of the page
 * while nobody writes, the first of the writing keys (`small`) after that.
 */
const DiaryQuickBarTimestamp = memo(function DiaryQuickBarTimestamp({
  timeZone,
  small,
  onPress,
}: {
  timeZone: string;
  small?: boolean;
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
      accessibilityLabel={`현재 시간 ${currentHHMM} 넣기`}
      onPress={onPress}
      style={({ pressed }) => [
        small ? styles.quickKey : styles.startKey,
        { backgroundColor: small ? colors.accentSoft : colors.accent, opacity: pressed ? 0.75 : 1 },
      ]}>
      {small ? null : <Icon name="clock" size={18} color={colors.onAccent} />}
      <Txt variant="smallStrong" style={{ color: small ? colors.accentText : colors.onAccent }} tabular>
        {small ? currentHHMM : `${currentHHMM} 기록 남기기`}
      </Txt>
    </Pressable>
  );
});

interface DayBlockHandle {
  flush: () => void;
  discard: () => void;
  focus: () => void;
  isFocused: () => boolean;
  input: () => TextInputInstance | null;
  getDraft: () => string;
  insertPrompt: (prompt: string) => void;
  applyReview: (content: string) => void;
  /** `held`: what was selected when the key was pressed, for an editor that had the cursor then. */
  quickInsert: (kind: DiaryQuickInsertKind, hhmm: string, held?: { start: number; end: number } | null) => void;
  selection: () => { start: number; end: number } | null;
  /** The focused editor and the bottom of its caret's line inside it, while the caret is on the last line. */
  caretLine: () => { input: TextInputInstance; bottom: number } | null;
}

export interface ThoughtDiaryActions {
  openPrompt: () => void;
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
  onRewrite: (iso: string) => void;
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
  /** An editor took or lost the cursor, or was typed in: then with the length of its text. */
  onWriting: (iso: string, length?: number) => void;
  /** True for spoken words that came after the entry was deleted. */
  tooLate: (iso: string, text: string) => boolean;
  registerHandle: (iso: string, handle: DayBlockHandle | null) => void;
  /** The text or caret of an editor changed (see `caretComfortScrollTarget`). */
  onCaretMove: () => void;
  /** Offers an AI topic while the page is empty. */
  onPrompt?: () => void;
}

function DiaryVersionsSection({
  dateIso,
  otherTexts,
  appendRef,
}: {
  dateIso: string;
  otherTexts: string[];
  appendRef: React.RefObject<((text: string) => boolean) | null>;
}) {
  const { height: windowHeight } = useWindowDimensions();
  const [versionsOpen, openVersions] = useState(false);
  const dismiss = (message: string, text?: string) => {
    const owner = claimedAccountId();
    const undo = dismissOtherTexts(dateIso, text);
    if (undo) showToast(message, { actionLabel: '실행 취소', onAction: () => { if (claimedAccountId() === owner) undo(); } });
  };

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
                            .then(() => showCopied('다른 기록을 복사했어요.'))
                            .catch(() => showToast('복사하지 못했어요.', { tone: 'error' }));
                        }}
                      />
                      <Chip
                        icon="corner-down-left"
                        label="본문에 붙이기"
                        onPress={() => {
                          const lastOne = otherTexts.length <= 1;
                          if (!moveOtherTextIntoDiary(dateIso, text, appendRef.current)) {
                            showToast('일기 본문에 다 들어가지 않아서 옮기지 않았어요. 붙이려던 글은 그대로 있어요.', { why: 'blocked' });
                            return;
                          }
                          if (lastOne) openVersions(false);
                          showToast('본문에 붙였어요.', { why: 'unseen' });
                        }}
                      />
                      <Chip
                        icon="trash-2"
                        label="삭제"
                        tone="danger"
                        onPress={() => {
                          const lastOne = otherTexts.length <= 1;
                          dismiss('다른 기록을 삭제했어요.', text);
                          if (lastOne) openVersions(false);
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
                  label="모두 삭제"
                  kind="ghost"
                  onPress={() => {
                    dismiss('다른 기록을 모두 삭제했어요.');
                    openVersions(false);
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
  const appendRef = useRef<((text: string) => boolean) | null>(null);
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
        accessibilityLabel={`${dividerLabel} 일기 수정`}
        onPress={() => {
          haptic.tap();
          onFocusDay(dateIso);
          inputRef.current?.focus();
        }}
        style={styles.dayDividerRow}>
        <View style={[styles.dayDividerLine, { backgroundColor: colors.border }]} />
        <Txt
          variant="small"
          tone={isActive ? 'accent' : 'faint'}
          tabular
          style={styles.dayDividerLabel}>
          {isToday ? '오늘' : dividerLabel}
        </Txt>
        <View style={[styles.dayDividerLine, { backgroundColor: colors.border }]} />
      </Pressable>

      {otherTexts?.length ? (
        <DiaryVersionsSection dateIso={dateIso} otherTexts={otherTexts} appendRef={appendRef} />
      ) : null}
      <DiaryEditor {...props} inputRef={inputRef} appendRef={appendRef} blockMinHeight={blockMinHeight} endRoom={endRoom} />
    </View>
  );
});

function DiaryEditor({
  dateIso, dividerLabel, isToday, isActive, storedContent, onFocusDay, onWriting, tooLate, registerHandle, onCaretMove, onPrompt, inputRef, appendRef,
  blockMinHeight, endRoom,
}: Omit<DiaryDayBlockProps, 'viewportHeight'> & {
  inputRef: React.RefObject<TextInputInstance | null>;
  appendRef: React.RefObject<((text: string) => boolean) | null>;
  blockMinHeight?: number;
  endRoom: number;
}) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const { inputProps, typedText, replaceText } = useWritingInput(storedContent);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftRef = useRef(storedContent);
  const initialText = useRef(storedContent);
  // Changes only with the first letter and the last one, so typing draws nothing extra.
  const [blank, setBlank] = useState(!storedContent);
  // An empty past page makes room for the topic button when it is opened, and keeps it until it is left.
  const [roomy, setRoomy] = useState(false);
  if (roomy ? !isActive : isActive && !storedContent) setRoomy(!roomy);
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
      : (isToday ? 180 : roomy ? 96 * Math.max(1, fontScale) : (isActive || storedContent.length > 0 ? 44 : 36)),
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
    setBlank(true);
    selectionRef.current = { start: 0, end: 0 };
    replaceText('');
    onWriting(dateIso, 0);
  }, [dateIso, onWriting, replaceText]);

  const handleChangeText = useCallback((text: string) => {
    if (tooLate(dateIso, text)) return replaceText(draftRef.current);
    draftRef.current = text;
    setBlank(!text);
    dirtyRef.current = true;
    typedText(text);
    onWriting(dateIso, text.length);
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(flush, AUTOSAVE_DELAY_MS);
  }, [dateIso, flush, onWriting, replaceText, tooLate, typedText]);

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
    const nextText = joinDiaryText(draftRef.current, text);
    if (nextText === null) return false;
    handleChangeText(nextText);
    replaceText(nextText);
    flush();
    return true;
  }, [flush, handleChangeText, replaceText]);

  useEffect(() => {
    appendRef.current = appendText;
    return () => {
      appendRef.current = null;
    };
  }, [appendRef, appendText]);

  const quickInsert = useCallback((kind: DiaryQuickInsertKind, hhmm: string, held?: { start: number; end: number } | null) => {
    const current = draftRef.current;
    const sel = quickInsertRange(current.length, held ?? (inputRef.current?.isFocused() ? selectionRef.current : null), selectionRef.current);
    const { text: nextText, cursor } = applyDiaryQuickInsert(current, sel, kind, hhmm);
    handleChangeText(nextText);
    replaceText(nextText);
    moveCaret(cursor);
  }, [handleChangeText, inputRef, moveCaret, replaceText]);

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
      setBlank(!storedContent);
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
      input: () => inputRef.current,
      getDraft: () => draftRef.current,
      insertPrompt,
      applyReview: content => {
        handleChangeText(content);
        replaceText(content);
        flush();
        moveCaret(content.length);
      },
      quickInsert,
      selection: () => selectionRef.current,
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
    ? '지금 하고 있는 일과 기분'
    : (isActive ? '이날 했던 일과 기분' : '기록 남기기');

  const input = (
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
        onWriting(dateIso);
      }}
      onBlur={() => {
        setFocused(false);
        flush();
        onWriting(dateIso);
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
      accessibilityLabel={isToday ? '관찰일기 본문' : `${dividerLabel} 일기 본문`}
      style={[
        styles.editor,
        { minHeight, paddingBottom: bottomPadding, color: colors.text },
      ]}
    />
  );
  return (
    <View>
      {input}
      {/* Lies over the empty page below the grey words, so nothing moves when the first letter takes it away. */}
      {blank && onPrompt ? (
        <View pointerEvents="box-none" style={styles.blankPrompt}>
          <Text aria-hidden accessible={false} importantForAccessibility="no" style={[styles.editor, styles.blankRoom]}>{placeholder}</Text>
          <Chip icon="feather" label="AI 주제 받기" onPress={onPrompt} style={styles.blankChip} />
        </View>
      ) : null}
    </View>
  );
}

/** A run of days without writing, as one line that opens them all. */
const FoldedDays = memo(function FoldedDays({ run, today, onOpen }: {
  run: EmptyDayRun; today: Temporal.PlainDate; onOpen: (dates: readonly string[]) => void;
}) {
  const { colors } = useTheme();
  const span = formatDaySpan(run.from, run.to, today);
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={`${span} · ${run.dates.length}일 펼치기`} aria-expanded={false}
      onPress={() => onOpen(run.dates)} style={({ pressed }) => [styles.foldedDays, pressed && { opacity: 0.6 }]}>
      <Txt variant="small" tone="muted" tabular>{span}</Txt>
      <Icon name="chevron-down" size={14} color={colors.textFaint} />
    </Pressable>
  );
});

/**
 * 관찰일기: Chronological infinite-scroll diary feed (KakaoTalk + Logseq hybrid).
 * Yesterday sits directly above today's writing space so scrolling up immediately surfaces prior context,
 * while data and FlatList virtualization stay cleanly split by date so years of notes never slow down.
 * At rest one button starts writing with the time; the other quick-insert keys (`->`, newline `->`, list) are there only
 * while somebody writes. The bar keeps its height, so nothing moves under the cursor when they come and go.
 */
export function ThoughtDiaryView({
  today,
  timeZone,
  activeDateIso,
  isViewingToday,
  jumpRequest,
  reviewDate,
  onReviewDateChange,
  onRewrite,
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
  const { dayStartHour } = usePersonalPrefs();
  const diaryMap = useDiaryMap();
  const aiKey = useAiKeyStatus();
  const [tallCount, setTallCount] = useState(false);
  const { width, fontScale } = useWindowDimensions();
  // How large the letters are really drawn.
  const [letters, setLetters] = useState(fontScale);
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
  const draggedRef = useRef(false);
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

  // Empty days are one quiet line, except those opened on this visit: an editor that had the cursor is never taken away.
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set([activeDateIso]));
  if (!opened.has(activeDateIso)) setOpened(new Set([...opened, activeDateIso]));
  const folded = useMemo(() => foldEmptyDays(streamDates, (iso) => iso >= todayIso || iso === streamBottomDateIso
    || opened.has(iso) || !!diaryMap[iso]?.content || !!diaryMap[iso]?.otherTexts?.length), [diaryMap, opened, streamBottomDateIso, streamDates, todayIso]);
  const foldedRef = useRef(folded);
  useLayoutEffect(() => { foldedRef.current = folded; }, [folded]);
  const unfoldDays = useCallback((dates: readonly string[]) => {
    haptic.tap();
    userScrolledRef.current = true;
    setOpened((prev) => new Set([...prev, ...dates]));
  }, []);

  const diaryDates = useMemo(() => calendarOpen ? diaryDatesSet(diaryMap) : undefined, [calendarOpen, diaryMap]);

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

  const focusedDay = useCallback((): string | null => {
    if (handlesRef.current.get(activeDateRef.current)?.isFocused()) return activeDateRef.current;
    for (const [iso, handle] of handlesRef.current) if (handle.isFocused()) return iso;
    return null;
  }, []);

  const [boxes] = useState(() => new Map<string, () => DayBox | null>());
  const settleDay = useCallback(() => {
    // On its way to a day that is not drawn yet the page is at that day already.
    if (!initialPositionedRef.current || pendingJumpRef.current || listHeightRef.current <= 0) return;
    const laidOut = [...boxes].flatMap(([iso, box]) => {
      const at = box();
      return at ? [{ iso, ...at }] : [];
    });
    const iso = diaryDayInView({
      boxes: laidOut, top: scrollOffsetRef.current, height: listHeightRef.current,
      cursor: focusedDay(), chosen: activeDateRef.current, folded: foldedRef.current,
    });
    if (iso) setDisplayDateIso(iso);
  }, [boxes, focusedDay]);
  const settleDayRef = useRef(settleDay);
  useLayoutEffect(() => { settleDayRef.current = settleDay; }, [settleDay]);
  const settleFrameRef = useRef<number | null>(null);
  // Many cells move at once.
  const settleDaySoon = useCallback(() => {
    if (settleFrameRef.current !== null) return;
    settleFrameRef.current = requestAnimationFrame(() => {
      settleFrameRef.current = null;
      settleDayRef.current();
    });
  }, []);
  useEffect(() => () => {
    if (settleFrameRef.current !== null) cancelAnimationFrame(settleFrameRef.current);
    settleFrameRef.current = null;
  }, []);
  const cells = useMemo(() => ({ boxes, moved: settleDaySoon }), [boxes, settleDaySoon]);

  const markInitialPositioned = useCallback(() => {
    if (initialPositionedRef.current) return;
    initialPositionedRef.current = true;
    setInitialPositioned(true);
    settleDaySoon();
  }, [settleDaySoon]);

  // What an older jump still wanted to do is over with the next one.
  const jumpCountRef = useRef(0);
  const focusAfterJump = useCallback((iso: string) => {
    const jump = jumpCountRef.current;
    setTimeout(() => {
      if (jumpCountRef.current === jump) handlesRef.current.get(iso)?.focus();
    }, 140);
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
    settleDaySoon();
  }, [ensureCaretComfort, settleDaySoon]);

  const registerHandle = useCallback((iso: string, handle: DayBlockHandle | null) => {
    if (handle) handlesRef.current.set(iso, handle);
    else handlesRef.current.delete(iso);
  }, []);

  // The writing keys follow the cursor, not the keyboard: with a hardware keyboard no other one ever opens. They also go
  // when the keyboard is put away, and are back with the next letter. The wait is for the cursor on its way from one day,
  // or from a key of the bar, to the next.
  const [writing, setWriting] = useState(false);
  const writingRef = useRef(false);
  useLayoutEffect(() => { writingRef.current = writing; }, [writing]);
  const [draftLenStore] = useState(createDraftLenStore);
  const writingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const writingBarRef = useRef(false);
  const settleWriting = useCallback(() => {
    if (writingTimerRef.current !== null) clearTimeout(writingTimerRef.current);
    writingTimerRef.current = null;
    const focused = [...handlesRef.current.values()].some((handle) => handle.isFocused());
    if (focused) return setWriting(true);
    writingTimerRef.current = setTimeout(() => {
      writingTimerRef.current = null;
      setWriting(writingBarRef.current || [...handlesRef.current.values()].some((handle) => handle.isFocused()));
    }, 200);
  }, []);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', settleWriting);
    const hidden = Keyboard.addListener('keyboardDidHide', () => setWriting(false));
    return () => {
      shown.remove();
      hidden.remove();
      if (writingTimerRef.current !== null) clearTimeout(writingTimerRef.current);
    };
  }, [settleWriting]);

  const handleWriting = useCallback((iso: string, length?: number) => {
    if (length !== undefined) {
      draftLenStore.set(iso, length);
      // The next letter of somebody who writes already changes nothing else.
      if (writingRef.current && writingTimerRef.current === null) return;
    }
    settleWriting();
  }, [draftLenStore, settleWriting]);

  const flushAllBlocks = useCallback(() => {
    for (const handle of handlesRef.current.values()) {
      handle.flush();
    }
  }, []);

  // Into the day the screen shows, also while the cursor is still in another one.
  const speech = useVoice(() => handlesRef.current.get(displayDateIso)?.input() ?? null, {
    of: displayDateIso, max: MAX_DIARY_CHARS, tidy: useDictationTidy(),
  });
  const speechRef = useRef(speech);
  useLayoutEffect(() => { speechRef.current = speech; }, [speech]);
  const tooLate = useCallback((iso: string, text: string) => iso === speechRef.current.of && !!voice?.typed(speechRef.current, text), []);

  const discardBlock = useCallback((dateIso?: string) => {
    const target = dateIso ?? displayDateRef.current;
    if (target === speech.of) voice?.drop(speech);
    handlesRef.current.get(target)?.discard();
  }, [speech]);

  const loadOlderDays = useCallback(() => {
    if (loadingOlderRef.current || loadedDays >= MAX_STREAM_DAYS) return;
    loadingOlderRef.current = true;
    if (Platform.OS === 'web') {
      webPrependPrevHeightRef.current = contentHeightRef.current;
    }
    setLoadedDays(olderDaysToShow(streamBottomDate, loadedDays, Object.keys(getDiaryMap()), PAGE_SIZE, MAX_INLINE_EXPAND_DAYS, MAX_STREAM_DAYS));
    setTimeout(() => {
      loadingOlderRef.current = false;
      // Days that joined a folded line added no height: the next letter must not be taken for them.
      webPrependPrevHeightRef.current = null;
    }, 350);
  }, [loadedDays, streamBottomDate]);

  const jumpToDate = useCallback((iso: string, shouldFocus: boolean) => {
    const plan = planDiaryDateJump(iso, today, streamBottomIso, loadedDays, STREAM_BOUNDS);
    if (!plan) return;
    jumpCountRef.current += 1;
    flushAllBlocks();
    userScrolledRef.current = true;
    activeDateRef.current = iso;
    setDisplayDateIso(iso);
    onSelectDate(iso);

    const sameWindow = plan.streamBottomIso === streamBottomIso && plan.loadedDays === loadedDays;
    const listReady = listHeightRef.current > 0 && Boolean(listRef.current);

    // A day inside a folded line has to be drawn before it can be scrolled to.
    if (sameWindow && listReady && !foldedRef.current.has(iso)) {
      const idx = streamDatesRef.current.indexOf(iso);
      if (idx >= 0) {
        pendingJumpRef.current = null;
        pendingBottomSyncRef.current = false;
        if (plan.toEnd || idx === streamDatesRef.current.length - 1) scrollToBottomExact(true);
        else scrollToStreamIndex(idx, iso, true);
        if (shouldFocus) focusAfterJump(iso);
        return;
      }
    }

    pendingJumpRef.current = { iso, focus: shouldFocus, toEnd: plan.toEnd, animated: initialPositionedRef.current };
    pendingBottomSyncRef.current = plan.toEnd;
    if (plan.streamBottomIso !== streamBottomIso) setStreamBottomIso(plan.streamBottomIso);
    if (plan.loadedDays !== loadedDays) setLoadedDays(plan.loadedDays);
  }, [flushAllBlocks, focusAfterJump, listRef, loadedDays, onSelectDate, scrollToBottomExact, scrollToStreamIndex, streamBottomIso, today]);

  const handleReturnTodayPress = useCallback(() => {
    haptic.tap();
    jumpCountRef.current += 1;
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
    if (idx < 0 || folded.has(pending.iso)) return;
    const animated = pending.animated ?? true;
    const timer = setTimeout(() => {
      if (pendingJumpRef.current !== pending) return;
      pendingJumpRef.current = null;
      if (pending.toEnd || idx === streamDates.length - 1) {
        pendingBottomSyncRef.current = false;
        scrollToBottomExact(animated);
      } else {
        scrollToStreamIndex(idx, pending.iso, animated);
      }
      markInitialPositioned();
      // Where nothing has to scroll no event comes.
      settleDaySoon();
      if (pending.focus) focusAfterJump(pending.iso);
    }, 80);
    return () => clearTimeout(timer);
  }, [focusAfterJump, folded, listHeight, markInitialPositioned, scrollToBottomExact, scrollToStreamIndex, settleDaySoon, streamDates]);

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
    settleDaySoon();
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
  }, [listRef, markInitialPositioned, scrollToBottomExact, settleDaySoon, streamBottomIso]);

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
    // A page with little above today is always near its top: there a finger has to bring it all the way up.
    const wantsOlder = hasScrollableOverflow ? hasReachedBottomRef.current && y < TOP_LOAD_THRESHOLD_PX : draggedRef.current && y < 1;
    if (Date.now() >= suppressTopLoadUntilRef.current && wantsOlder) {
      draggedRef.current = false;
      userScrolledRef.current = true;
      loadOlderDays();
    }
    settleDay();
  }, [loadOlderDays, markInitialPositioned, settleDay]);

  // The last place of a scroll can fall between two of its events.
  const handleScrollEnd = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollOffsetRef.current = event.nativeEvent.contentOffset.y;
    settleDay();
  }, [settleDay]);

  const handleScrollBeginDrag = useCallback(() => {
    draggedRef.current = true;
    userScrolledRef.current = true;
    comfortScrollRef.current = null;
    pendingBottomSyncRef.current = false;
    suppressTopLoadUntilRef.current = 0;
    markInitialPositioned();
  }, [markInitialPositioned]);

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
    const jump = jumpCountRef.current;
    scrollRetryTimerRef.current = setTimeout(() => {
      scrollRetryTimerRef.current = null;
      if (jumpCountRef.current !== jump) return markInitialPositioned();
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

  /** 기록 남기기 and the writing keys go where the cursor is, also when that day was scrolled out of view. */
  const resolveTargetDateIso = useCallback((): string => focusedDay() ?? displayDateRef.current, [focusedDay]);

  /** Somewhere near: the letters before `at` tell about how far down in its day the cursor is. */
  const showCursor = useCallback((iso: string, at: number, length: number) => {
    const box = boxes.get(iso)?.();
    if (!box) return;
    jumpCountRef.current += 1;
    userScrolledRef.current = true;
    suppressTopLoadUntilRef.current = Date.now() + 650;
    const y = box.y + box.height * (length > 0 ? at / length : 0) - listHeightRef.current / 3;
    listRef.current?.scrollToOffset({ offset: Math.max(0, y), animated: true });
  }, [boxes, listRef]);

  const insertInto = useCallback((targetIso: string, kind: DiaryQuickInsertKind, held?: { start: number; end: number } | null) => {
    haptic.tap();
    const currentHHMM = formatCurrentHHMM(Temporal.Now.instant(), timeZone);
    const outOfView = displayDateRef.current !== targetIso;
    if (targetIso !== activeDateRef.current) {
      activeDateRef.current = targetIso;
      setDisplayDateIso(targetIso);
      onSelectDate(targetIso);
    }
    const mounted = handlesRef.current.get(targetIso);
    if (mounted) {
      // The editor's caret and height change follow, and the comfort scroll keeps the insertion in view.
      mounted.quickInsert(kind, currentHHMM, held);
      if (outOfView) showCursor(targetIso, mounted.selection()?.end ?? 0, mounted.getDraft().length);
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
  }, [jumpToDate, onSelectDate, showCursor, timeZone]);

  const handleQuickInsert = useCallback((kind: DiaryQuickInsertKind) => insertInto(resolveTargetDateIso(), kind), [insertInto, resolveTargetDateIso]);

  const handleTimestampInsert = useCallback(() => {
    handleQuickInsert('timestamp');
  }, [handleQuickInsert]);

  const handleStartWriting = useCallback(() => startDiaryWriting({
    day: resolveTargetDateIso,
    box: (iso) => {
      const handle = handlesRef.current.get(iso);
      return handle && { isFocused: handle.isFocused, selection: handle.selection, blur: () => handle.input()?.blur() };
    },
    keyboardAway: Platform.OS !== 'web' && !Keyboard.isVisible(),
    write: (iso, held) => insertInto(iso, 'timestamp', held),
  }), [insertInto, resolveTargetDateIso]);

  const handleDismissKeyboard = useCallback(() => {
    haptic.tap();
    Keyboard.dismiss();
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      (document.activeElement as HTMLElement | null)?.blur?.();
    }
  }, []);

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

  // Expose actions to parent screen (header menu copy/delete, tab re-tap, keyboard shortcut `t`).
  useEffect(() => {
    actionsRef.current = {
      quickInsert: handleQuickInsert,
      openPrompt: handleOpenPrompt,
      flush: flushAllBlocks,
      discard: discardBlock,
      scrollToDate: (iso: string) => {
        if (iso === todayIso) {
          jumpCountRef.current += 1;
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
  }, [actionsRef, handleOpenPrompt, handleQuickInsert, discardBlock, flushAllBlocks, jumpToDate, scrollToBottomExact, streamBottomIso, todayIso]);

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
    const targetIso = displayDateRef.current;
    const mounted = handlesRef.current.get(targetIso);
    setPromptVisible(false);
    if (mounted) {
      activeDateRef.current = targetIso;
      setDisplayDateIso(targetIso);
      onSelectDate(targetIso);
      mounted.insertPrompt(activePrompt);
    } else {
      const existing = getDiaryMap()[targetIso]?.content ?? '';
      saveDiaryContent(targetIso, insertPromptIntoContent(existing, activePrompt), activePrompt);
      jumpToDate(targetIso, true);
    }
  }, [activePrompt, jumpToDate, onSelectDate]);

  const handleOpenReview = () => {
    haptic.tap();
    const iso = displayDateRef.current;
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
      showToast(result.status === 'empty' ? '이미 일기에 있는 내용이에요.' : '일기 최대 글자 수를 넘어요. 항목을 줄여 주세요.', { why: 'blocked' });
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

  const openPromptForPage = useCallback(() => actionsRef.current?.openPrompt(), [actionsRef]);
  const renderDayItem = useCallback(({ item: dateIso }: { item: string }) => {
    const run = folded.get(dateIso);
    if (run === null) return null;
    if (run) return <FoldedDays run={run} today={today} onOpen={unfoldDays} />;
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
        onWriting={handleWriting}
        tooLate={tooLate}
        registerHandle={registerHandle}
        onCaretMove={ensureCaretComfort}
        onPrompt={dateIso === activeDateIso && !promptVisible ? openPromptForPage : undefined}
      />
    );
  }, [activeDateIso, openPromptForPage, promptVisible, diaryMap, ensureCaretComfort, folded, handleFocusDay, handleWriting, listHeight, registerHandle, streamBottomDateIso, today, todayIso, tooLate, unfoldDays]);

  const headerDate = useMemo(() => parsePlainDate(displayDateIso) ?? today, [displayDateIso, today]);
  const dateStamp = formatDiaryDay(headerDate, today);
  const isAtToday = isViewingToday && displayDateIso === todayIso && streamBottomIso === null;
  // One line, or always two where the letters leave no room: a height that came and went with the date would move the
  // days, and with them the date.
  const topBelow = width / letters < 312;
  const noKeyNeedsNotice = promptVisible && aiKey.ready && !aiKey.hasKey && promptBatch.length === 0 && promptState.status !== 'loading';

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
    <ScreenKeyboardAvoid>
      {/* The day at the left, the one thing to do with a whole day at the right. 검색 and AI랑 읽기 are in ⋯. */}
      <View style={[styles.paperTopRow, topBelow && styles.paperTopWraps]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${dateStamp} 날짜 선택`}
          onPress={() => {
            haptic.tap();
            onCalendarOpenChange(true);
          }}
          style={({ pressed }) => [styles.topKey, styles.dateKey, pressed && { opacity: 0.6 }]}>
          <Txt variant="bodyStrong" tabular numberOfLines={1} style={styles.dateWords} onLayout={(e) => setLetters(e.nativeEvent.layout.height / type.bodyStrong.lineHeight)}>
            {formatDiaryDay(headerDate, today, headerDate.year === today.year)}
          </Txt>
          <Icon name="chevron-down" size={16} color={colors.textMuted} />
        </Pressable>
        <View style={[styles.topActions, topBelow && styles.topActionsBelow]}>
        {!isAtToday ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="오늘 일기로 돌아가기"
            onPress={handleReturnTodayPress}
            style={({ pressed }) => [styles.topKey, pressed && { opacity: 0.6 }]}>
            <Txt variant="smallStrong" tone="accent">오늘</Txt>
          </Pressable>
        ) : null}
        {displayDateIso <= todayIso ? (
          <Pressable
            accessibilityRole="button" accessibilityLabel="하루 돌아보기"
            onPress={handleOpenReview}
            style={({ pressed }) => [styles.topKey, styles.reviewKey, pressed && { opacity: 0.6 }]}>
            {topBelow || width / letters >= 340 ? <Icon name="sun" size={16} color={colors.accentText} /> : null}
            <Txt variant="smallStrong" tone="accent">하루 돌아보기</Txt>
          </Pressable>
        ) : null}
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
                  <Txt variant="small" tone="muted" style={{ flex: 1 }}>생각할 주제를 고르고 있어요.</Txt>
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
                      <Chip label="에일리 설정" icon="key" onPress={() => router.push(AI_ROUTES.key)} />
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
                    <Txt variant="smallStrong" style={{ flex: 1 }}>AI 연결 키가 필요해요.</Txt>
                    <IconButton
                      name="x" label="주제 닫기" size={16} color={colors.textFaint}
                      onPress={() => setPromptVisible(false)}
                      style={styles.closeTiny} />
                  </View>
                  <View style={styles.promptActionRow}>
                    <Chip label="에일리 설정" icon="key" onPress={() => router.push(AI_ROUTES.key)} />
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
          <DayCells.Provider value={cells}>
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
            onScrollEndDrag={handleScrollEnd}
            onMomentumScrollEnd={handleScrollEnd}
            CellRendererComponent={DayCell}
            onScrollToIndexFailed={handleScrollToIndexFailed}
          />
          </DayCells.Provider>
        ) : null}
      </View>

      {/* Slim one-tap writing toolbar anchored cleanly above the keyboard */}
      <VoiceStrip target={speech} style={styles.voiceStrip}><DictationTidySwitch /></VoiceStrip>
      <View
        onPointerDown={keepFocus}
        onFocus={() => {
          writingBarRef.current = writing;
          settleWriting();
        }}
        onBlur={() => {
          writingBarRef.current = false;
          settleWriting();
        }}
        style={[styles.quickBar, { borderTopColor: colors.border, backgroundColor: colors.background }]}>
        {writing ? (
          <ScrollView
            key="keys" horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always"
            style={styles.quickKeysBox} contentContainerStyle={styles.quickKeys}>
            <DiaryQuickBarTimestamp small timeZone={timeZone} onPress={handleTimestampInsert} />
            {QUICK_KEYS.map(({ kind, text, label }) => (
              <Pressable
                key={kind}
                accessibilityRole="button"
                accessibilityLabel={label}
                onPress={() => handleQuickInsert(kind)}
                style={({ pressed }) => [
                  styles.quickKey,
                  { backgroundColor: colors.surfaceMuted, opacity: pressed ? 0.65 : 1 },
                ]}>
                <Txt variant="smallStrong" tabular>{text}</Txt>
              </Pressable>
            ))}
          </ScrollView>
        ) : <DiaryQuickBarTimestamp key="start" timeZone={timeZone} onPress={handleStartWriting} />}
        <VoiceButton key="voice" target={speech} disabled={folded.has(displayDateIso)} />
        {writing ? (
          <View key="down" style={tallCount && styles.downBeside}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="키보드 내리기"
              onPress={handleDismissKeyboard}
              style={({ pressed }) => [styles.quickKey, !tallCount && styles.downKey, { flexGrow: 0, opacity: pressed ? 0.6 : 1 }]}>
              <Txt variant="smallStrong" tone="muted">내리기</Txt>
            </Pressable>
            <DiaryCharCount
              store={draftLenStore} displayDateIso={displayDateIso} under={!tallCount} onTall={setTallCount}
              storedLength={diaryMap[displayDateIso]?.content.length ?? 0} />
          </View>
        ) : null}
      </View>

      <Sheet visible={!!reviewDate} onClose={() => onReviewDateChange(null)}
        title={reviewDate ? formatDiaryDividerDate(Temporal.PlainDate.from(reviewDate), today) + ' 돌아보기' : undefined}>
        {reviewDate ? (
          <DayReview key={reviewDate} date={reviewDate} today={today} timeZone={timeZone} dayStartHour={dayStartHour}
            onRewrite={() => onRewrite(reviewDate)} onAppend={handleAppendReview} onCancel={() => onReviewDateChange(null)} />
        ) : null}
      </Sheet>

      <DiaryCalendarSheet visible={calendarOpen} onClose={() => onCalendarOpenChange(false)}
        selected={headerDate} today={today} dots={diaryDates} dotLabel="일기 있음" onSelect={handlePickDate}
        onToday={isAtToday ? undefined : () => { onCalendarOpenChange(false); handleReturnTodayPress(); }} />
      <DiarySearchSheet visible={searchOpen} onClose={() => onSearchOpenChange(false)} kind="일기" today={today}
        search={query => searchDiaryEntries(diaryMap, query)}
        onSelect={iso => { onSearchOpenChange(false); jumpToDate(iso, false); }} />
    </ScreenKeyboardAvoid>
  );
}

const styles = StyleSheet.create({
  paperTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: space.md,
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
  },
  paperTopWraps: { flexWrap: 'wrap' },
  dateKey: { flexShrink: 1 },
  dateWords: { flexShrink: 1 },
  topActions: { flexDirection: 'row', alignItems: 'center', columnGap: space.md, flexGrow: 1, minHeight: 44 },
  topActionsBelow: { flexBasis: '100%' },
  topKey: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, minWidth: 44 },
  reviewKey: { marginLeft: 'auto' },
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
  blankPrompt: { position: 'absolute', top: 0, left: 0, right: 0 },
  blankRoom: { opacity: 0, pointerEvents: 'none' },
  blankChip: { alignSelf: 'flex-start', marginTop: space.sm, minHeight: 44 },
  voiceStrip: { marginHorizontal: space.sm, marginBottom: space.xs },
  quickBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.sm,
    paddingVertical: 4,
    // The filled button, its padding and the line above: the same with the smaller keys in it.
    minHeight: 57,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  quickKeysBox: { flex: 1 },
  quickKeys: { flexGrow: 1, alignItems: 'center', gap: 6 },
  quickKey: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.sm,
    minWidth: 44,
    height: 44,
    borderRadius: radius.md,
  },
  // The count stands in the key, below its word, so the bar gives no width away for it.
  downKey: { paddingBottom: 14 },
  countUnder: { position: 'absolute', left: 0, right: 0, bottom: 4, textAlign: 'center', pointerEvents: 'none' },
  downBeside: { flexDirection: 'row-reverse', alignItems: 'center' },
  startKey: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    height: 48,
    borderRadius: radius.pill,
  },
  foldedDays: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 48 },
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
