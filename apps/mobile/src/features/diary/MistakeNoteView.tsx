import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  TextInput,
  type TextInputInstance,
  useWindowDimensions,
  View,
} from 'react-native';

import { useBoxDraft } from './boxDrafts';
import { dropEditDrafts, useEditDraft } from './editDrafts';
import { EDIT_RESUMED } from './editDraftsModel';
import { useWritingInput } from './useWritingInput';
import { AiIcon } from '@/components/AiIcon';
import { Checkbox } from '@/components/Checkbox';
import { ConfirmSheet } from '@/components/ConfirmSheet';
import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { Button, Chip, Divider, Icon, IconButton, Row, Sheet, Txt } from '@/components/ui';
import { claimedAccountId, queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { nextPosition, useTaskActions } from '@/data/tasks';
import { ErrorDetail, UsageLine } from '@/features/ai/components';
import { AI_ERROR_TEXT, type AiErrorKind } from '@/features/ai/errors';
import { useAiKeyStatus } from '@/features/ai/keyStore';
import { AI_ROUTES } from '@/features/ai/routes';
import { DraftsUnread } from '@/features/insights/DraftsUnread';
import { addInsight, removeInsight } from '@/features/insights/store';
import { useAddShortcut, useScreenFocused, useSubmitShortcut } from '@/features/keyboard';
import { onBack } from '@/lib/back';
import { deviceTimeZone, instantFor, Temporal } from '@/lib/dates';
import { VoiceButton, VoiceStrip } from '@/features/voice/VoiceInput';
import { stillListening, useVoice, useVoiceBusy, voice } from '@/features/voice/useVoice';
import { haptic } from '@/lib/haptics';
import { sayDone } from '@/lib/say';
import type { Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { fontFamily, radius, space, type, useTheme } from '@/theme';

import {
  appendWrittenPlans,
  buildReviewWeekOptions,
  collectWrittenPlansForMemo,
  formatDiaryDay,
  formatReviewWeekRange,
  formatSaturdayTitle,
  isSaturday,
  latestUnfinishedReview,
  MAX_COMMITMENT_CHARS,
  MAX_FIX_PLAN_CHARS,
  MAX_MISTAKE_RAW_CHARS,
  type MistakeEntry,
  mistakesForWeek,
  mistakeTask,
  needsSonnetOrganization,
  parsePlainDate,
  shiftReviewWeek,
  weekReviewProgress,
  weekSaturdayFor,
} from './model';
import {
  cancelMemoOrganization,
  cancelWeekOrganization,
  clearMemoOrganizerError,
  clearWeekOrganizerError,
  organizeMistakeMemoWithSonnet,
  organizeWeekWithSonnet,
  scheduleWeekOrganization,
  useMemoOrganizerStatus,
  useWeekOrganizerStatus,
} from './sonnetOrganizer';
import {
  createMistake,
  saveOpenedMistake,
  getMistakeStore,
  getWeeklyMemo,
  removeMistake,
  autoSaveMistakeField,
  mistakeFieldSplit,
  saveMistakeTask,
  saveWeeklyMemo,
  toggleMistakeDone,
  useLegacyMemo,
  useLegacyMemoCopies,
  useMistakeStore,
  weeklyMemos,
} from './store';
import { earlierMemos, type WeeklyMemos } from './weeklyMemo';

const AUTOSAVE_MS = 300;
const AUTO_ORGANIZE_DEBOUNCE_MS = 2500;
const KEY_PROBLEM_KINDS = new Set<AiErrorKind>([
  'no_key', 'bad_key', 'no_credit', 'permission', 'model_unavailable', 'spend_limit',
]);

export interface MistakeNoteViewProps {
  today: Temporal.PlainDate;
  weekSaturdayIso: string;
  onChangeWeekSaturday: (iso: string) => void;
  scrollRef: React.RefObject<ScrollViewInstance | null>;
  flushAllRef: React.RefObject<(() => void) | null>;
  /** What a search result opened: an entry of this week, its 'memo' or its 'promise'. */
  entryId?: string;
}

/**
 * Auto-saving field for Saturday fix plans, free memo, and weekly Carnegie commitment.
 * Renders plain `<Text>` inside a `<Pressable>` at rest so long text never lets Android's `ReactEditText`
 * block the outer `ScrollView` or pop up the keyboard on scroll release; a deliberate tap enters edit mode
 * with a bounded scrollable `TextInput` and exits back to read mode on blur or keyboard dismiss.
 */
function AutoSaveField({
  value,
  placeholder,
  accessibilityLabel,
  maxLength,
  leadingIcon,
  autoFocus,
  maxEditHeight,
  disabled,
  editing: controlledEditing,
  onEditingChange,
  onSave,
  findOwn,
  registerFlusher,
}: {
  value: string;
  placeholder: string;
  accessibilityLabel: string;
  maxLength?: number;
  leadingIcon?: 'corner-down-right' | 'compass';
  autoFocus?: boolean;
  maxEditHeight?: number;
  disabled?: boolean;
  editing?: boolean;
  onEditingChange?: (editing: boolean) => void;
  /** `own`: the entry this text got for want of room beside another device's. Returns it, and what the field holds now. */
  onSave: (next: string, expected: string, own?: string) => { stored?: string; own?: string };
  /** That entry, when a sync made it. */
  findOwn?: (text: string) => string | undefined;
  registerFlusher: (fn: () => void) => () => void;
}) {
  const { colors } = useTheme();
  const { inputProps, typedText, replaceText } = useWritingInput(value);
  const inputRef = useRef<TextInputInstance>(null);
  const draftRef = useRef(value);
  const baseRef = useRef(value);
  const dirtyRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSaveRef = useRef(onSave);
  const findOwnRef = useRef(findOwn);
  const ownRef = useRef<string | undefined>(undefined);
  const [shownText, setShownText] = useState(value);
  const [internalEditing, setInternalEditing] = useState(Boolean(autoFocus));
  const isEditing = !disabled && (controlledEditing ?? internalEditing);
  const prevEditingRef = useRef(isEditing);
  const hadKeyboardRef = useRef(false);
  const enteredEditAtRef = useRef(0);

  const isEditingRef = useRef(isEditing);

  useEffect(() => {
    onSaveRef.current = onSave;
    findOwnRef.current = findOwn;
    isEditingRef.current = isEditing;
  });

  const setEditing = useCallback((next: boolean) => {
    if (onEditingChange) onEditingChange(next);
    else setInternalEditing(next);
  }, [onEditingChange]);

  /** Shows the stored text. One with an entry of its own stays in the box while it is typed, and is saved there. */
  const adopt = useCallback((stored: string) => {
    const own = ownRef.current;
    if (own !== undefined) {
      if (isEditingRef.current) return;
      ownRef.current = undefined;
      if (getMistakeStore().entries.some(entry => entry.id === own)) showToast('작성한 글을 실수노트에 따로 저장했어요.', { why: 'unseen' });
    }
    if (stored === draftRef.current) return;
    baseRef.current = stored;
    draftRef.current = stored;
    replaceText(stored);
    setShownText(stored);
  }, [replaceText]);

  const flush = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    setShownText(draftRef.current);
    const saved = onSaveRef.current(draftRef.current, baseRef.current, ownRef.current);
    baseRef.current = draftRef.current;
    ownRef.current = saved.own;
    if (saved.stored !== undefined) adopt(saved.stored);
  }, [adopt]);

  const finishEditing = useCallback(() => {
    flush();
    replaceText(draftRef.current);
    setShownText(draftRef.current);
    setEditing(false);
  }, [flush, replaceText, setEditing]);

  // With the keyboard already gone (or a hardware one) Back finishes the field, saving first, before it may close the app.
  const finishRef = useRef(finishEditing);
  useEffect(() => { finishRef.current = finishEditing; });
  useFocusEffect(useCallback(() => {
    if (!isEditing) return;
    return onBack(() => {
      inputRef.current?.blur();
      finishRef.current();
      return true;
    });
  }, [isEditing]));

  useEffect(() => {
    // Remembered from here on: another device may change that entry too.
    ownRef.current ??= findOwnRef.current?.(baseRef.current);
    if (!dirtyRef.current) adopt(value);
  }, [value, isEditing, adopt]);

  useEffect(() => {
    if (prevEditingRef.current && !isEditing) {
      flush();
      replaceText(draftRef.current);
      setShownText(draftRef.current);
    }
    prevEditingRef.current = isEditing;
  }, [flush, isEditing, replaceText]);

  useEffect(() => {
    if (!isEditing || Platform.OS === 'web') return;
    enteredEditAtRef.current = Date.now();
    hadKeyboardRef.current = Keyboard.isVisible();
    const showSub = Keyboard.addListener('keyboardDidShow', () => {
      hadKeyboardRef.current = true;
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      if (hadKeyboardRef.current && Date.now() - enteredEditAtRef.current > 250) {
        inputRef.current?.blur();
        finishEditing();
      }
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [finishEditing, isEditing]);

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
    timerRef.current = setTimeout(flush, AUTOSAVE_MS);
  };

  if (!isEditing) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled: Boolean(disabled) }}
        disabled={disabled}
        onPress={() => {
          replaceText(draftRef.current);
          setEditing(true);
        }}
        style={({ pressed }) => [
          styles.fixBox,
          {
            backgroundColor: colors.surfaceMuted,
            borderColor: colors.surfaceMuted,
            opacity: disabled ? 0.65 : pressed ? 0.92 : 1,
          },
        ]}>
        {leadingIcon ? (
          <View style={styles.fixIconWrap}>
            <Icon name={leadingIcon} size={14} color={colors.textFaint} />
          </View>
        ) : null}
        <Text
          style={[
            styles.fixInput,
            { color: shownText ? colors.text : colors.textFaint },
          ]}>
          {shownText || placeholder}
        </Text>
      </Pressable>
    );
  }

  return (
    <View style={[styles.fixBox, { backgroundColor: colors.surfaceMuted, borderColor: colors.accent }]}>
      {leadingIcon ? (
        <View style={styles.fixIconWrap}>
          <Icon name={leadingIcon} size={14} color={colors.textFaint} />
        </View>
      ) : null}
      <TextInput
        ref={inputRef}
        {...inputProps}
        maxLength={maxLength}
        onChangeText={handleChange}
        onBlur={finishEditing}
        autoFocus
        multiline
        scrollEnabled={Boolean(maxEditHeight)}
        textAlignVertical="top"
        placeholder={placeholder}
        placeholderTextColor={colors.textFaint}
        accessibilityLabel={accessibilityLabel}
        style={[
          styles.fixInput,
          maxEditHeight ? { maxHeight: maxEditHeight } : null,
          { color: colors.text },
        ]}
      />
    </View>
  );
}

function MemoHistory({ map, week, today, onJump }: {
  map: WeeklyMemos;
  week: string;
  today: Temporal.PlainDate;
  onJump: (week: string) => void;
}) {
  const { colors } = useTheme();
  const legacy = useLegacyMemo();
  const copies = useLegacyMemoCopies();
  const { weeks, previous, count } = useMemo(
    () => earlierMemos(map, week, legacy, copies), [map, week, legacy, copies],
  );
  const [open, setOpen] = useState(false);
  if (!count) return null;

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`지난 메모 ${count}개`}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(value => !value)}
        style={({ pressed }) => [styles.historyRow, pressed && { opacity: 0.65 }]}>
        <Txt variant="smallStrong" tone="muted">지난 메모</Txt>
        <Txt variant="meta" tone="faint" tabular>{count}</Txt>
        <View style={{ flex: 1 }} />
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textMuted} />
      </Pressable>
      {open ? (
        <View style={{ gap: space.md }}>
          {weeks.map(date => {
            const title = formatSaturdayTitle(Temporal.PlainDate.from(date), today);
            const entry = map[date];
            return (
              <View key={date}>
                <Divider />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${title} 메모`}
                  onPress={() => onJump(date)}
                  style={({ pressed }) => [styles.historyRow, pressed && { opacity: 0.65 }]}>
                  <Txt variant="smallStrong" tone="accent" tabular>{title}</Txt>
                  <Icon name="chevron-right" size={14} color={colors.accentText} />
                </Pressable>
                {entry.content.trim() ? <Txt selectable variant="small">{entry.content}</Txt> : null}
                <MemoCopies texts={entry.otherTexts} />
              </View>
            );
          })}
          {previous.length ? (
            <View>
              <Divider />
              <View style={styles.historyRow}>
                <Txt variant="smallStrong" tone="muted">이전 메모</Txt>
              </View>
              <Txt selectable variant="small">{previous[0]}</Txt>
              <MemoCopies texts={previous.slice(1)} />
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function MemoCopies({ texts }: { texts?: string[] }) {
  return texts?.map((text, i) => text.trim() ? (
    <View key={i} style={{ gap: space.xs, marginTop: space.sm }}>
      <Txt variant="caption" tone="muted">다른 기록</Txt>
      <Txt selectable variant="small">{text}</Txt>
    </View>
  ) : null);
}

function MistakeTitle({ entry, num }: { entry: MistakeEntry; num: number }) {
  const { colors } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const [previewHeight, setPreviewHeight] = useState(0);
  const [threeLineHeight, setThreeLineHeight] = useState(0);
  const canExpand = expanded || (previewHeight > 0 && threeLineHeight > previewHeight);
  const color = entry.reviewed ? colors.textFaint : entry.aiRepeated ? colors.danger : colors.accentText;
  const title = (
    <>
      <Text style={[styles.orderPrefix, { color }]}>{`${num}. `}</Text>
      {entry.aiSummary ?? entry.rawText}
    </>
  );
  const style = [styles.entrySummary, entry.reviewed && styles.reviewedText];
  const tone = entry.reviewed ? 'muted' : 'default';
  if (!entry.aiSummary) return <Txt tone={tone} style={[style, { flex: 1 }]}>{title}</Txt>;

  // Compare actual wrapping at the current width and font scale, including on web.
  const text = (
    <View style={{ flex: 1 }}>
      <Txt tone={tone} style={style} numberOfLines={expanded ? undefined : 2}
        onLayout={expanded ? undefined : e => setPreviewHeight(e.nativeEvent.layout.height)}>
        {title}
      </Txt>
      {!expanded ? (
        <Txt aria-hidden pointerEvents="none" numberOfLines={3} style={[style, styles.summaryMeasure]}
          onLayout={e => setThreeLineHeight(e.nativeEvent.layout.height)}>
          {title}
        </Txt>
      ) : null}
    </View>
  );
  if (!canExpand) return text;
  return (
    <Pressable accessibilityRole="button"
      accessibilityLabel={`${num}번 실수 요약 ${expanded ? '접기' : '펼치기'}, ${entry.aiSummary}`}
      accessibilityState={{ expanded }}
      onPress={() => setExpanded(open => !open)}
      style={styles.summaryToggle}>
      {text}
      <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textMuted} />
    </Pressable>
  );
}

function errorMessageFor(kind: AiErrorKind): string {
  if (kind === 'model_unavailable') {
    return '지금 AI 연결 키로는 정리에 쓰는 AI 모델을 사용할 수 없어요.';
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
  entryId,
}: MistakeNoteViewProps) {
  const { colors } = useTheme();
  const { height: windowHeight } = useWindowDimensions();
  const store = useMistakeStore();
  const memos = weeklyMemos.useValue();
  const aiKey = useAiKeyStatus();
  const taskActions = useTaskActions();

  const currentSaturday = useMemo(() => weekSaturdayFor(today), [today]);
  const currentSaturdayIso = currentSaturday.toString();
  const selectedSaturday = useMemo(
    () => parsePlainDate(weekSaturdayIso) ?? currentSaturday,
    [weekSaturdayIso, currentSaturday],
  );
  const selectedSaturdayIso = selectedSaturday.toString();
  const isCurrentWeek = selectedSaturdayIso === currentSaturdayIso;
  const memo = memos[selectedSaturdayIso]?.content ?? '';
  const memoTitle = isCurrentWeek ? '이번 주 메모' : '선택한 주 메모';
  const isPastWeek = Temporal.PlainDate.compare(selectedSaturday, currentSaturday) < 0;
  const isReviewDay = isSaturday(today) && isCurrentWeek;
  const reviewFocusMode = isReviewDay || isPastWeek;

  const weekEntries = useMemo(
    () => mistakesForWeek(store, selectedSaturdayIso),
    [store, selectedSaturdayIso],
  );
  const reviewMeta = store.reviews[selectedSaturdayIso];
  const progress = useMemo(() => weekReviewProgress(weekEntries), [weekEntries]);
  const repeatedCount = useMemo(() => weekEntries.filter((entry) => entry.aiRepeated).length, [weekEntries]);
  const organizer = useWeekOrganizerStatus(selectedSaturdayIso);
  const memoOrganizer = useMemoOrganizerStatus(selectedSaturdayIso);
  const needsOrganize = useMemo(() => needsSonnetOrganization(weekEntries), [weekEntries]);
  const transferablePlanCount = useMemo(
    () => appendWrittenPlans(memo, weekEntries).added,
    [memo, weekEntries],
  );
  const writtenPlanCount = useMemo(
    () => collectWrittenPlansForMemo(weekEntries).length,
    [weekEntries],
  );
  const canOrganizeMemo = writtenPlanCount > 0 || memo.trim().length > 0;
  const weekOptions = useMemo(
    () => buildReviewWeekOptions(store, currentSaturday),
    [store, currentSaturday],
  );
  const unfinished = useMemo(
    () => isCurrentWeek ? latestUnfinishedReview(weekOptions, currentSaturday) : null,
    [isCurrentWeek, weekOptions, currentSaturday],
  );

  // Written last Saturday for this week. Read here, changed on its own page.
  const lastSaturdayIso = shiftReviewWeek(currentSaturday, -1).toString();
  const promise = isCurrentWeek ? store.reviews[lastSaturdayIso]?.weeklyCommitment.trim() : '';

  const newRawText = useRef('');
  const composerInput = useRef<TextInputInstance>(null);
  const [canAdd, setCanAdd] = useState(false);
  const [composerOpenOnReview, setComposerOpenOnReview] = useState(false);
  const showComposer = !reviewFocusMode || composerOpenOnReview;
  const speech = useVoice(composerInput, {
    max: MAX_MISTAKE_RAW_CHARS, active: useScreenFocused() && showComposer, of: selectedSaturdayIso,
  });
  const speaking = useVoiceBusy(speech);
  const composer = useWritingInput('');
  const resetComposer = composer.replaceText;
  const { ready: draftReady, keep: keepDraft, typed: typedDraft } = useBoxDraft(() => ({ mistake: newRawText.current }), ({ mistake }) => {
    if (!mistake || newRawText.current) return;
    newRawText.current = mistake;
    resetComposer(mistake);
    setCanAdd(true);
    setComposerOpenOnReview(true);
  });
  const [editingWeek, setEditingWeek] = useState<string | null>(null);
  const memoEditing = editingWeek === selectedSaturdayIso;
  const jumpToMemo = useRef<string | null>(entryId === 'memo' ? selectedSaturdayIso : null);
  // Scrolls there once. The list and its entry are measured apart, in either order.
  const linked = useRef({ id: entryId, list: -1, entry: -1 });
  const reachLinked = (place: 'list' | 'entry', y: number) => {
    const link = linked.current;
    link[place] = y;
    if (!link.id || link.list < 0 || link.entry < 0) return;
    link.id = undefined;
    scrollRef.current?.scrollTo({ y: link.list + link.entry, animated: false });
  };
  const [expandedRawIds, setExpandedRawIds] = useState<Set<string>>(() => new Set());
  const [expandedFixIds, setExpandedFixIds] = useState<Set<string>>(() => new Set());
  const [autoFocusFixId, setAutoFocusFixId] = useState<string | null>(null);
  const [weekPickerOpen, setWeekPickerOpen] = useState(false);
  const [menuEntry, setMenuEntry] = useState<MistakeEntry | null>(null);
  const [editingEntry, setEditingEntry] = useState<MistakeEntry | null>(null);
  const [canSaveEdit, setCanSaveEdit] = useState(false);
  const editField = useWritingInput('');
  const showEdit = editField.replaceText;
  const { open: openEdit, typed: typedEdit, close: closeEdit, submit: submitEdit, finish: finishEdit, ready: editReady, resumed: editResumed } = useEditDraft((text) => {
    showEdit(text);
    setCanSaveEdit(Boolean(text.trim()));
  });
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

  const finishMemoEditing = useCallback(() => {
    flushAll();
    setEditingWeek(null);
    Keyboard.dismiss();
  }, [flushAll]);

  const copyPlansToMemo = () => {
    flushAll();
    const entries = mistakesForWeek(getMistakeStore(), selectedSaturdayIso);
    const previous = getWeeklyMemo(selectedSaturdayIso);
    const result = appendWrittenPlans(previous, entries);
    if (result.added) {
      saveWeeklyMemo(selectedSaturdayIso, result.memo, previous);
      showToast(`개선 방법 ${result.added}개를 메모에 옮겼어요.`, { why: 'unseen' });
    } else {
      showToast(result.hasPlans ? '이미 메모에 있는 개선 방법이에요.' : '선택한 주에 직접 적은 개선 방법이 아직 없어요.', { why: 'blocked' });
    }
  };

  const handleOrganizeMemo = useCallback(async () => {
    finishMemoEditing();
    haptic.tap();
    const owner = claimedAccountId();
    const result = await organizeMistakeMemoWithSonnet(selectedSaturdayIso);
    if (result.ok) {
      haptic.success();
      showToast('메모를 AI로 정리했어요.', {
        actionLabel: '실행 취소',
        onAction: () => {
          if (claimedAccountId() === owner) saveWeeklyMemo(selectedSaturdayIso, result.previousMemo, result.organizedMemo);
        },
      });
    } else if (result.reason === 'empty') {
      showToast('정리할 개선 방법이나 메모가 아직 없어요.', { why: 'blocked' });
    } else if (result.reason === 'tooLong') {
      showToast("주간 메모가 너무 길어 'AI로 정리'를 할 수 없어요. 아무것도 바뀌지 않았어요.", { why: 'blocked' });
    }
  }, [finishMemoEditing, selectedSaturdayIso]);

  const promoteFixPlanToTask = useCallback((entry: MistakeEntry) => {
    flushAll();
    const action = mistakeTask(getMistakeStore().entries.find(item => item.id === entry.id));
    if (!action) return;
    if (action.kind === 'open') {
      if (entry.taskId === action.id) router.push({ pathname: '/task/[id]', params: { id: action.id } });
      return;
    }
    const owner = claimedAccountId();
    const zone = deviceTimeZone();
    const openTasks = queryClient.getQueryData<Task[]>(keys.tasks) ?? [];
    const inbox = openTasks.filter((task) => !task.parent_task_id && !task.project_id);
    const createdId = taskActions.create({
      input: {
        title: action.title,
        priority: 4,
        timezone: zone,
        position: nextPosition(inbox),
        due_at: instantFor(today, null, zone),
        all_day: true,
      },
    });
    saveMistakeTask(entry.id, createdId);
    haptic.success();
    showToast('오늘 할 일로 추가했어요.', {
      actionLabel: '실행 취소',
      onAction: () => {
        if (claimedAccountId() !== owner) return;
        saveMistakeTask(entry.id, undefined, createdId);
        taskActions.remove(createdId);
      },
    });
  }, [flushAll, taskActions, today]);

  const promoteFixPlanToInsight = useCallback((entry: MistakeEntry) => {
    flushAll();
    const fresh = getMistakeStore().entries.find((item) => item.id === entry.id) ?? entry;
    const plan = fresh.fixPlan.trim();
    if (!plan) return;
    const created = addInsight('resolve', plan);
    if (!created) return;
    haptic.success();
    showToast('깨달음에 다짐으로 저장했어요.', {
      actionLabel: '실행 취소',
      onAction: () => { removeInsight(created.id); },
    });
  }, [flushAll]);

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
    if (aiKey.ready && aiKey.hasKey && memoOrganizer.errorKind === 'no_key') {
      clearMemoOrganizerError(selectedSaturdayIso);
    }
  }, [aiKey.hasKey, aiKey.ready, memoOrganizer.errorKind, organizer.errorKind, selectedSaturdayIso]);

  // One automatic attempt per visit, including a Saturday review opened later.
  const autoTriggered = useRef(false);
  useEffect(() => {
    autoTriggered.current = false;
  }, [selectedSaturdayIso]);
  useEffect(() => {
    if (!reviewFocusMode || !aiKey.ready || !aiKey.hasKey || !needsOrganize || autoTriggered.current) return;
    autoTriggered.current = true;
    if (organizer.running) return;
    scheduleWeekOrganization(selectedSaturdayIso, { silent: true, delayMs: 250 });
  }, [aiKey.hasKey, aiKey.ready, reviewFocusMode, needsOrganize, organizer.running, selectedSaturdayIso]);

  const handleAddMistake = useCallback(() => {
    const trimmed = newRawText.current.trim();
    if (!trimmed || stillListening()) return;
    voice?.drop(speech);
    haptic.light();
    const recordDate = isCurrentWeek ? today.toString() : selectedSaturdayIso;
    createMistake(recordDate, trimmed);
    newRawText.current = '';
    keepDraft();
    resetComposer('');
    setCanAdd(false);
    setComposerOpenOnReview(false);
    // Keep the normal add debounce even if this is the first pending note in a past week.
    if (isPastWeek) autoTriggered.current = true;
    scheduleWeekOrganization(selectedSaturdayIso, { silent: true, delayMs: AUTO_ORGANIZE_DEBOUNCE_MS });
  }, [isCurrentWeek, isPastWeek, keepDraft, resetComposer, selectedSaturdayIso, speech, today]);

  const handleManualOrganize = useCallback(() => {
    haptic.tap();
    void organizeWeekWithSonnet(selectedSaturdayIso, { silent: false });
  }, [selectedSaturdayIso]);

  const handleSaveEdit = useCallback(() => {
    if (!editingEntry) return;
    const edit = submitEdit(), trimmed = edit?.text.trim();
    if (!edit || !trimmed) return;
    haptic.light();
    if (saveOpenedMistake({ ...editingEntry, rawText: edit.from }, trimmed)) showToast('작성한 글을 실수노트에 따로 저장했어요.', { why: 'unseen' });
    finishEdit(edit);
    const weekKey = editingEntry.weekSaturday;
    setEditingEntry(null);
    if (isPastWeek) autoTriggered.current = true;
    scheduleWeekOrganization(weekKey, { silent: true, delayMs: AUTO_ORGANIZE_DEBOUNCE_MS });
  }, [editingEntry, finishEdit, isPastWeek, submitEdit]);

  const handleConfirmDelete = useCallback(() => {
    if (!confirmDelete) return;
    haptic.medium();
    const targetWeek = confirmDelete.weekSaturday;
    removeMistake(confirmDelete.id);
    dropEditDrafts([`mistake:${confirmDelete.id}`]);
    setConfirmDelete(null);
    sayDone('실수 기록을 삭제했어요.');
    const remaining = mistakesForWeek(getMistakeStore(), targetWeek);
    // Deleting a mistake must never re-trigger AI organization/splitting; only cancel if the week became empty.
    if (remaining.length === 0) {
      cancelWeekOrganization(targetWeek);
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

  // The box opened with 실수 추가 closes like its 닫기 does; the text stays in it.
  const composerCloses = reviewFocusMode && composerOpenOnReview;
  useFocusEffect(useCallback(() => {
    if (!composerCloses) return;
    return onBack(() => {
      setComposerOpenOnReview(false);
      return true;
    });
  }, [composerCloses]));
  useSubmitShortcut(handleAddMistake, { canSubmit: canAdd && !speaking, enabled: showComposer, field: composerInput });
  // With nothing to save yet, the key puts the cursor where the text goes.
  useAddShortcut(!showComposer ? () => setComposerOpenOnReview(true) : canAdd ? handleAddMistake : () => composerInput.current?.focus(),
    { typing: composerInput });
  useSubmitShortcut(handleSaveEdit, { canSubmit: canSaveEdit, enabled: !!editingEntry, layer: 'sheet' });
  const progressRatio = progress.total > 0 ? progress.reviewed / progress.total : 0;

  return (
    // Padding on Android too: the window does not resize for the keyboard edge-to-edge, so without it the memo and
    // commitment fields at the bottom are typed behind the keyboard. Nothing here is sized from the list's height,
    // so when the keyboard goes the page stays put (or stays on its end when it was scrolled to the end).
    <ScreenKeyboardAvoid>
      <ScrollView
        ref={scrollRef}
        nestedScrollEnabled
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
              finishMemoEditing();
              haptic.tap();
              onChangeWeekSaturday(shiftReviewWeek(selectedSaturday, -1).toString());
            }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${formatSaturdayTitle(selectedSaturday, today)} 복습 주 선택`}
            onPress={() => {
              flushAll();
              haptic.tap();
              setWeekPickerOpen(true);
            }}
            style={({ pressed }) => [styles.weekCenter, pressed && { opacity: 0.65 }]}>
            <Txt variant="eyebrow" tone={isReviewDay ? 'accent' : 'muted'}>
              {isReviewDay ? '오늘 실수 복습' : isCurrentWeek ? '이번 주 토요일 복습' : '지난 복습'}
            </Txt>
            <View style={styles.weekTitleRow}>
              <Txt variant="bodyStrong" tabular>{formatSaturdayTitle(selectedSaturday, today)}</Txt>
              <Icon name="chevron-down" size={14} color={colors.textFaint} />
            </View>
            <Txt variant="caption" tone="faint" tabular>{formatReviewWeekRange(selectedSaturday)}</Txt>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="다음 주 복습"
            accessibilityState={{ disabled: !isPastWeek }}
            disabled={!isPastWeek}
            hitSlop={8}
            onPress={() => {
              finishMemoEditing();
              haptic.tap();
              onChangeWeekSaturday(shiftReviewWeek(selectedSaturday, 1).toString());
            }}
            style={({ pressed }) => [
              styles.navButton,
              isPastWeek && pressed && { backgroundColor: colors.surfaceMuted },
            ]}>
            <Icon name="chevron-right" size={20} color={isPastWeek ? colors.textMuted : colors.border} />
          </Pressable>
        </View>

        {unfinished ? (
          <Chip
            label={`${+unfinished.weekSaturday.slice(5, 7)}월 ${+unfinished.weekSaturday.slice(8)}일 남은 ${unfinished.remaining}개 보기`}
            style={{ maxWidth: '100%', alignSelf: 'center', marginBottom: space.xs }}
            onPress={() => {
              finishMemoEditing();
              onChangeWeekSaturday(unfinished.weekSaturday);
            }}
          />
        ) : null}

        {promise ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`이번 주 한 가지 다짐: ${promise}`}
            onPress={() => {
              finishMemoEditing();
              haptic.tap();
              onChangeWeekSaturday(lastSaturdayIso);
            }}
            style={({ pressed }) => [styles.promise, pressed && { opacity: 0.65 }]}>
            <Icon name="compass" size={16} color={colors.textMuted} />
            <View style={{ flex: 1, gap: 2 }}>
              <Txt variant="caption" tone="muted">이번 주 한 가지 다짐</Txt>
              <Txt variant="body" numberOfLines={3}>{promise}</Txt>
            </View>
            <Icon name="chevron-right" size={16} color={colors.textFaint} />
          </Pressable>
        ) : null}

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
            ref={composerInput}
            {...composer.inputProps}
            editable={draftReady}
            maxLength={MAX_MISTAKE_RAW_CHARS}
            onChangeText={(text) => {
              if (voice?.typed(speech, text)) return;
              newRawText.current = text;
              typedDraft();
              composer.typedText(text);
              setCanAdd(Boolean(text.trim()));
            }}
            multiline
            scrollEnabled
            textAlignVertical="top"
            placeholder="오늘 있었던 실수를 편하게 적어두세요"
            placeholderTextColor={colors.textFaint}
            accessibilityLabel="실수 입력"
            style={[
              styles.composerInput,
              { maxHeight: Math.max(140, Math.round(windowHeight * 0.32)), backgroundColor: colors.surfaceMuted, color: colors.text },
            ]}
          />
          <DraftsUnread />
          <View style={styles.composerActions}>
            <VoiceButton target={speech} disabled={!draftReady} style={styles.composerMic} />
            {reviewFocusMode ? (
              <Button
                label="닫기"
                kind="ghost"
                onPress={() => setComposerOpenOnReview(false)}
                style={styles.compactBtn}
              />
            ) : null}
            <Button
              label="저장"
              kind="primary"
              icon="plus"
              disabled={!canAdd || speaking}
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
            {reviewFocusMode ? '복습 목록' : '토요일에 돌아볼 기록'}
          </Txt>
          {weekEntries.length > 0 ? (
            <Txt variant="meta" tone="faint" tabular>{weekEntries.length}</Txt>
          ) : null}
          {repeatedCount > 0 ? (
            <View style={[styles.headerRepeatPill, { backgroundColor: colors.dangerSoft }]}>
              <Icon name="repeat" size={11} color={colors.danger} />
              <Txt variant="caption" tone="danger" tabular style={{ fontWeight: '700' }}>반복 {repeatedCount}</Txt>
            </View>
          ) : null}
          <View style={{ flex: 1 }} />
          {organizer.running ? (
            <View style={styles.sonnetStatus}>
              <ActivityIndicator size="small" color={colors.accent} />
              <Txt variant="caption" tone="accent">AI 정리 중</Txt>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="AI 정리 취소"
                hitSlop={6}
                onPress={() => cancelWeekOrganization(selectedSaturdayIso)}>
                <Icon name="x" size={13} color={colors.textFaint} />
              </Pressable>
            </View>
          ) : weekEntries.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={needsOrganize ? 'AI로 정리' : 'AI로 다시 정리'}
              hitSlop={8}
              onPress={handleManualOrganize}
              style={({ pressed }) => [styles.sonnetBtn, pressed && { opacity: 0.65 }]}>
              <AiIcon size={13} color={needsOrganize ? colors.accentText : colors.textFaint} />
              <Txt variant="caption" tone={needsOrganize ? 'accent' : 'faint'}>
                {needsOrganize ? 'AI로 정리' : 'AI로 다시 정리'}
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
                <Chip label="에일리 설정" icon="key" onPress={() => router.push(AI_ROUTES.key)} />
              ) : null}
              <Chip label="다시 시도" icon="refresh-cw" onPress={handleManualOrganize} />
            </View>
            <ErrorDetail detail={organizer.errorDetail} align="left" />
          </View>
        ) : null}

        {/* Numbered Mistake Review List (1. ~~~~~, 2. ~~~~~, 3. ~~~~~) */}
        {weekEntries.length === 0 ? (
          <View style={styles.compactEmpty}>
            <Txt variant="small" tone="faint">
              {isCurrentWeek ? '이번 주에 기록한 실수가 없어요.' : '선택한 주에 기록한 실수가 없어요.'}
            </Txt>
          </View>
        ) : (
          <View style={{ gap: 2 }} onLayout={({ nativeEvent }) => reachLinked('list', nativeEvent.layout.y)}>
            {weekEntries.map((entry, idx) => {
              const num = idx + 1;
              const dayObj = parsePlainDate(entry.date);
              const dayMeta = dayObj ? formatDiaryDay(dayObj, today) : entry.date;
              const hasSummary = Boolean(entry.aiSummary);
              const rawExpanded = expandedRawIds.has(entry.id);
              const metaParts = [dayMeta, entry.aiCategory].filter(Boolean).join(' · ');
              const hasFixPlan = entry.fixPlan.trim().length > 0;
              const showFixField = reviewFocusMode || hasFixPlan || expandedFixIds.has(entry.id);

              return (
                <View key={entry.id} onLayout={entry.id === entryId ? ({ nativeEvent }) => reachLinked('entry', nativeEvent.layout.y) : undefined}>
                  {idx > 0 ? <Divider /> : null}
                  <View style={styles.entryRow}>
                    <View style={styles.entryHeaderRow}>
                      <View style={styles.checkboxWrap}>
                        <Checkbox
                          checked={entry.reviewed}
                          done={entry.reviewed}
                          onPress={() => toggleMistakeDone(entry.id)}
                          label={`${num}번 실수 복습 완료`}
                        />
                      </View>
                      <MistakeTitle key={entry.aiSummary} entry={entry} num={num} />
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
                          <View style={[styles.repeatBadge, { backgroundColor: colors.dangerSoft }]}>
                            <Icon name="repeat" size={11} color={colors.danger} />
                            <Txt variant="caption" tone="danger" style={styles.repeatBadgeText}>
                              반복 실수
                            </Txt>
                          </View>
                        ) : null}
                        <Txt variant="meta" tone="faint" tabular style={{ flexShrink: 1 }}>
                          {metaParts}
                        </Txt>
                        {hasSummary ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={rawExpanded ? '원래 글 접기' : '원래 글 보기'}
                            accessibilityState={{ expanded: rawExpanded }}
                            hitSlop={6}
                            onPress={() => toggleRawPreview(entry.id)}
                            style={styles.rawToggle}>
                            <Txt variant="caption" tone="faint">원래 글</Txt>
                            <Icon name={rawExpanded ? 'chevron-up' : 'chevron-down'} size={12} color={colors.textFaint} />
                          </Pressable>
                        ) : null}
                      </View>

                      {entry.aiRepeated && entry.aiRepeatNote ? (
                        <View style={styles.repeatNoteRow}>
                          <Icon name="alert-circle" size={13} color={colors.danger} />
                          <Txt variant="small" tone="danger" style={{ flex: 1, fontWeight: '500' }}>
                            {entry.aiRepeatNote}
                          </Txt>
                        </View>
                      ) : null}

                      {hasSummary && rawExpanded ? (
                        <Txt variant="small" tone="faint" style={styles.rawText}>{entry.rawText}</Txt>
                      ) : null}

                      {showFixField ? (
                        <>
                          <AutoSaveField
                            key={`fix-${entry.id}`}
                            value={entry.fixPlan}
                            placeholder="다음엔 어떻게 고쳐나갈까요?"
                            accessibilityLabel={`${num}번 실수 개선 방법`}
                            maxLength={MAX_FIX_PLAN_CHARS}
                            leadingIcon="corner-down-right"
                            autoFocus={autoFocusFixId === entry.id}
                            maxEditHeight={Math.max(120, Math.round(windowHeight * 0.28))}
                            onSave={(next, from, own) => autoSaveMistakeField({ id: entry.id }, next, from, own)}
                            findOwn={text => mistakeFieldSplit({ id: entry.id }, text)}
                            registerFlusher={registerFlusher}
                          />
                          {hasFixPlan ? (
                            <View style={styles.promoteRow}>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={entry.taskId ? `${num}번 연결된 할 일 보기` : `${num}번 개선 방법을 오늘 할 일로 추가`}
                                hitSlop={6}
                                onPress={() => promoteFixPlanToTask(entry)}
                                style={({ pressed }) => [styles.promoteBtn, pressed && { opacity: 0.65 }]}>
                                <Icon name="check-square" size={12} color={colors.textMuted} />
                                <Txt variant="caption" tone="muted">{entry.taskId ? '할 일 보기' : '할 일로 추가'}</Txt>
                              </Pressable>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={`${num}번 개선 방법을 깨달음으로 저장`}
                                hitSlop={6}
                                onPress={() => promoteFixPlanToInsight(entry)}
                                style={({ pressed }) => [styles.promoteBtn, pressed && { opacity: 0.65 }]}>
                                <Icon name="bookmark" size={12} color={colors.textMuted} />
                                <Txt variant="caption" tone="muted">깨달음으로 저장</Txt>
                              </Pressable>
                            </View>
                          ) : null}
                        </>
                      ) : (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`${num}번 실수 개선 방법 추가`}
                          hitSlop={6}
                          onPress={() => {
                            haptic.tap();
                            setAutoFocusFixId(entry.id);
                            setExpandedFixIds((prev) => new Set(prev).add(entry.id));
                          }}
                          style={({ pressed }) => [styles.addFixBtn, pressed && { opacity: 0.65 }]}>
                          <Icon name="plus" size={13} color={colors.textFaint} />
                          <Txt variant="caption" tone="faint">개선 방법</Txt>
                        </Pressable>
                      )}
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        )}

        <View
          key={selectedSaturdayIso}
          style={styles.commitmentSection}
          onLayout={({ nativeEvent }) => {
            if (jumpToMemo.current !== selectedSaturdayIso) return;
            jumpToMemo.current = null;
            scrollRef.current?.scrollTo({ y: nativeEvent.layout.y, animated: false });
          }}>
          <Divider />
          <View style={styles.memoHeaderRow}>
            <Txt variant="eyebrow" tone="muted" accessibilityRole="header">
              {memoTitle}
            </Txt>
            <View style={{ flex: 1 }} />
            {memoEditing ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${memoTitle} 수정 완료`}
                hitSlop={8}
                onPress={finishMemoEditing}
                style={({ pressed }) => [styles.transferLink, pressed && { opacity: 0.65 }]}>
                <Icon name="check" size={13} color={colors.accentText} />
                <Txt variant="caption" tone="accent" style={{ fontWeight: '600' }}>
                  완료
                </Txt>
              </Pressable>
            ) : memoOrganizer.running ? (
              <View style={styles.sonnetStatus}>
                <ActivityIndicator size="small" color={colors.accent} />
                <Txt variant="caption" tone="accent">AI 정리 중</Txt>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${memoTitle} AI 정리 취소`}
                  hitSlop={6}
                  onPress={() => cancelMemoOrganization(selectedSaturdayIso)}>
                  <Icon name="x" size={13} color={colors.textFaint} />
                </Pressable>
              </View>
            ) : (
              <View style={styles.memoHeaderActions}>
                {transferablePlanCount > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="내가 쓴 개선 방법 옮기기"
                    hitSlop={6}
                    onPress={copyPlansToMemo}
                    style={({ pressed }) => [styles.transferLink, pressed && { opacity: 0.65 }]}>
                    <Icon name="clipboard" size={12} color={colors.textMuted} />
                    <Txt variant="caption" tone="muted">
                      개선 방법 옮기기
                    </Txt>
                  </Pressable>
                ) : null}
                {canOrganizeMemo ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${memoTitle} AI로 정리`}
                    hitSlop={8}
                    onPress={() => void handleOrganizeMemo()}
                    style={({ pressed }) => [styles.sonnetBtn, pressed && { opacity: 0.65 }]}>
                    <AiIcon size={13} color={colors.accentText} />
                    <Txt variant="caption" tone="accent" style={{ fontWeight: '600' }}>
                      AI로 정리
                    </Txt>
                  </Pressable>
                ) : null}
              </View>
            )}
          </View>
          {memoOrganizer.errorKind && !memoOrganizer.running ? (
            <View style={[styles.errorStrip, { backgroundColor: colors.surfaceMuted }]}>
              <Txt variant="smallStrong">{AI_ERROR_TEXT[memoOrganizer.errorKind].title}</Txt>
              <Txt variant="small" tone="muted">{errorMessageFor(memoOrganizer.errorKind)}</Txt>
              <View style={styles.errorActions}>
                {KEY_PROBLEM_KINDS.has(memoOrganizer.errorKind) && memoOrganizer.errorKind !== 'model_unavailable' ? (
                  <Chip label="에일리 설정" icon="key" onPress={() => router.push(AI_ROUTES.key)} />
                ) : null}
                <Chip label="다시 시도" icon="refresh-cw" onPress={() => void handleOrganizeMemo()} />
              </View>
              <ErrorDetail detail={memoOrganizer.errorDetail} align="left" />
            </View>
          ) : null}
          <AutoSaveField
            value={memo}
            placeholder="기억해 둘 점"
            accessibilityLabel={memoTitle}
            maxEditHeight={Math.max(180, Math.round(windowHeight * 0.42))}
            disabled={memoOrganizer.running}
            editing={memoEditing}
            onEditingChange={editing => setEditingWeek(editing ? selectedSaturdayIso : null)}
            onSave={(next, expected) => {
              saveWeeklyMemo(selectedSaturdayIso, next, expected);
              if (expected.trim() && !next.trim()) {
                const owner = claimedAccountId();
                showToast('메모를 비웠어요.', {
                  actionLabel: '실행 취소',
                  onAction: () => {
                    if (claimedAccountId() === owner) saveWeeklyMemo(selectedSaturdayIso, expected, next);
                  },
                });
              }
              return { stored: getWeeklyMemo(selectedSaturdayIso) };
            }}
            registerFlusher={registerFlusher}
          />
          <MemoHistory
            map={memos}
            week={selectedSaturdayIso}
            today={today}
            onJump={week => {
              finishMemoEditing();
              jumpToMemo.current = week;
              onChangeWeekSaturday(week);
            }}
          />
          <MemoCopies texts={memos[selectedSaturdayIso]?.otherTexts} />
          {memoOrganizer.lastResult ? <UsageLine result={memoOrganizer.lastResult} /> : null}
        </View>

        {/* Weekly Carnegie Commitment */}
        {weekEntries.length > 0 || (reviewMeta?.weeklyCommitment.trim().length ?? 0) > 0 ? (
          <View style={styles.commitmentSection} onLayout={entryId === 'promise' ? ({ nativeEvent }) => {
            linked.current.list = 0;
            reachLinked('entry', nativeEvent.layout.y);
          } : undefined}>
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
              maxEditHeight={Math.max(120, Math.round(windowHeight * 0.28))}
              onSave={(next, from, own) => autoSaveMistakeField({ week: selectedSaturdayIso }, next, from, own)}
              findOwn={text => mistakeFieldSplit({ week: selectedSaturdayIso }, text)}
              registerFlusher={registerFlusher}
            />
          </View>
        ) : null}

        {organizer.lastResult && weekEntries.length > 0 ? <UsageLine result={organizer.lastResult} /> : null}
      </ScrollView>
      <VoiceStrip target={speech} stop style={styles.voiceStrip} />

      {/* Week Picker Sheet */}
      <Sheet visible={weekPickerOpen} onClose={() => setWeekPickerOpen(false)} title="복습 주 선택">
        <ScrollView style={{ maxHeight: Math.min(400, Math.round(windowHeight * 0.5)) }}>
          {weekOptions.map((opt, index) => {
            const sat = parsePlainDate(opt.weekSaturday);
            if (!sat) return null;
            const selected = opt.weekSaturday === selectedSaturdayIso;
            const title = formatSaturdayTitle(sat, today) + (opt.isCurrent ? ' · 이번 주' : '');
            const countLabel = opt.entryCount > 0 ? `${opt.reviewedCount}/${opt.entryCount}` : '기록 없음';
            return (
              <View key={opt.weekSaturday}>
                {index > 0 ? <Divider /> : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={`${title}, ${formatReviewWeekRange(sat)}, ${countLabel}`}
                  onPress={() => {
                    finishMemoEditing();
                    haptic.tap();
                    onChangeWeekSaturday(opt.weekSaturday);
                    setWeekPickerOpen(false);
                  }}
                  style={({ pressed }) => [
                    styles.weekOptionRow,
                    selected && { backgroundColor: colors.accentSoft },
                    !selected && pressed && { backgroundColor: colors.surfaceMuted },
                  ]}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Txt variant="bodyStrong" tone={selected ? 'accent' : 'default'} tabular>{title}</Txt>
                    <Txt variant="caption" tone="faint" tabular>{formatReviewWeekRange(sat)}</Txt>
                  </View>
                  <Txt variant="caption" tone={opt.entryCount > 0 ? 'muted' : 'faint'} tabular>{countLabel}</Txt>
                  {selected ? <Icon name="check" size={16} color={colors.accentText} /> : null}
                </Pressable>
              </View>
            );
          })}
        </ScrollView>
      </Sheet>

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
                openEdit(`mistake:${target.id}`, target.rawText);
                setEditingEntry(target);
              }}
            />
            <Row
              icon={menuEntry.reviewed ? 'circle' : 'check-circle'}
              label={menuEntry.reviewed ? '복습 완료 취소' : '복습 완료'}
              onPress={() => {
                toggleMistakeDone(menuEntry.id);
                setMenuEntry(null);
              }}
            />
            {menuEntry.fixPlan.trim() ? (
              <>
                <Row
                  icon="check-square"
                  label={menuEntry.taskId ? '연결된 할 일 보기' : '개선 방법을 할 일로 추가'}
                  onPress={() => {
                    const target = menuEntry;
                    setMenuEntry(null);
                    promoteFixPlanToTask(target);
                  }}
                />
                {menuEntry.taskId ? (
                  <Row icon="link" label="할 일 연결 해제" onPress={() => {
                    saveMistakeTask(menuEntry.id, undefined, menuEntry.taskId);
                    setMenuEntry(null);
                    sayDone('연결을 해제했어요. 할 일은 그대로 남아요.');
                  }} />
                ) : null}
                <Row
                  icon="bookmark"
                  label="개선 방법을 깨달음으로 저장"
                  onPress={() => {
                    const target = menuEntry;
                    setMenuEntry(null);
                    promoteFixPlanToInsight(target);
                  }}
                />
              </>
            ) : null}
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

      {/* Edit Mistake Sheet — ScrollView with adaptive maxHeight prevents keyboard/long-text overflow */}
      <Sheet visible={!!editingEntry} onClose={() => { closeEdit(); setEditingEntry(null); }} title="실수 내용 수정">
        {editingEntry ? (
          <>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              style={{ maxHeight: Math.min(340, Math.round(windowHeight * 0.42)) }}>
              <TextInput
                {...editField.inputProps}
                editable={editReady}
                maxLength={MAX_MISTAKE_RAW_CHARS}
                onChangeText={(text) => {
                  typedEdit(text);
                  editField.typedText(text);
                  setCanSaveEdit(Boolean(text.trim()));
                }}
                multiline
                scrollEnabled={false}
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
            </ScrollView>
            <DraftsUnread />
            {editResumed ? <Txt variant="small" tone="muted" style={{ marginTop: space.sm }}>{EDIT_RESUMED}</Txt> : null}
            <View style={styles.editActions}>
              <Button label="취소" kind="secondary" onPress={() => { finishEdit(); setEditingEntry(null); }} style={{ flex: 1 }} />
              <Button label="저장" kind="primary" disabled={!canSaveEdit} onPress={handleSaveEdit} style={{ flex: 2 }} />
            </View>
          </>
        ) : null}
      </Sheet>

      {/* Confirm Delete Sheet */}
      <ConfirmSheet
        visible={!!confirmDelete}
        title="기록을 삭제할까요?"
        message="삭제한 실수 기록은 되돌릴 수 없어요."
        onConfirm={handleConfirmDelete}
        onClose={() => setConfirmDelete(null)}
      />
    </ScreenKeyboardAvoid>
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
  promise: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 48, paddingVertical: space.sm, marginBottom: space.sm },
  weekCenter: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
    paddingVertical: space.xs,
  },
  weekTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  weekOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.md,
    paddingHorizontal: space.sm,
    borderRadius: radius.md,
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
    minHeight: 88,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
  },
  composerActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: space.sm,
  },
  composerMic: { marginRight: 'auto' },
  voiceStrip: { marginHorizontal: space.sm, marginVertical: space.xs },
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
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    paddingTop: space.lg,
    paddingBottom: space.sm,
  },
  compactEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: space.xl,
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
    paddingVertical: space.md,
    gap: space.xs,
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
  repeatBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  repeatBadgeText: {
    fontWeight: '700',
  },
  entryBody: {
    paddingLeft: 32,
    gap: space.sm,
  },
  entrySummary: {
    lineHeight: 23,
  },
  summaryMeasure: {
    position: 'absolute', left: 0, right: 0, opacity: 0,
  },
  summaryToggle: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 44,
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
  addFixBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    paddingVertical: 4,
  },
  promoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space.md,
  },
  promoteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 2,
  },
  fixBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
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
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    gap: space.sm,
  },
  memoHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: space.lg,
    gap: space.sm,
  },
  memoHeaderActions: {
    flexDirection: 'row',
    flexShrink: 1,
    alignItems: 'center',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: space.md,
  },
  transferLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 2,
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
  editActions: {
    flexDirection: 'row',
    gap: space.sm,
    marginTop: space.md,
  },
});
