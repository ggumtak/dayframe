import { inferTaskKind, isHiddenTag, type TaskKind } from '@/features/tasks/taskKind';
import { kindCopy } from '@/features/tasks/taskKindCopy';
import { TaskKindToggle } from '@/features/tasks/TaskKindToggle';
import { onlineManager } from '@tanstack/react-query';
import { router, useSegments } from 'expo-router';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, type StyleProp, StyleSheet,
  TextInput, type TextInputInstance, useWindowDimensions, View, type ViewStyle,
} from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeOut, ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AiIcon } from '@/components/AiIcon';
import { MonthCalendar } from '@/components/MonthCalendar';
import { TAB_BAR_HEIGHT } from '@/components/tabBarHeight';
import { ToastHost } from '@/components/ToastHost';
import { Button, Chip, Icon, IconButton, type IconName, Row, Sheet, Txt } from '@/components/ui';
import { flushPersistedClient } from '@/data/client';
import { type RejectedLine, splitQuickBatch, validQuickTitle } from '@/data/quickBatch';
import { useNewTaskDate } from '@/data/session';
import {
  discardRejectedLine, dismissRejectedLine, nextPosition, useProjects, useRejectedQuickAdds,
  useSections, useSubtaskProgress, useTags, useTaskActions, useTaskIndex,
} from '@/data/tasks';
import { AI_ROUTES } from '@/features/ai/routes';
import { orderProjects } from '@/features/drawer/model';
import { useDrawerOpen } from '@/features/drawer/store';
import { addInsight } from '@/features/insights/store';
import {
  KEY_PRIORITY, matchesCombo, moveCursor, useInputCapture, useKeyboard, useKeyHandler, useScreenContext,
} from '@/features/keyboard';
import { DAY_MINUTES, leadLabel, type TaskReminder } from '@/features/reminders/lead';
import { setTaskReminder } from '@/features/reminders/overrides';
import { REMINDERS_SUPPORTED } from '@/features/reminders/ReminderChips';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { listColor } from '@/features/tasks/listColors';
import { PlanDaySheet } from '@/features/tasks/PlanDaySheet';
import { priorityOption } from '@/features/tasks/priority';
import { PriorityPicker } from '@/features/tasks/PriorityPicker';
import { useProjectMetaMap } from '@/features/tasks/projectMeta';
import { useStartChoices } from '@/features/tasks/StartAfter';
import type { TaskLink } from '@/features/tasks/taskChain';
import { setTaskLink } from '@/features/tasks/taskLinks';
import { TemplatesSheet } from '@/features/tasks/TemplatesSheet';
import { parseTypedTime, timeInputText } from '@/features/tasks/timeInput';
import { onBack } from '@/lib/back';
import {
  describeRecurrence, deviceTimeZone, dueDate, dueMinutes, formatDue, formatDurationMinutes, formatTime, instantFor,
  logicalToday, type PlainDate, Temporal,
} from '@/lib/dates';
import { VoiceButton, VoiceStrip } from '@/features/voice/VoiceInput';
import { stillListening, useVoice, useVoiceBusy, voice } from '@/features/voice/useVoice';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import { useLayout } from '@/lib/layoutContext';
import { registerAccountStoreReset } from '@/lib/localStore';
import { datePhrase } from '@/lib/occurrences';
import { say } from '@/lib/say';
import { analyzeTask, type Priority, type TaskAnalysis, type TaskToken } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { elevation, priorityTone, radius, space, type, useMotion, useTheme } from '@/theme';

import { parseErrorMessage, quickAddCopy } from './copy';
import { HighlightInput, type PillPalette } from './HighlightInput';
import {
  changeInput, deriveAppliedValues, editAnalysisLine, type InputState, keepLiteral, resetInput,
} from './inputModel';
import { draftKey, hasAnchoredDate } from './shownDay';
import { clockInDigits } from './spokenClock';
import {
  activeMention, applyMention, applyPresetTokens, applyPriority, applyProject, applyScheduleWord, clearDuration,
  matchNames, parseChecklistEntries, removeChecklistEntry, removeTokens, toggleTag,
} from './suggest';

/** The floating add button: its diameter and its gap above the tab bar. */
export const FAB_SIZE = 58;
export const FAB_MARGIN = space.lg;
/** Bottom content padding for every scrolling list on a screen with the FAB, so its last row clears the button. */
export const FAB_CLEARANCE = FAB_SIZE + FAB_MARGIN + space.lg;

/** Preserves an accidentally dismissed unsent QuickAdd draft in memory for a short window. */
const DRAFT_TTL_MS = 10 * 60 * 1000;
interface SavedQuickAddDraft {
  kindOverride?: TaskKind;
  text: string;
  notes: string;
  showNotes: boolean;
  plainText: boolean;
  checklistMode: boolean;
  undated: boolean;
  reminderChoice?: TaskReminder;
  afterChoice?: TaskLink;
  parentTaskId?: string;
  savedAt: number;
  sectionId?: string | null;
  clearedDefaultProject: boolean;
  literalTokens: TaskToken[];
  defaults: QuickAddDefaults;
}
const drafts = new Map<string, SavedQuickAddDraft>();
registerAccountStoreReset(() => drafts.clear());

function readDraft(key: string) {
  const draft = drafts.get(key);
  return draft && Date.now() - draft.savedAt < DRAFT_TTL_MS ? draft : null;
}

export function organizedDraftNotes(id: string | undefined) {
  if (!id) return '';
  for (const [key, draft] of drafts) {
    if (String(draft.savedAt) === id) return readDraft(key)?.notes.trim() ?? '';
  }
  return '';
}

export function finishOrganizedDraft(id: string | undefined, includedNotes: boolean) {
  if (!id) return;
  for (const [key, draft] of drafts) {
    if (String(draft.savedAt) === id && (includedNotes || !draft.notes.trim())) drafts.delete(key);
  }
}

/** Where a new task lands unless the text says otherwise. */
export interface QuickAddDefaults {
  parentTaskId?: string;
  projectId?: string | null;
  sectionId?: string | null;
  /** Date new tasks get when no date is typed. */
  dueToday?: boolean;
  /** With `dueToday`: that date instead of today (할 일 showing another day), as `YYYY-MM-DD`. */
  dueDate?: string;
  /** The day whose whole list is in front: a task added to it needs no toast, its row says so (`YYYY-MM-DD`). */
  shownDay?: string;
  /** Text to start from, such as a time picked on the timeline. */
  initialText?: string;
  /** Opens directly in multi-line checklist capture mode when `'checklist'`. */
  initialMode?: 'default' | 'checklist';
  /** Overrides sticky rapid multi-add state for this session. */
  initialKeepOpen?: boolean;
  rejected?: RejectedLine;
}

interface QuickAddValue {
  open: (defaults?: QuickAddDefaults) => void;
  /** Opens after a short delay owned by the provider so route transitions (e.g. dayframe:///add) never cancel it. */
  openDeferred: (defaults?: QuickAddDefaults, delayMs?: number) => void;
  setScreenDefaults: (defaults: QuickAddDefaults | null) => void;
  openQuickMenu: () => void;
  /** The Today tab says when its view uses the floating button (its timeline has a + of its own). */
  setTodayFabVisible: (visible: boolean) => void;
  batchBarVisible: boolean;
  setFabHidden: (hidden: boolean) => void;
  fabHidden: boolean;
}

const QuickAddContext = createContext<QuickAddValue>({
  open: () => {},
  openDeferred: () => {},
  setScreenDefaults: () => {},
  openQuickMenu: () => {},
  setTodayFabVisible: () => {},
  batchBarVisible: false,
  setFabHidden: () => {},
  fabHidden: false,
});
export const useQuickAdd = () => useContext(QuickAddContext);

type OpenPane = null | 'calendar' | 'project' | 'tag' | 'priority' | 'reminder' | 'after' | 'more';

const quickTimePresets = [
  { label: '오전 9시', word: '오전 9시', minutes: 9 * 60 },
  { label: '오후 2시', word: '오후 2시', minutes: 14 * 60 },
  { label: '저녁 7시', word: '저녁 7시', minutes: 19 * 60 },
] as const;

const quickDurationPresets = [
  { label: '15분', word: '15분간', minutes: 15 },
  { label: '30분', word: '30분간', minutes: 30 },
  { label: '1시간', word: '1시간 동안', minutes: 60 },
] as const;

const quickRepeatPresets = [
  { label: '매일', word: '매일', rule: 'FREQ=DAILY' },
  { label: '평일', word: '평일마다', rule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' },
  { label: '매주', word: '매주', rule: 'FREQ=WEEKLY' },
  { label: '매달', word: '매달', rule: 'FREQ=MONTHLY' },
] as const;

const timedQuickReminders: { value: TaskReminder | undefined; label: string }[] = [
  { value: undefined, label: '기본' },
  { value: 0, label: '정시' },
  { value: 5, label: '5분 전' },
  { value: 10, label: '10분 전' },
  { value: 30, label: '30분 전' },
  { value: 60, label: '1시간 전' },
  { value: DAY_MINUTES, label: '하루 전' },
  { value: 'off', label: '알림 꺼짐' },
];
const allDayQuickReminders: { value: TaskReminder | undefined; label: string }[] = [
  { value: undefined, label: '기본' },
  { value: 0, label: '당일' },
  { value: DAY_MINUTES, label: '하루 전' },
  { value: 2 * DAY_MINUTES, label: '2일 전' },
  { value: 'off', label: '알림 꺼짐' },
];

function normalizeReminderForMode(choice: TaskReminder | undefined, timed: boolean): TaskReminder | undefined {
  if (!timed && typeof choice === 'number' && choice > 0 && choice < DAY_MINUTES) return 0;
  return choice;
}

function formatReminderChip(choice: TaskReminder | undefined, timed: boolean): string | null {
  const normalized = normalizeReminderForMode(choice, timed);
  if (normalized === undefined) return null;
  if (normalized === 'off') return '알림 꺼짐';
  if (!timed) {
    if (normalized === 0) return '당일 알림';
    if (normalized === DAY_MINUTES) return '하루 전 알림';
    return `${Math.floor(normalized / DAY_MINUTES)}일 전 알림`;
  }
  if (normalized === 0) return '정시 알림';
  if (normalized === DAY_MINUTES) return '하루 전 알림';
  return leadLabel(normalized);
}

function analyzeDraft(text: string, timezone: string, isMultiLine: boolean, plainText: boolean, shownDate: string | undefined, literalTokens: TaskToken[]): { analysis?: TaskAnalysis; error?: string | null } {
  if (!text.trim() || isMultiLine || plainText) return {};
  try {
    return { analysis: analyzeTask({ text, timezone }, { draft: true, shownDate, literalTokens }) };
  } catch (error) {
    return { error: parseErrorMessage(error) };
  }
}

interface PresetMeta {
  kinds: Set<TaskToken['kind']>;
  projectName: string | null;
  tagNames: string[];
}

function presetMetaFor(preset: string, timezone: string): PresetMeta {
  const trimmed = preset.trim();
  if (trimmed.startsWith('#')) {
    return { kinds: new Set(['project']), projectName: trimmed.slice(1).replace(/^"|"$/g, ''), tagNames: [] };
  }
  if (trimmed.startsWith('@')) {
    return { kinds: new Set(['tag']), projectName: null, tagNames: [trimmed.slice(1).replace(/^"|"$/g, '')] };
  }
  try {
    const { task, tokens } = analyzeTask({ text: '작업 ' + trimmed, timezone }, { draft: true });
    return { kinds: new Set(tokens.map((token) => token.kind)), projectName: task.project, tagNames: task.tags };
  } catch {
    // An unrecognized preset is inserted as plain text.
  }
  return { kinds: new Set(), projectName: null, tagNames: [] };
}

interface PillToneColors {
  background: string;
  border: string;
  foreground: string;
  icon: string;
}

function EditablePill({
  icon, label, active, muted, toneColors, onEdit, onClear, editLabel, clearLabel,
}: {
  icon?: IconName;
  label: string;
  active?: boolean;
  /** A default rather than something typed or picked: no fill, muted text, so it never reads as applied. */
  muted?: boolean;
  toneColors?: PillToneColors;
  /** Absent for a pill that only shows a parsed value (its x still clears it). */
  onEdit?: () => void;
  onClear?: () => void;
  editLabel?: string;
  clearLabel?: string;
}) {
  const { colors } = useTheme();
  const quiet = muted && !active && !toneColors;
  const bg = toneColors ? toneColors.background : (active ? colors.accentSoft : quiet ? 'transparent' : colors.surfaceMuted);
  const border = toneColors ? toneColors.border : (active ? colors.accent : colors.border);
  const fg = toneColors ? toneColors.foreground : (active ? colors.accentText : quiet ? colors.textMuted : colors.text);
  const iconFg = toneColors ? toneColors.icon : (active ? colors.accentText : quiet ? colors.textFaint : colors.textMuted);
  const closeFg = toneColors ? toneColors.foreground : (active ? colors.accentText : colors.textFaint);
  return (
    <View
      style={[
        styles.editablePill,
        quiet && styles.mutedPill,
        {
          borderColor: border,
          backgroundColor: bg,
        },
      ]}>
      <Pressable
        accessibilityRole={onEdit ? 'button' : 'text'}
        accessibilityLabel={editLabel ?? label}
        disabled={!onEdit}
        onPress={() => {
          haptic.tap();
          onEdit?.();
        }}
        style={({ pressed }) => [styles.editablePillMain, { opacity: pressed ? 0.65 : 1 }]}>
        {icon ? <Icon name={icon} size={12} color={iconFg} /> : null}
        <Txt variant="caption" style={{ color: fg, fontWeight: '600' }} numberOfLines={1}>
          {label}
        </Txt>
      </Pressable>
      {onClear ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={clearLabel ?? `${label} 지우기`}
          hitSlop={6}
          onPress={() => {
            haptic.tap();
            onClear();
          }}
          style={({ pressed }) => [styles.editablePillClose, { opacity: pressed ? 0.5 : 1 }]}>
          <Icon name="x" size={12} color={closeFg} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** Icon and label share one target. Applied values keep their highlight after the picker closes. */
function AddTool({ label, name, icon, active, onPress, priority }: {
  label: string;
  name: string;
  icon: IconName;
  active: boolean;
  onPress: () => void;
  priority?: ReturnType<typeof priorityTone> | null;
}) {
  const { colors } = useTheme();
  const ink = priority?.text ?? (active ? colors.accentText : colors.textMuted);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={name} accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => [styles.barIcon, active && { backgroundColor: priority?.soft ?? colors.accentSoft },
        pressed && { opacity: 0.6 }]}>
      <Icon name={icon} size={18} color={ink} />
      <Txt variant="caption" numberOfLines={1} maxFontSizeMultiplier={1.2} adjustsFontSizeToFit
        style={[styles.toolText, { color: ink }]}>{label}</Txt>
    </Pressable>
  );
}

function QuickAddSheet({ defaults, frame, onClose, onOpenTemplates }: {
  defaults: QuickAddDefaults;
  frame: StyleProp<ViewStyle>;
  onClose: () => void;
  onOpenTemplates: (context: { projectId?: string | null; sectionId?: string | null; dueToday?: boolean; dueDate?: string }) => void;
}) {
  const { colors, isDark } = useTheme();
  const { reduced } = useMotion();
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { keyboardMode, blurActiveInput } = useKeyboard();
  useScreenContext('quick-add');
  const personalPrefs = usePersonalPrefs();
  const projectMeta = useProjectMetaMap();

  const input = useRef<TextInputInstance>(null);
  const speech = useVoice(input, { write: clockInDigits });
  const speaking = useVoiceBusy(speech);
  const notesInput = useRef<TextInputInstance>(null);
  const notesFocusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stickyPrefixRef = useRef('');

  const { open: reopenDraft } = useQuickAdd();
  const [timezone] = useState(deviceTimeZone);
  const todayDate = useMemo(() => logicalToday(timezone, personalPrefs.dayStartHour), [timezone, personalPrefs.dayStartHour]);
  const [openedDay] = useState(() => todayDate.toString());
  const rejected = useRejectedQuickAdds()?.[0];
  const recovery = defaults.rejected;
  const key = recovery ? 'rejected:' + recovery.id : draftKey(defaults, openedDay);
  const pendingSave = useRef<(() => void) | null>(null);
  const [lengthError, setLengthError] = useState(false);
  const [saving, setSaving] = useState<'writing' | 'failed' | null>(null);
  const [restored] = useState(() => readDraft(key));
  const [otherDraft] = useState(() => [...drafts.keys()].reverse()
    .map(readDraft).find((d) => d && !d.defaults.parentTaskId && !d.defaults.initialText));
  // Text and kept-literal offsets change together, always from the real previous state (see inputModel).
  const [inputState, setInputState] = useState<InputState>(() => (restored
    ? { text: restored.text, literalTokens: restored.literalTokens }
    : resetInput(defaults.initialText ?? '')));
  const { text, literalTokens } = inputState;
  const clearSavedQuickAddDraft = useCallback(() => { drafts.delete(key); }, [key]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [notes, setNotes] = useState(restored?.notes ?? recovery?.notes ?? '');
  const [showNotes, setShowNotes] = useState(restored?.showNotes ?? !!recovery?.notes);
  const [kindOverride, setKindOverride] = useState<TaskKind | undefined>(restored?.kindOverride ?? recovery?.taskKind);
  const [plainText, setPlainText] = useState(restored?.plainText ?? recovery?.plainText ?? false);
  const [checklistMode, setChecklistMode] = useState(
    !defaults.parentTaskId && (defaults.initialMode === 'checklist' || (!defaults.initialMode && (restored?.checklistMode ?? false))),
  );
  const [added, setAdded] = useState(0);
  const [lastAdded, setLastAdded] = useState<{ ids: string[]; title: string; count: number } | null>(null);
  const [openPane, setOpenPane] = useState<OpenPane>(null);
  const [customTimeOpen, setCustomTimeOpen] = useState(false);
  const [customTimeText, setCustomTimeText] = useState('');
  const [suggestionIndex, setSuggestionIndex] = useState(0);
  const [calendarCursor, setCalendarCursor] = useState<PlainDate | null>(null);
  const [calendarMonth, setCalendarMonth] = useState<Temporal.PlainYearMonth | null>(null);
  const [chosenSectionId, setChosenSectionId] = useState<string | null | undefined>(restored ? restored.sectionId : defaults.sectionId);
  const [reminderChoice, setReminderChoice] = useState<TaskReminder | undefined>(restored?.reminderChoice);
  // "명상하기 완료 후": the task or habit this one starts after, saved beside the task once it is created.
  const [afterChoice, setAfterChoice] = useState<TaskLink | undefined>(restored?.afterChoice);
  const [undated, setUndated] = useState(restored?.undated ?? false);
  const [clearedDefaultProject, setClearedDefaultProject] = useState(restored?.clearedDefaultProject ?? false);
  const [keepOpenOverride, setKeepOpenOverride] = useState<boolean | null>(defaults.initialKeepOpen ?? null);

  const [newTaskDate] = useNewTaskDate();
  const { tasks, byId } = useTaskIndex();
  const { data: projects } = useProjects();
  const orderedProjects = useMemo(() => orderProjects(projects ?? [], projectMeta), [projects, projectMeta]);
  const { data: sections } = useSections();
  const { data: tags } = useTags();
  const actions = useTaskActions();

  const parent = defaults.parentTaskId ? byId.get(defaults.parentTaskId) : undefined;
  const isKeepOpenOn = keepOpenOverride ?? personalPrefs.quickAddKeepOpen;
  const defaultsToToday = !parent && (defaults.dueToday !== undefined ? defaults.dueToday : newTaskDate === 'today');

  // Resolve personal default project when no explicit projectId was passed by the calling screen.
  const effectiveDefaultProjectId = useMemo(() => {
    if (parent || clearedDefaultProject) return null;
    const candidate = defaults.projectId !== undefined ? defaults.projectId : personalPrefs.quickAddDefaultProjectId;
    if (!candidate) return null;
    if (projects && !projects.some((p) => p.id === candidate)) return null;
    return candidate;
  }, [parent, clearedDefaultProject, defaults.projectId, personalPrefs.quickAddDefaultProjectId, projects]);

  const checklistEntries = useMemo(() => (text.includes('\n') ? parseChecklistEntries(text) : []), [text]);
  const multiLines = useMemo(() => checklistEntries.map((entry) => entry.text), [checklistEntries]);
  const isMultiLine = multiLines.length >= 2;
  const bulkDateCount = useMemo(() => {
    if (!isMultiLine || checklistMode || plainText) return null;
    return multiLines.filter((line) => {
      try {
        return !hasAnchoredDate(analyzeTask({ text: line, timezone }, { draft: true }).tokens);
      } catch {
        return false;
      }
    }).length;
  }, [isMultiLine, checklistMode, plainText, multiLines, timezone]);
  const firstLine = useMemo(() => {
    const idx = text.indexOf('\n');
    return idx >= 0 ? text.slice(0, idx) : text;
  }, [text]);

  // In checklist mode, parse line 1 so the parent task still gets full NLP pills & highlighting.
  const analysisSource = checklistMode ? firstLine : text;
  const result = useMemo(
    () => analyzeDraft(analysisSource, timezone, !checklistMode && isMultiLine, plainText, defaults.dueDate, literalTokens),
    [analysisSource, timezone, checklistMode, isMultiLine, plainText, defaults.dueDate, literalTokens],
  );
  const { analysis } = result;
  const parsed = plainText ? undefined : (analysis?.task.title ? analysis.task : undefined);
  // Chips come only from the current text and explicit choices: a deleted word stops looking applied at once.
  const applied = useMemo(
    () => deriveAppliedValues(analysisSource, plainText ? undefined : analysis, { defaultsToToday, undated, reminder: reminderChoice }),
    [analysisSource, plainText, analysis, defaultsToToday, undated, reminderChoice],
  );
  const draft = applied.task ?? undefined;
  const parsedTokens = applied.tokens;
  const draftProject = draft?.project;
  // The date a task gets when none is typed: the day the screen shows (할 일 on another day), else today.
  const defaultDate = useMemo(() => {
    try {
      return defaults.dueDate ? Temporal.PlainDate.from(defaults.dueDate) : todayDate;
    } catch {
      return todayDate;
    }
  }, [defaults.dueDate, todayDate]);
  const defaultLabel = datePhrase(defaultDate, todayDate);
  const typedDate = parsedTokens.some((token) => token.kind === 'date');
  const typedTime = parsedTokens.some((token) => token.kind === 'time');
  const typedPriority = parsedTokens.some((token) => token.kind === 'priority');
  const typedDuration = parsedTokens.some((token) => token.kind === 'duration');
  const typedRecurrence = parsedTokens.some((token) => token.kind === 'recurrence');
  const anchoredDate = hasAnchoredDate(parsedTokens);
  const draftDue = draft?.due_at ?? null;
  const draftPlainDate = draftDue ? dueDate({ due_at: draftDue, timezone }) : (defaultsToToday && !undated ? defaultDate : null);
  const isTimedDraft = !!draftDue && !(draft?.all_day ?? true);
  const draftMinutes = isTimedDraft && draftDue ? dueMinutes({ due_at: draftDue, timezone, all_day: false }) : null;
  const draftDateKey = draftPlainDate?.toString() ?? null;
  // Opening a blank sheet does not require sorting every possible predecessor.
  const startChoices = useStartChoices(undefined, draftDateKey, openPane === 'after' || !!afterChoice);
  const afterName = afterChoice
    ? startChoices.find((choice) => choice.link.kind === afterChoice.kind && choice.link.id === afterChoice.id)?.name
    : undefined;
  const validAfterChoice = afterName ? afterChoice : undefined;

  // Clear task-based start-after choice when the draft's date shifts away from a day where that task exists.
  const [trackedDateKey, setTrackedDateKey] = useState<string | null>(draftDateKey);
  if (trackedDateKey !== draftDateKey) {
    setTrackedDateKey(draftDateKey);
    if (afterChoice?.kind === 'task' && (!draftDateKey || !startChoices.some((c) => c.link.kind === 'task' && c.link.id === afterChoice.id))) {
      setAfterChoice(undefined);
    }
  }

  useEffect(() => {
    const initialLen = (restored?.text ?? defaults.initialText)?.length ?? 0;
    if (!initialLen) return;
    const timer = setTimeout(() => {
      const field = input.current as unknown as { setSelection?: (a: number, b: number) => void; setSelectionRange?: (a: number, b: number) => void } | null;
      if (typeof field?.setSelection === 'function') field.setSelection(initialLen, initialLen);
      else field?.setSelectionRange?.(initialLen, initialLen);
    }, 60);
    return () => clearTimeout(timer);
  }, [defaults.initialText, restored?.text]);

  useEffect(() => () => {
    // A slow save must never close a different draft opened in the meantime.
    pendingSave.current = null;
    if (notesFocusTimer.current) {
      clearTimeout(notesFocusTimer.current);
      notesFocusTimer.current = null;
    }
  }, []);

  const closePane = useCallback(() => {
    setOpenPane(null);
    setCustomTimeOpen(false);
    setCustomTimeText('');
    setCalendarCursor(null);
    setCalendarMonth(null);
  }, []);

  const draftSnapshotRef = useRef({
    text, notes, showNotes, plainText, checklistMode, kindOverride, undated, reminderChoice, afterChoice: validAfterChoice, parentTaskId: defaults.parentTaskId,
      sectionId: chosenSectionId, clearedDefaultProject, literalTokens,
  });
  useEffect(() => {
    draftSnapshotRef.current = {
      text, notes, showNotes, plainText, checklistMode, kindOverride, undated, reminderChoice, afterChoice: validAfterChoice, parentTaskId: defaults.parentTaskId,
      sectionId: chosenSectionId, clearedDefaultProject, literalTokens,
    };
  });

  const closeSheet = useCallback((preserveDraft = true) => {
    const snap = draftSnapshotRef.current;
    const hasUnsentText = !!snap.text.trim() && snap.text !== stickyPrefixRef.current && snap.text !== defaults.initialText;
    const hasUnsentNotes = !!snap.notes.trim();
    if (preserveDraft && !pendingSave.current && (hasUnsentText || hasUnsentNotes)) {
      const now = Date.now();
      for (const [k, d] of drafts) if (now - d.savedAt >= DRAFT_TTL_MS) drafts.delete(k);
      drafts.delete(key);
      const origin = defaults.dueToday && !defaults.dueDate ? { ...defaults, dueDate: openedDay } : defaults;
      drafts.set(key, { ...snap, defaults: origin, savedAt: now });
    } else {
      clearSavedQuickAddDraft();
    }
    blurActiveInput();
    Keyboard.dismiss();
    onClose();
  }, [blurActiveInput, onClose, defaults, openedDay, key, clearSavedQuickAddDraft]);

  const clearDraft = () => {
    haptic.tap();
    voice?.drop(speech);
    clearSavedQuickAddDraft();
    stickyPrefixRef.current = '';
    setInputState(resetInput());
    setCursor(null);
    setNotes('');
    setShowNotes(false);
    setPlainText(false);
    setKindOverride(undefined);
    setUndated(false);
    setClearedDefaultProject(false);
    setChosenSectionId(defaults.sectionId);
    setReminderChoice(undefined);
    setAfterChoice(undefined);
    closePane();
    input.current?.focus();
  };

  useEffect(() => {
    return onBack(() => {
      if (customTimeOpen) {
        setCustomTimeOpen(false);
        setCustomTimeText('');
        return true;
      }
      if (openPane !== null) {
        closePane();
        input.current?.focus();
        return true;
      }
      closeSheet(true);
      return true;
    });
  }, [openPane, customTimeOpen, closePane, closeSheet]);

  const recognised = { background: colors.accentSoft, foreground: colors.accentText };
  const draftPriorityTone = draft && draft.priority < 4 ? priorityTone(colors, draft.priority) : null;
  const palette: PillPalette = {
    schedule: recognised,
    project: recognised,
    tag: recognised,
    priority: draftPriorityTone ? { background: draftPriorityTone.soft, foreground: draftPriorityTone.text } : recognised,
  };

  const toggleKeepOpen = () => {
    const next = !isKeepOpenOn;
    haptic.tap();
    // Only for this sheet: the default lives in 설정 → 빠른 추가 · 제스처 and is never overwritten here.
    setKeepOpenOverride(next);
  };

  // Resolve the effective project (typed #project match or default screen/personal project) so sections can be chosen inline.
  const activeProject = useMemo(() => {
    if (parent) return undefined;
    if (draftProject) {
      return projects?.find((p) => p.name.toLowerCase() === draftProject.toLowerCase());
    }
    if (effectiveDefaultProjectId) {
      return projects?.find((p) => p.id === effectiveDefaultProjectId);
    }
    return undefined;
  }, [parent, draftProject, effectiveDefaultProjectId, projects]);

  const availableSections = useMemo(
    () => (activeProject ? (sections ?? []).filter((s) => s.project_id === activeProject.id).sort((a, b) => a.position - b.position) : []),
    [activeProject, sections],
  );
  const effectiveSectionId = availableSections.some((s) => s.id === chosenSectionId) ? (chosenSectionId ?? null) : null;

  // Painted behind the field only where the raw text is the parser's text, so offsets line up glyph for glyph.
  const highlightTokens = analysis && analysis.text === analysisSource ? parsedTokens : [];

  /** Explicit edits re-analyze the text as it is when the update runs, never tokens from an earlier render. */
  const updateAnalysisLine = (updater: (line: string, lineTokens: TaskToken[]) => string) => {
    setCursor(null);
    const context = { timezone, checklistMode, shownDate: defaults.dueDate, plainText };
    setInputState((current) => editAnalysisLine(current, context, updater));
  };

  /** Typed text, a suggestion or a checklist change: the text is taken as given, literals follow it. */
  const updateText = (change: (current: string) => string) => {
    setInputState((current) => changeInput(current, change(current.text)));
  };

  const buildStickyPrefix = (): string => {
    if (plainText) return '';
    const preserved = parsedTokens
      .filter((t) => t.kind === 'date' || t.kind === 'project' || t.kind === 'tag')
      .sort((a, b) => a.start - b.start)
      .map((t) => t.text.trim())
      .filter(Boolean);
    return preserved.length > 0 ? preserved.join(' ') + ' ' : '';
  };

  const parseLine = (rawLine: string, index: number) => {
    let parsedLine: ReturnType<typeof analyzeTask>['task'] | null = null;
    if (!plainText) {
      try {
        const res = analyzeTask({ text: rawLine, timezone }, {
          shownDate: defaults.dueDate, literalTokens: checklistMode && index === 0 ? literalTokens : [],
        });
        if (res.task.title) parsedLine = res.task;
      } catch {
        // Fall back to plain title when line contains non-schedule text.
      }
    }
    return { rawLine, parsedLine, title: parsedLine?.title ?? rawLine };
  };

  const createSingleLine = (
    { rawLine, parsedLine, title }: ReturnType<typeof parseLine>, positionOffset: number, extraNotes?: string | null, overrideParentId?: string,
  ) => {
    const targetParentId = overrideParentId ?? parent?.id;
    const fallbackToday = !parsedLine?.due_at && !targetParentId && defaultsToToday && !undated;
    const due_at = fallbackToday ? instantFor(defaultDate, null, timezone) : parsedLine?.due_at ?? null;
    const lineAllDay = fallbackToday ? true : (parsedLine?.all_day ?? true);
    const lineTimed = !!due_at && !lineAllDay;
    const matchedProj = parsedLine?.project ? projects?.find((p) => p.name.toLowerCase() === parsedLine!.project!.toLowerCase()) : undefined;
    const projectId = targetParentId ? null : (matchedProj ? matchedProj.id : (parsedLine?.project ? null : effectiveDefaultProjectId));
    const sectionId = !targetParentId && projectId && projectId === activeProject?.id ? effectiveSectionId : null;
    const siblings = tasks.filter((task) => (targetParentId
      ? task.parent_task_id === targetParentId
      : !task.parent_task_id && task.project_id === projectId));
    const id = actions.create({
      taskKind: overrideParentId ? 'focus' : kindOverride,
      batchLine: { text: rawLine, plainText },
      input: {
        title,
        notes: extraNotes ?? null,
        priority: parsedLine?.priority ?? 4,
        timezone,
        position: nextPosition(siblings) + positionOffset * 1024,
        ...(due_at ? { due_at, all_day: lineAllDay } : {}),
        ...(parsedLine?.recurrence_rule ? { recurrence_rule: parsedLine.recurrence_rule, recurrence_mode: parsedLine.recurrence_mode } : {}),
        ...(parsedLine?.recurrence_local_time ? { recurrence_local_time: parsedLine.recurrence_local_time } : {}),
        ...(parsedLine?.duration_minutes ? { duration_minutes: parsedLine.duration_minutes } : {}),
        ...(targetParentId ? { parent_task_id: targetParentId } : {
          ...(projectId ? { project_id: projectId } : {}),
          ...(sectionId ? { section_id: sectionId } : {}),
        }),
      },
      projectName: targetParentId || matchedProj ? null : (parsedLine?.project ?? null),
      tagNames: parsedLine?.tags ?? [],
    });
    const lineReminder = normalizeReminderForMode(reminderChoice, lineTimed);
    if (lineReminder !== undefined && !overrideParentId) {
      setTaskReminder(id, lineReminder);
    }
    if (validAfterChoice && !targetParentId) setTaskLink(id, validAfterChoice);
    return id;
  };

  // Acknowledge an offline submission only after the queue is on disk. A storage retry must
  // flush the very same IDs, never enqueue a second create.
  const finishSave = async () => {
    if (!pendingSave.current || saving === 'writing') return;
    setSaving('writing');
    if (!await flushPersistedClient()) {
      setSaving('failed');
      return;
    }
    const finish = pendingSave.current;
    pendingSave.current = null;
    setSaving(null);
    finish?.();
  };

  const acknowledge = (finish: () => void) => {
    voice?.drop(speech);
    if (recovery) dismissRejectedLine(recovery.id);
    if (onlineManager.isOnline()) return finish();
    pendingSave.current = finish;
    void finishSave();
  };

  const afterSubmit = (createdIds: string[], summaryTitle: string, countAdded: number, toastMessage?: string) => {
    haptic.success();
    setLengthError(false);
    clearSavedQuickAddDraft();
    const stickyPrefix = isKeepOpenOn ? buildStickyPrefix() : '';
    stickyPrefixRef.current = stickyPrefix;
    setInputState(resetInput(stickyPrefix));
    setCursor(stickyPrefix.length || null);
    setNotes('');
    setShowNotes(false);
    setPlainText(false);
    setKindOverride(undefined);
    closePane();
    setSuggestionIndex(0);
    setReminderChoice(undefined);
    setAfterChoice(undefined);
    if (!isKeepOpenOn) {
      setUndated(false);
      setClearedDefaultProject(false);
      setChosenSectionId(defaults.sectionId);
    }
    if (toastMessage) showToast(toastMessage, {
      why: 'unseen',
      ...(createdIds.length === 1 && {
        actionLabel: '보기', onAction: () => router.push({ pathname: '/task/[id]', params: { id: createdIds[0] } }),
      }),
    });
    if (isKeepOpenOn) {
      setAdded((count) => count + countAdded);
      setLastAdded({ ids: createdIds, title: summaryTitle, count: countAdded });
      input.current?.focus();
    } else {
      closeSheet(false);
    }
  };

  const undoLastAdded = () => {
    if (!lastAdded) return;
    haptic.light();
    for (const id of lastAdded.ids) {
      actions.remove(id);
    }
    setAdded((count) => Math.max(0, count - lastAdded.count));
    setLastAdded(null);
    input.current?.focus();
  };

  const submitBatch = (asChecklist = checklistMode) => {
    if (stillListening()) return;
    if (pendingSave.current) return void finishSave();
    const checklist = asChecklist && !parent;
    const { accepted, rejected: invalid } = splitQuickBatch(multiLines.map(parseLine), checklist);
    if (accepted.some(line => line.parsedLine?.tags.some(isHiddenTag))) return showToast(kindCopy.reserved, { why: 'blocked' });
    if (!accepted.length) {
      setLengthError(true);
      return;
    }
    const common = notes.trim() ? notes : null;
    if (checklist) {
      const [head, ...rest] = accepted;
      const parentId = createSingleLine(head, 0, common);
      rest.forEach((line, index) => createSingleLine(line, index, null, parentId));
      acknowledge(() => afterSubmit(
        [parentId], head.rawLine, 1,
        isKeepOpenOn ? undefined : `‘${head.rawLine}’${josa(head.rawLine, '와/과')} 하위 작업 ${rest.length}개를 추가했어요.`,
      ));
      return;
    }
    const ids = accepted.map((line, index) => createSingleLine(line, index, common));
    acknowledge(() => {
      if (invalid.length) {
        clearSavedQuickAddDraft();
        setInputState(resetInput(invalid.map(line => line.rawLine).join('\n')));
        setCursor(null);
        setLastAdded(null);
        setAdded(count => count + ids.length);
        setLengthError(true);
        input.current?.focus();
        return;
      }
      afterSubmit(ids, `할 일 ${ids.length}개`, ids.length, isKeepOpenOn ? undefined : `할 일 ${ids.length}개를 추가했어요.`);
    });
  };

  const submit = () => {
    if (stillListening()) return;
    if (pendingSave.current) return void finishSave();
    if (isMultiLine) return submitBatch();
    const singleSource = checklistMode ? firstLine : text;
    const plainTitle = plainText ? singleSource.trim() : '';
    if (!parsed && !plainTitle) {
      haptic.warning();
      return;
    }
    const title = plainTitle || parsed!.title;
    if (!validQuickTitle(title)) {
      setLengthError(true);
      return;
    }
    const fallbackToday = !(parsed?.due_at) && defaultsToToday && !undated;
    const parsedDue = parsed?.due_at ?? null;
    const due_at = fallbackToday ? instantFor(defaultDate, null, timezone) : parsedDue;
    const allDay = fallbackToday ? true : (parsed?.all_day ?? true);
    const isTimed = !!due_at && !allDay;
    const matchedProj = parsed?.project ? projects?.find((p) => p.name.toLowerCase() === parsed.project!.toLowerCase()) : undefined;
    const projectId = parent ? null : (matchedProj ? matchedProj.id : (parsed?.project ? null : effectiveDefaultProjectId));
    const sectionId = !parent && projectId && projectId === activeProject?.id ? effectiveSectionId : null;
    const siblings = tasks.filter((task) => (parent
      ? task.parent_task_id === parent.id
      : !task.parent_task_id && task.project_id === projectId));
    if (parsed?.tags.some(isHiddenTag)) return showToast(kindCopy.reserved, { why: 'blocked' });
    const createdId = actions.create({
      taskKind: kindOverride,
      ...(recovery ? { batchLine: { text: singleSource, plainText } } : {}),
      input: {
        title,
        notes: notes.trim() ? notes : null,
        priority: parsed?.priority ?? 4,
        timezone,
        position: nextPosition(siblings),
        ...(due_at ? { due_at, all_day: allDay } : {}),
        ...(parsed?.recurrence_rule ? { recurrence_rule: parsed.recurrence_rule, recurrence_mode: parsed.recurrence_mode } : {}),
        ...(parsed?.recurrence_local_time ? { recurrence_local_time: parsed.recurrence_local_time } : {}),
        ...(parsed?.duration_minutes ? { duration_minutes: parsed.duration_minutes } : {}),
        ...(parent ? { parent_task_id: parent.id } : {
          ...(projectId ? { project_id: projectId } : {}),
          ...(sectionId ? { section_id: sectionId } : {}),
        }),
      },
      projectName: parent || matchedProj ? null : (parsed?.project ?? null),
      tagNames: parsed?.tags ?? [],
    });
    const savedReminder = normalizeReminderForMode(reminderChoice, isTimed);
    if (savedReminder !== undefined) {
      setTaskReminder(createdId, savedReminder);
    }
    if (validAfterChoice && !parent) setTaskLink(createdId, validAfterChoice);
    const when = due_at ? formatDue({ due_at, timezone, all_day: allDay }, personalPrefs.timeFormat, personalPrefs.dayStartHour) : null;
    const seen = !parent && !!due_at && defaults.shownDay === dueDate({ due_at, timezone })?.toString();
    acknowledge(() => afterSubmit([createdId], title, 1, isKeepOpenOn || seen ? undefined : (when ? when + ' · ' + title : title + ' 추가했어요.')));
  };

  const effectiveCursor = cursor === null ? text.length : Math.min(cursor, text.length);
  const mention = useMemo(
    () => (plainText || (!checklistMode && isMultiLine) ? null : activeMention(text, effectiveCursor)),
    [text, effectiveCursor, isMultiLine, checklistMode, plainText],
  );
  const suggestions = useMemo(() => {
    if (!mention) return [];
    const pool = mention.kind === 'project' ? (projects ?? []).map((item) => item.name) : (tags ?? []).map((item) => item.name);
    return matchNames(pool, mention.query);
  }, [mention, projects, tags]);
  const mentionKey = mention ? `${mention.kind}:${mention.query}` : '';
  const [lastMentionKey, setLastMentionKey] = useState(mentionKey);
  if (mentionKey !== lastMentionKey) {
    setLastMentionKey(mentionKey);
    setSuggestionIndex(0);
  }
  const activeSuggestion = suggestions.length ? Math.min(suggestionIndex, suggestions.length - 1) : -1;

  const applyPickedDate = (pickedDate: PlainDate | null) => {
    haptic.tap();
    setPlainText(false);
    closePane();
    if (pickedDate === null) {
      updateAnalysisLine((current, lineTokens) => removeTokens(current, lineTokens, (t) => t.kind === 'date' || t.kind === 'time' || t.kind === 'recurrence'));
      setUndated(true);
    } else {
      setUndated(false);
      const phrase = datePhrase(pickedDate, todayDate);
      updateAnalysisLine((current, lineTokens) => isMultiLine && !checklistMode && hasAnchoredDate(lineTokens) ? current : applyScheduleWord(current, phrase, 'date', lineTokens));
    }
    input.current?.focus();
  };

  const applyPickedTime = (word: string | null) => {
    haptic.tap();
    setPlainText(false);
    setCustomTimeOpen(false);
    setCustomTimeText('');
    if (word === null) {
      updateAnalysisLine((current, lineTokens) => removeTokens(current, lineTokens, (t) => t.kind === 'time'));
    } else {
      updateAnalysisLine((current, lineTokens) => applyScheduleWord(current, word, 'time', lineTokens));
    }
  };

  const parsedCustomTime = customTimeOpen ? parseTypedTime(customTimeText, draftMinutes, personalPrefs.timeFormat) : null;
  const applyCustomTime = () => {
    if (parsedCustomTime === null) {
      haptic.warning();
      return;
    }
    applyPickedTime(timeInputText(parsedCustomTime, personalPrefs.timeFormat));
  };

  const applyPickedDuration = (word: string | null, minutes?: number) => {
    haptic.tap();
    setPlainText(false);
    if (word === null || (minutes !== undefined && draft?.duration_minutes === minutes)) {
      updateAnalysisLine((current, lineTokens) => clearDuration(current, lineTokens));
    } else {
      updateAnalysisLine((current, lineTokens) => applyScheduleWord(current, word, 'duration', lineTokens));
    }
  };

  const applyPickedRepeat = (word: string | null, rule?: string) => {
    haptic.tap();
    setPlainText(false);
    if (word === null || (rule !== undefined && draft?.recurrence_rule === rule)) {
      updateAnalysisLine((current, lineTokens) => removeTokens(current, lineTokens, (t) => t.kind === 'recurrence'));
    } else {
      setUndated(false);
      updateAnalysisLine((current, lineTokens) => applyScheduleWord(current, word, 'recurrence', lineTokens));
    }
  };

  const toggleCalendarPane = () => {
    if (openPane === 'calendar') {
      closePane();
      input.current?.focus();
      return;
    }
    const initialDate = draftPlainDate ?? todayDate;
    setCalendarCursor(initialDate);
    setCalendarMonth(initialDate.toPlainYearMonth());
    setCustomTimeOpen(false);
    setCustomTimeText('');
    setOpenPane('calendar');
    blurActiveInput();
    input.current?.blur();
    notesInput.current?.blur();
  };

  const togglePane = (pane: Exclude<OpenPane, null | 'calendar'>) => {
    haptic.tap();

    setCustomTimeOpen(false);
    setCustomTimeText('');
    setCalendarCursor(null);
    setCalendarMonth(null);
    setOpenPane((cur) => (cur === pane ? null : pane));
    if (pane === 'priority') input.current?.focus();
  };

  const moveCalendarCursor = (days: number) => {
    const base = calendarCursor ?? draftPlainDate ?? todayDate;
    const next = days < 0 ? base.subtract({ days: -days }) : base.add({ days });
    setCalendarCursor(next);
    setCalendarMonth(next.toPlainYearMonth());
  };

  const toggleNotes = () => {
    if (openPane === 'calendar') closePane();
    const next = !showNotes;
    setShowNotes(next);
    if (notesFocusTimer.current) {
      clearTimeout(notesFocusTimer.current);
      notesFocusTimer.current = null;
    }
    if (next) {
      notesFocusTimer.current = setTimeout(() => {
        notesFocusTimer.current = null;
        notesInput.current?.focus();
      }, 40);
    } else {
      input.current?.focus();
    }
  };

  const toggleChecklistMode = () => {
    haptic.tap();
    closePane();
    setChecklistMode((on) => !on);
    input.current?.focus();
  };

  const appendChecklistLine = () => {
    haptic.tap();
    updateText((current) => (current.endsWith('\n') ? current : current + '\n'));
    setCursor(null);
    input.current?.focus();
  };

  const removeChecklistItem = (rawLineIndex: number) => {
    haptic.tap();
    updateText((current) => removeChecklistEntry(current, rawLineIndex));
    setCursor(null);
  };

  const openAiOrganize = () => {
    if (stillListening()) return;
    haptic.tap();
    const memo = text.trim();
    closeSheet(true);
    const saved = drafts.get(key);
    router.push({ pathname: AI_ROUTES.organize, params: { text: memo, draftId: saved ? String(saved.savedAt) : '' } });
  };

  const handleOpenTemplates = () => {
    haptic.tap();
    const context = {
      projectId: activeProject?.id ?? effectiveDefaultProjectId,
      sectionId: effectiveSectionId,
      dueToday: defaultsToToday && !undated,
      dueDate: draftDateKey ?? undefined,
    };
    closeSheet(true);
    onOpenTemplates(context);
  };

  const applyPresetChip = (preset: string) => {
    haptic.tap();
    setPlainText(false);
    closePane();
    const trimmed = preset.trim();
    if (!trimmed) return;
    if (trimmed.startsWith('#') && trimmed.length > 1 && !/\s/.test(trimmed.replace(/^#"[^"]*"$/, ''))) {
      setClearedDefaultProject(false);
      updateAnalysisLine((current, lineTokens) => applyProject(current, trimmed.slice(1).replace(/^"|"$/g, ''), lineTokens));
      input.current?.focus();
      return;
    }
    if (trimmed.startsWith('@') && trimmed.length > 1 && !/\s/.test(trimmed.replace(/^@"[^"]*"$/, ''))) {
      updateAnalysisLine((current, lineTokens) => toggleTag(current, trimmed.slice(1).replace(/^"|"$/g, ''), lineTokens));
      input.current?.focus();
      return;
    }
    try {
      const probe = analyzeTask({ text: '작업 ' + trimmed, timezone }, { draft: true });
      if (probe.tokens.length > 1) {
        if (probe.tokens.some((token) => token.kind === 'date')) setUndated(false);
        if (probe.tokens.some((token) => token.kind === 'project')) setClearedDefaultProject(false);
        // The line is edited in the parser's NFC coordinates, so the native (possibly NFD) cursor is converted to match.
        const lineCursor = !checklistMode && !isMultiLine && cursor !== null ? (plainText ? cursor : text.slice(0, cursor).normalize('NFC').length) : undefined;
        updateAnalysisLine((current, lineTokens) => isMultiLine && !checklistMode && probe.tokens.some((t) => t.kind === 'date') && hasAnchoredDate(lineTokens)
          ? current : applyPresetTokens(current, trimmed, lineTokens, probe.tokens, lineCursor));
        input.current?.focus();
        return;
      }
      const firstKind = probe.tokens[0]?.kind;
      if (firstKind === 'date' || firstKind === 'time' || firstKind === 'duration' || firstKind === 'recurrence') {
        if (firstKind === 'date') setUndated(false);
        // The line is edited in the parser's NFC coordinates, so the native (possibly NFD) cursor is converted to match.
        const lineCursor = !checklistMode && !isMultiLine && cursor !== null ? (plainText ? cursor : text.slice(0, cursor).normalize('NFC').length) : undefined;
        updateAnalysisLine((current, lineTokens) => isMultiLine && !checklistMode && firstKind === 'date' && hasAnchoredDate(lineTokens)
          ? current : applyScheduleWord(current, trimmed, firstKind, lineTokens, lineCursor));
        input.current?.focus();
        return;
      }
      if (firstKind === 'priority') {
        updateAnalysisLine((current, lineTokens) => applyPriority(current, probe.task.priority, lineTokens));
        input.current?.focus();
        return;
      }
      if (firstKind === 'project' && probe.task.project) {
        setClearedDefaultProject(false);
        updateAnalysisLine((current, lineTokens) => applyProject(current, probe.task.project!, lineTokens));
        input.current?.focus();
        return;
      }
      if (firstKind === 'tag' && probe.task.tags[0]) {
        updateAnalysisLine((current, lineTokens) => toggleTag(current, probe.task.tags[0], lineTokens));
        input.current?.focus();
        return;
      }
    } catch {
      // Fall through to plain append.
    }
    updateAnalysisLine((current) => (current && !/\s$/.test(current) ? current + ' ' : current) + trimmed + ' ');
    input.current?.focus();
  };

  const pickProjectFromPane = (name: string | null) => {
    haptic.tap();
    setPlainText(false);
    if (name === null) {
      setClearedDefaultProject(true);
      setChosenSectionId(null);
      updateAnalysisLine((current, lineTokens) => applyProject(current, null, lineTokens));
    } else {
      setClearedDefaultProject(false);
      updateAnalysisLine((current, lineTokens) => applyProject(current, name, lineTokens));
    }
    closePane();
    input.current?.focus();
  };

  const pickTagFromPane = (name: string) => {
    haptic.tap();
    setPlainText(false);
    updateAnalysisLine((current, lineTokens) => toggleTag(current, name, lineTokens));
    input.current?.focus();
  };

  const pickPriority = (priority: Priority) => {
    haptic.tap();
    setPlainText(false);
    updateAnalysisLine((current, lineTokens) => applyPriority(current, priority, lineTokens));
    closePane();
    input.current?.focus();
  };

  const pickSuggestion = (name: string) => {
    if (!mention) return;
    haptic.tap();
    // The mention's offsets belong to the rendered text: a newer text keeps what was typed.
    const shown = text;
    updateText((current) => (current === shown ? applyMention(current, mention, name) : current));
    setCursor(null);
    setSuggestionIndex(0);
    input.current?.focus();
  };

  const stripToken = (predicate: (token: TaskToken) => boolean) => {
    updateAnalysisLine((current, lineTokens) => removeTokens(current, lineTokens, predicate));
    input.current?.focus();
  };

  useInputCapture({
    tab: suggestions.length > 0,
    arrows: suggestions.length > 0 || (openPane === 'calendar' && !customTimeOpen),
    enabled: true,
  });

  useKeyHandler((event) => {
    if (matchesCombo(event, 'escape')) {
      if (customTimeOpen) {
        setCustomTimeOpen(false);
        setCustomTimeText('');
      } else if (openPane !== null) {
        closePane();
        input.current?.focus();
      } else {
        closeSheet(true);
      }
      return true;
    }
    if (matchesCombo(event, 'mod+shift+enter')) {
      if (isMultiLine && !parent) submitBatch(true);
      else submit();
      return true;
    }
    if (matchesCombo(event, 'mod+enter')) {
      submit();
      return true;
    }
    if (pendingSave.current) return true;
    if (openPane === 'calendar' && !event.editing) {
      if (matchesCombo(event, 'arrowleft')) { moveCalendarCursor(-1); return true; }
      if (matchesCombo(event, 'arrowright')) { moveCalendarCursor(1); return true; }
      if (matchesCombo(event, 'arrowup')) { moveCalendarCursor(-7); return true; }
      if (matchesCombo(event, 'arrowdown')) { moveCalendarCursor(7); return true; }
      if (matchesCombo(event, 'enter')) {
        applyPickedDate(calendarCursor ?? draftPlainDate ?? todayDate);
        return true;
      }
    }
    if (openPane !== 'calendar' && suggestions.length > 0) {
      if (matchesCombo(event, 'arrowdown') || matchesCombo(event, 'ctrl+j')) {
        const next = moveCursor(activeSuggestion, 1, suggestions.length);
        if (next >= 0) setSuggestionIndex(next);
        return true;
      }
      if (matchesCombo(event, 'arrowup')) {
        const next = moveCursor(activeSuggestion, -1, suggestions.length);
        if (next >= 0) setSuggestionIndex(next);
        return true;
      }
      if (matchesCombo(event, 'tab')) {
        const picked = suggestions[activeSuggestion >= 0 ? activeSuggestion : 0];
        if (picked) pickSuggestion(picked);
        return true;
      }
    }
    if (matchesCombo(event, 'alt+1')) { pickPriority(1); return true; }
    if (matchesCombo(event, 'alt+2')) { pickPriority(2); return true; }
    if (matchesCombo(event, 'alt+3')) { pickPriority(3); return true; }
    if (matchesCombo(event, 'alt+4')) { pickPriority(4); return true; }
    if (matchesCombo(event, 'alt+d')) { haptic.tap(); toggleCalendarPane(); return true; }
    if (matchesCombo(event, 'alt+p')) { togglePane('priority'); return true; }
    if (matchesCombo(event, 'alt+m')) { haptic.tap(); toggleNotes(); return true; }
    if (matchesCombo(event, 'alt+k')) {
      const next = !isKeepOpenOn;
      toggleKeepOpen();
      say(next ? '연속 추가를 켰어요.' : '연속 추가를 껐어요.');
      return true;
    }
    if (matchesCombo(event, 'alt+t')) {
      haptic.tap();
      setPlainText((on) => !on);
      closePane();
      input.current?.focus();
      return true;
    }
    if (REMINDERS_SUPPORTED && matchesCombo(event, 'alt+r')) {
      togglePane('reminder');
      return true;
    }
    if (matchesCombo(event, 'alt+o')) { applyPickedDate(todayDate); return true; }
    if (matchesCombo(event, 'alt+n')) { applyPickedDate(todayDate.add({ days: 1 })); return true; }
    if (!parent && matchesCombo(event, 'alt+i')) { openAiOrganize(); return true; }
    if (!event.editing) return true;
    return false;
  }, { priority: KEY_PRIORITY.quickAdd });

  const due = draftDue
    ? formatDue({ due_at: draftDue, timezone, all_day: draft?.all_day ?? true }, personalPrefs.timeFormat, personalPrefs.dayStartHour)
    : null;
  const repeat = describeRecurrence(draft?.recurrence_rule ?? null, draft?.recurrence_mode);
  const durationLabel = draft?.duration_minutes ? formatDurationMinutes(draft.duration_minutes) : null;
  const isNewProject = !!draft?.project
    && !projects?.some((project) => project.name.toLowerCase() === draft.project!.toLowerCase());
  const defaultProjectName = !draft?.project && effectiveDefaultProjectId
    ? projects?.find((project) => project.id === effectiveDefaultProjectId)?.name
    : undefined;
  const selectedSectionName = effectiveSectionId ? availableSections.find((s) => s.id === effectiveSectionId)?.name : undefined;
  const quickReminders = isTimedDraft ? timedQuickReminders : allDayQuickReminders;
  const effectiveReminder = normalizeReminderForMode(reminderChoice, isTimedDraft);
  const reminderChipLabel = formatReminderChip(reminderChoice, isTimedDraft);
  const hasChips = !!draft && (due || durationLabel || repeat || draft.project || draft.tags.length > 0 || draft.priority < 4 || reminderChipLabel);
  const showParsedPills = (checklistMode || !isMultiLine) && (hasChips || defaultProjectName || reminderChipLabel || afterName || (defaultsToToday && !due));
  const retryOnly = saving === 'failed';
  const canSend = retryOnly || (!saving && !speaking && ((plainText ? !!text.trim() : !!parsed) || isMultiLine));
  const nextMonday = todayDate.add({ days: 8 - todayDate.dayOfWeek });
  const hasRawTokens = parsedTokens.length > 0 || plainText || !!result.error || isMultiLine;
  const hasAnyInput = text.trim().length > 0 || notes.trim().length > 0;
  const draftTagsLower = useMemo(() => new Set((draft?.tags ?? []).map((t) => t.toLowerCase())), [draft?.tags]);
  // Keep parsing off the opening frame. A fast first keystroke can use the same result without waiting on idle work.
  const presetLabels = personalPrefs.quickAddPresets;
  const readPresets = useMemo(() => {
    let items: (PresetMeta & { label: string })[] | undefined;
    return () => items ??= presetLabels.map((label) => ({ label, ...presetMetaFor(label, timezone) }));
  }, [presetLabels, timezone]);
  useEffect(() => {
    if (typeof requestIdleCallback !== 'function') return;
    const idle = requestIdleCallback(() => { readPresets(); });
    return () => cancelIdleCallback(idle);
  }, [readPresets]);
  const showPresets = !!text.trim() && !plainText && openPane === null;
  const presetItems = useMemo(
    () => showPresets ? readPresets().filter((item) => {
      if (defaultsToToday && !undated && item.label.trim() === defaultLabel) return false;
      if (item.kinds.has('date') && (typedDate || anchoredDate || bulkDateCount === 0)) return false;
      if (item.kinds.has('time') && (typedTime || isTimedDraft)) return false;
      if (item.kinds.has('priority') && (typedPriority || (draft && draft.priority < 4))) return false;
      if (item.kinds.has('duration') && (typedDuration || !!draft?.duration_minutes)) return false;
      if (item.kinds.has('recurrence') && (typedRecurrence || !!draft?.recurrence_rule)) return false;
      if (item.kinds.has('project') && (!!draft?.project || (item.projectName && activeProject?.name.toLowerCase() === item.projectName.toLowerCase()))) return false;
      if (item.tagNames.length > 0 && item.tagNames.every((tagName) => draftTagsLower.has(tagName.toLowerCase()))) return false;
      return true;
    }) : [],
    [
      readPresets, showPresets, defaultsToToday, undated, defaultLabel, bulkDateCount,
      typedDate, anchoredDate, typedTime, isTimedDraft, typedPriority, typedDuration, typedRecurrence,
      draft, activeProject?.name, draftTagsLower,
    ],
  );

  const keyboardHint = openPane === 'calendar'
    ? '↑↓←→ 이동 · Enter 선택 · Esc 닫기'
    : suggestions.length > 0
      ? '↑↓ 이동 · Tab 선택 · Esc 닫기'
      : checklistMode
        ? 'Enter 줄바꿈 · Ctrl+Enter 저장 · Esc 닫기'
        : 'Enter 추가 · Alt+M 메모 · Alt+1~4 우선순위 · Esc 닫기';

  const pillEnter = reduced ? undefined : ZoomIn.duration(140);

  return (
    <KeyboardAvoidingView behavior="padding" style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Animated.View
        entering={reduced ? undefined : FadeIn.duration(140)}
        exiting={reduced ? undefined : FadeOut.duration(120)}
        style={StyleSheet.absoluteFill}>
        <Pressable
          accessibilityLabel="빠른 추가 닫기" style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }]}
          onPress={() => closeSheet(true)} />
      </Animated.View>
      <View style={{ flex: 1, justifyContent: 'flex-end' }} pointerEvents="box-none">
        <ToastHost inSheet="above" />
      </View>
      <Animated.View
        // Web entry effects hide the field at mount, so autoFocus would leave the cursor on +.
        entering={reduced || Platform.OS === 'web' ? undefined : FadeInDown.duration(180)}
        style={[
          styles.bar,
          {
            backgroundColor: colors.surfaceElevated,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: colors.border,
            paddingBottom: Math.max(insets.bottom, space.md),
          },
          elevation(colors, 2),
          frame,
        ]}>
        <View style={styles.topRow}>
          <Txt variant="bodyStrong" accessibilityRole="header" numberOfLines={1} style={{ flex: 1 }}>
            {parent
              ? `하위 작업 · ${parent.title}`
              : checklistMode ? '체크리스트' : '새 할 일'}
          </Txt>
          {added > 0 && !lastAdded ? <Txt variant="meta" tone="muted" tabular>{added}개 추가됨</Txt> : null}
          {hasAnyInput && !retryOnly ? (
            <Pressable
              disabled={!!saving} accessibilityRole="button" accessibilityLabel="입력 내용 지우기" hitSlop={6}
              onPress={clearDraft}
              style={({ pressed }) => [styles.clearDraftBtn, { opacity: pressed ? 0.6 : 1 }]}>
              <Txt variant="caption" tone="faint" style={{ fontWeight: '600' }}>지우기</Txt>
            </Pressable>
          ) : null}
          {parent || retryOnly ? null : (
            <Pressable
              disabled={!!saving} accessibilityRole="button" accessibilityLabel="AI로 정리"
              onPress={openAiOrganize}
              style={({ pressed }) => [styles.topPill, { backgroundColor: colors.surfaceMuted, opacity: pressed ? 0.65 : 1 }]}>
              <AiIcon size={14} color={colors.textMuted} />
              <Txt variant="caption" tone="muted" style={{ fontWeight: '600' }}>AI로 정리</Txt>
            </Pressable>
          )}
          <IconButton name="x" label="닫기" size={18} color={colors.textMuted} onPress={() => closeSheet(true)} style={{ width: 36, height: 36 }} />
        </View>

        {!hasAnyInput && rejected && !parent && !defaults.initialText ? (
          <View style={[styles.plainHint, { backgroundColor: colors.surfaceMuted, marginBottom: space.sm }]}>
            <Pressable accessibilityRole="button" style={{ flex: 1 }} onPress={() => reopenDraft({
              rejected, initialText: rejected.text, initialKeepOpen: false,
              parentTaskId: rejected.parentTaskId ?? undefined,
              projectId: rejected.projectId, sectionId: rejected.sectionId,
            })}>
              <Txt variant="small" tone="accent" numberOfLines={1}>추가하지 못한 항목 수정 · {rejected.text}</Txt>
            </Pressable>
            <IconButton name="x" label="추가하지 못한 항목 삭제" size={16} onPress={() => discardRejectedLine(rejected)} />
          </View>
        ) : null}
        {!hasAnyInput && !restored && otherDraft && !parent && !defaults.initialText ? (
          <Pressable accessibilityRole="button" onPress={() => reopenDraft(otherDraft.defaults)}
            style={[styles.plainHint, { backgroundColor: colors.surfaceMuted, marginBottom: space.sm }]}>
            <Icon name="edit-2" size={14} color={colors.textMuted} />
            <Txt variant="caption" tone="accent" numberOfLines={1} style={{ flex: 1 }}>
              초안 이어쓰기 · {otherDraft.text || otherDraft.notes}
            </Txt>
          </Pressable>
        ) : null}
        {retryOnly ? <Txt numberOfLines={4} selectable>{text}</Txt> : null}
        <VoiceStrip target={speech} stop style={styles.voiceStrip} />
        <ScrollView style={{ maxHeight: windowHeight * 0.62, display: retryOnly ? 'none' : 'flex' }}
          keyboardShouldPersistTaps="always" nestedScrollEnabled pointerEvents={saving ? 'none' : 'auto'}>
        <View style={styles.inputRow}>
          <View style={styles.inputBox}>
            <HighlightInput
              ref={input}
              editable={!saving}
              value={text}
              onChangeText={(next) => {
                if (voice?.typed(speech, next)) return;
                setLengthError(false);
                // Exactly what the keyboard sent: a composing syllable is never normalized or rewritten here.
                setInputState((current) => changeInput(current, next));
                if (lastAdded && next.trim()) setLastAdded(null);
              }}
              onSelectionChange={(event) => {
                setCursor(event.nativeEvent.selection.end);
              }}
              tokens={checklistMode && text.includes('\n') ? [] : highlightTokens}
              palette={palette}
              disableHighlight={plainText}
              multilineEnter={checklistMode}
              autoFocus
              onSubmitEditing={submit}
              onFocus={() => { if (openPane === 'calendar') closePane(); }}
              placeholder={
                parent
                  ? '하위 작업'
                  : checklistMode
                    ? '제목 (엔터로 항목 추가)'
                    : '할 일 입력'
              }
              accessibilityLabel="할 일 입력" />
          </View>
          <VoiceButton target={speech} disabled={!!saving} />
        </View>

        {showNotes ? (
          <TextInput
            ref={notesInput}
            value={notes} editable={!saving} onChangeText={setNotes} multiline maxLength={10000}
            onFocus={() => { if (openPane === 'calendar') closePane(); }}
            placeholder={isMultiLine ? (checklistMode ? '상위 할 일 메모' : '공통 메모') : '메모'} placeholderTextColor={colors.textFaint} accessibilityLabel="메모"
            style={[type.small, styles.notesInput, { backgroundColor: colors.surfaceMuted, color: colors.text }]} />
        ) : null}

        {plainText ? (
          <View style={[styles.plainHint, { backgroundColor: colors.surfaceMuted }]}>
            <Icon name="type" size={13} color={colors.textMuted} />
            <Txt variant="caption" tone="muted" style={{ flex: 1 }}>입력 자동 인식 꺼짐</Txt>
            <Pressable hitSlop={8} onPress={() => setPlainText(false)}>
              <Txt variant="caption" tone="accent" style={{ fontWeight: '600' }}>켜기</Txt>
            </Pressable>
          </View>
        ) : null}

        {isMultiLine && !parent ? (
          <View style={[styles.multiBox, { backgroundColor: colors.surfaceMuted }]}>
            <View style={{ flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' }}>
              <Chip icon="layers" label={'할 일 ' + multiLines.length + '개'} selected={!checklistMode}
                onPress={() => setChecklistMode(false)} />
              <Chip icon="git-merge" label={'체크리스트 (' + (multiLines.length - 1) + ')'} selected={checklistMode}
                onPress={() => setChecklistMode(true)} />
            </View>
          </View>
        ) : null}
        {checklistMode ? (
          <View style={[styles.checklistBox, { backgroundColor: colors.surfaceMuted }]}>
            <View style={styles.checklistHeader}>
              <Icon name="check-square" size={13} color={colors.accentText} />
              <Txt variant="caption" tone="muted" style={{ flex: 1 }} tabular>
                {multiLines.length >= 2
                  ? `하위 작업 ${multiLines.length - 1}개`
                  : '체크리스트'}
              </Txt>
              <Pressable hitSlop={6} onPress={appendChecklistLine} accessibilityRole="button" accessibilityLabel="체크리스트 줄 추가">
                <Txt variant="caption" tone="accent" style={{ fontWeight: '600' }}>+ 항목</Txt>
              </Pressable>
            </View>
            {checklistEntries.length >= 2 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={{ gap: 6 }}>
                {checklistEntries.slice(1).map((entry) => (
                  <View
                    key={entry.lineIndex}
                    style={[styles.checklistChip, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                    <Txt variant="caption" numberOfLines={1} style={{ maxWidth: 150 }}>{entry.text}</Txt>
                    <Pressable
                      hitSlop={6}
                      accessibilityRole="button"
                      accessibilityLabel={`${entry.text} 항목 지우기`}
                      onPress={() => removeChecklistItem(entry.lineIndex)}>
                      <Icon name="x" size={11} color={colors.textFaint} />
                    </Pressable>
                  </View>
                ))}
              </ScrollView>
            ) : null}
          </View>
        ) : null}

        {lengthError && text.trim() ? (
          <Txt variant="small" tone="danger" accessibilityLiveRegion="polite">
            {isMultiLine ? '각 제목을 500자 이내로 줄여 주세요.' : '제목을 500자 이내로 줄여 주세요.'}
          </Txt>
        ) : result.error ? (
          <View style={styles.errorRow}>
            <Txt variant="small" tone="danger" style={{ flex: 1 }} accessibilityLiveRegion="polite">{result.error}</Txt>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="입력 자동 인식 끄기"
              hitSlop={8}
              onPress={() => {
                haptic.tap();
                setPlainText(true);
                closePane();
                input.current?.focus();
              }}>
              <Txt variant="caption" tone="accent" style={{ fontWeight: '600' }}>입력 자동 인식 끄기</Txt>
            </Pressable>
          </View>
        ) : null}

        {suggestions.length > 0 && mention ? (
          <ScrollView
            horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always"
            contentContainerStyle={{ gap: 6, paddingTop: space.sm }}>
            {suggestions.map((name, index) => {
              const highlighted = keyboardMode && index === activeSuggestion;
              return (
                <Pressable
                  key={name} accessibilityRole="button" accessibilityLabel={(mention.kind === 'project' ? '목록 ' : '태그 ') + name}
                  accessibilityState={{ selected: highlighted }}
                  onPress={() => pickSuggestion(name)}
                  style={({ pressed }) => [
                    styles.suggestion,
                    highlighted
                      ? { backgroundColor: colors.accentSoft, borderWidth: 1, borderColor: colors.accent }
                      : { backgroundColor: colors.surfaceMuted, borderWidth: 1, borderColor: 'transparent' },
                    { opacity: pressed ? 0.6 : 1 },
                  ]}>
                  <Icon name={mention.kind === 'project' ? 'hash' : 'tag'} size={12} color={highlighted ? colors.accentText : colors.textMuted} />
                  <Txt variant="smallStrong" tone={highlighted ? 'accent' : 'default'}>{name}</Txt>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        {openPane === 'calendar' ? (
          <ScrollView
            style={[styles.paneBox, { backgroundColor: colors.surfaceMuted, maxHeight: Math.min(440, windowHeight * 0.46) }]}
            contentContainerStyle={{ gap: space.xs }}
            keyboardShouldPersistTaps="always"
            showsVerticalScrollIndicator={false}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={{ gap: 6 }}>
              <Chip icon="sun" label={bulkDateCount === null ? '오늘' : '오늘 · ' + bulkDateCount + '개'} selected={!!draftPlainDate && draftPlainDate.equals(todayDate)} onPress={() => applyPickedDate(todayDate)} />
              <Chip icon="sunrise" label={bulkDateCount === null ? '내일' : '내일 · ' + bulkDateCount + '개'} selected={!!draftPlainDate && draftPlainDate.equals(todayDate.add({ days: 1 }))} onPress={() => applyPickedDate(todayDate.add({ days: 1 }))} />
              <Chip icon="arrow-right" label={bulkDateCount === null ? '다음 주' : '다음 주 · ' + bulkDateCount + '개'} selected={!!draftPlainDate && draftPlainDate.equals(nextMonday)} onPress={() => applyPickedDate(nextMonday)} />
              <Chip icon="slash" label={bulkDateCount === null ? '날짜 없음' : '모두 날짜 없음'} selected={!draftPlainDate} onPress={() => applyPickedDate(null)} />
            </ScrollView>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={{ gap: 6, paddingTop: 2 }}>
              <Chip
                icon="edit-2"
                label="시간 입력"
                selected={customTimeOpen}
                onPress={() => {
                  if (customTimeOpen) {
                    setCustomTimeOpen(false);
                    setCustomTimeText('');
                  } else {
                    setCustomTimeText(draftMinutes !== null ? timeInputText(draftMinutes, personalPrefs.timeFormat) : '');
                    setCustomTimeOpen(true);
                  }
                }} />
              {quickTimePresets.map((tp) => (
                <Chip
                  key={tp.label}
                  icon="clock"
                  label={personalPrefs.timeFormat === '24h' ? formatTime(tp.minutes, '24h') : tp.label}
                  selected={draftMinutes === tp.minutes}
                  onPress={() => applyPickedTime(draftMinutes === tp.minutes ? null : tp.word)} />
              ))}
              {isTimedDraft ? (
                <Chip icon="slash" label="시간 없음" onPress={() => applyPickedTime(null)} />
              ) : null}
              {REMINDERS_SUPPORTED ? (
                <Chip
                  icon={effectiveReminder === 'off' ? 'bell-off' : 'bell'}
                  label={reminderChipLabel ?? '알림'}
                  selected={reminderChoice !== undefined}
                  onPress={() => togglePane('reminder')} />
              ) : null}
            </ScrollView>
            {customTimeOpen ? (
              <View style={{ gap: 4, paddingTop: 2 }}>
                <View style={styles.customTimeRow}>
                  <TextInput
                    value={customTimeText}
                    onChangeText={setCustomTimeText}
                    autoFocus
                    selectTextOnFocus
                    maxLength={16}
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="done"
                    onSubmitEditing={applyCustomTime}
                    placeholder="17:30, 오후 5시 반, 정오"
                    placeholderTextColor={colors.textFaint}
                    accessibilityLabel="시간 직접 입력"
                    style={[
                      type.smallStrong,
                      styles.customTimeInput,
                      {
                        backgroundColor: colors.surface,
                        borderColor: customTimeText.trim() && parsedCustomTime === null ? colors.danger : colors.border,
                        color: colors.text,
                      },
                    ]} />
                  <Button
                    label="적용"
                    kind="secondary"
                    disabled={parsedCustomTime === null}
                    onPress={applyCustomTime}
                    style={{ minHeight: 36, paddingHorizontal: space.md }} />
                </View>
                {customTimeText.trim() ? (
                  <Txt variant="caption" tone={parsedCustomTime !== null ? 'accent' : 'danger'}>
                    {parsedCustomTime !== null ? formatTime(parsedCustomTime, personalPrefs.timeFormat) : '예: 17:30, 오후 5시 반, 정오'}
                  </Txt>
                ) : null}
              </View>
            ) : null}
            <MonthCalendar
              initial={draftPlainDate ?? todayDate}
              month={calendarMonth ?? (calendarCursor ?? draftPlainDate ?? todayDate).toPlainYearMonth()}
              selected={calendarCursor ?? draftPlainDate}
              today={todayDate}
              onMonthChange={setCalendarMonth}
              onSelect={applyPickedDate} />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={{ gap: 6 }}>
              {quickDurationPresets.map((dp) => (
                <Chip
                  key={dp.label}
                  icon="watch"
                  label={dp.label}
                  selected={draft?.duration_minutes === dp.minutes}
                  onPress={() => applyPickedDuration(dp.word, dp.minutes)} />
              ))}
              {draft?.duration_minutes ? (
                <Chip icon="slash" label="소요 시간 없음" onPress={() => applyPickedDuration(null)} />
              ) : null}
            </ScrollView>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={{ gap: 6 }}>
              {quickRepeatPresets.map((rp) => (
                <Chip
                  key={rp.label}
                  icon="repeat"
                  label={rp.label}
                  selected={draft?.recurrence_rule === rp.rule}
                  onPress={() => applyPickedRepeat(rp.word, rp.rule)} />
              ))}
              {draft?.recurrence_rule ? (
                <Chip icon="slash" label="반복 없음" onPress={() => applyPickedRepeat(null)} />
              ) : null}
            </ScrollView>
          </ScrollView>
        ) : null}

        {openPane === 'project' && !parent ? (
          <View style={[styles.paneBox, { backgroundColor: colors.surfaceMuted }]}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={{ gap: 6 }}>
              <Chip
                icon="inbox" label="미분류" selected={!activeProject && !draft?.project}
                onPress={() => pickProjectFromPane(null)} />
              {orderedProjects.map((proj) => (
                <Chip
                  key={proj.id}
                  icon={projectMeta[proj.id]?.icon ?? 'hash'}
                  color={listColor(projectMeta[proj.id]?.color, isDark)}
                  label={proj.name}
                  selected={activeProject?.id === proj.id}
                  onPress={() => pickProjectFromPane(proj.name)} />
              ))}
            </ScrollView>
            {availableSections.length > 0 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={{ gap: 6, paddingTop: 4 }}>
                <Chip
                  icon="minus" label="섹션 없음" selected={!effectiveSectionId}
                  onPress={() => setChosenSectionId(null)} />
                {availableSections.map((section) => (
                  <Chip
                    key={section.id} icon="bookmark" label={section.name}
                    selected={effectiveSectionId === section.id}
                    onPress={() => setChosenSectionId(section.id)} />
                ))}
              </ScrollView>
            ) : null}
          </View>
        ) : null}

        {openPane === 'tag' ? (
          <View style={[styles.paneBox, { backgroundColor: colors.surfaceMuted }]}>
            {tags && tags.length > 0 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={{ gap: 6 }}>
                {tags.map((tag) => {
                  const selectedTag = !!draft?.tags.some((t) => t.toLowerCase() === tag.name.toLowerCase());
                  return (
                    <Chip
                      key={tag.id}
                      icon="tag"
                      label={tag.name}
                      selected={selectedTag}
                      onPress={() => pickTagFromPane(tag.name)} />
                  );
                })}
              </ScrollView>
            ) : (
              <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4 }}>
                <Pressable
                  hitSlop={6}
                  onPress={() => {
                    closePane();
                    updateAnalysisLine((current) => (current && !/\s$/.test(current) ? current + ' ' : current) + '@');
                    input.current?.focus();
                  }}>
                  <Txt variant="caption" tone="accent" style={{ fontWeight: '600' }}>@ 입력</Txt>
                </Pressable>
              </View>
            )}
          </View>
        ) : null}

        {openPane === 'priority' ? (
          <View style={{ marginTop: space.sm }}>
            <PriorityPicker value={draft?.priority ?? 4} onChange={pickPriority} />
          </View>
        ) : null}

        {openPane === 'reminder' ? (
          <ScrollView
            horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always"
            contentContainerStyle={{ gap: 6, paddingTop: space.sm }}>
            {quickReminders.map((option) => (
              <Chip
                key={option.label}
                icon={option.value === 'off' ? 'bell-off' : 'bell'}
                label={option.label}
                selected={effectiveReminder === option.value}
                onPress={() => {
                  setReminderChoice(option.value);
                  setOpenPane(null);
                  input.current?.focus();
                }} />
            ))}
          </ScrollView>
        ) : null}

        {openPane === 'after' ? (
          <ScrollView
            horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always"
            contentContainerStyle={{ gap: 6, paddingTop: space.sm }}>
            {validAfterChoice ? (
              <Chip
                icon="slash"
                label="먼저 끝낼 일 없음"
                onPress={() => {
                  setAfterChoice(undefined);
                  setOpenPane(null);
                  input.current?.focus();
                }} />
            ) : null}
            {startChoices.map((choice) => (
              <Chip
                key={choice.link.kind + choice.link.id}
                icon={choice.link.kind === 'habit' ? 'repeat' : 'check-circle'}
                label={choice.name + ' 완료 후'}
                selected={validAfterChoice?.kind === choice.link.kind && validAfterChoice?.id === choice.link.id}
                onPress={() => {
                  setAfterChoice(
                    validAfterChoice?.kind === choice.link.kind && validAfterChoice?.id === choice.link.id ? undefined : choice.link,
                  );
                  setOpenPane(null);
                  input.current?.focus();
                }} />
            ))}
            {startChoices.length ? null : <Txt variant="small" tone="muted">연결할 습관이나 할 일이 아직 없어요.</Txt>}
          </ScrollView>
        ) : null}

        {openPane === 'more' ? (
          <View style={[styles.paneBox, { backgroundColor: colors.surfaceMuted }]}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={{ gap: 6 }}>
              {!isMultiLine && !plainText ? parsedTokens.map((token) => (
                <Chip key={token.start} icon="type" label={'‘' + token.text + '’ 제목에 남기기'}
                  onPress={() => {
                    setInputState((current) => keepLiteral(current, token));
                    closePane();
                    input.current?.focus();
                  }} />
              )) : null}
              {literalTokens.length > 0 ? (
                <Chip icon="rotate-ccw" label="다시 인식" onPress={() => setInputState((current) => resetInput(current.text))} />
              ) : null}
              {hasRawTokens ? (
                <Chip
                  icon="type"
                  label={plainText ? '입력 자동 인식 켜기' : '입력 자동 인식 끄기'}
                  selected={plainText}
                  onPress={() => {
                    haptic.tap();
                    setPlainText((on) => !on);
                    closePane();
                    input.current?.focus();
                  }} />
              ) : null}
              <Chip
                icon="tag"
                label="태그"
                selected={!!draft?.tags.length}
                onPress={() => togglePane('tag')} />
              {!parent ? (
                <Chip
                  icon="link"
                  label="먼저 끝낼 일"
                  selected={!!validAfterChoice}
                  onPress={() => togglePane('after')} />
              ) : null}
              {!parent && text.trim() ? (
                <Chip
                  icon="feather"
                  label="깨달음으로 남기기"
                  onPress={() => {
                    // Kept word for word: a realisation is not a task, so nothing in it is read as a date or a list.
                    if (stillListening() || !addInsight('insight', text)) return;
                    haptic.success();
                    clearSavedQuickAddDraft();
                    setInputState(resetInput());
                    closePane();
                    showToast('깨달음으로 남겼어요. 기록 → 노트함 → 깨달음에서 볼 수 있어요.', { why: 'unseen' });
                    closeSheet(false);
                  }} />
              ) : null}
              {!parent ? (
                <Chip
                  icon="check-square"
                  label="체크리스트"
                  selected={checklistMode}
                  onPress={toggleChecklistMode} />
              ) : null}
              {!parent ? (
                <Chip
                  icon="bookmark"
                  label="템플릿"
                  onPress={handleOpenTemplates} />
              ) : null}
            </ScrollView>
          </View>
        ) : null}

        {showParsedPills ? (
          <View style={styles.chips}>
            {due ? (
              <Animated.View entering={pillEnter}>
                <EditablePill
                  icon="calendar"
                  label={due}
                  active={openPane === 'calendar'}
                  editLabel={`일정 ${due} 바꾸기`}
                  clearLabel="일정 지우기"
                  onEdit={toggleCalendarPane}
                  onClear={() => {
                    if (applied.schedule === 'recurrence') {
                      stripToken((token) => token.kind === 'recurrence');
                    } else {
                      stripToken((token) => token.kind === 'date' || token.kind === 'time');
                    }
                    setUndated(true);
                  }} />
              </Animated.View>
            ) : applied.defaultDate === 'undated' ? (
              // An explicit picker choice, shown like any applied value.
              <EditablePill
                icon="slash"
                label="날짜 없음"
                active={openPane === 'calendar'}
                editLabel="날짜 선택"
                onEdit={toggleCalendarPane} />
            ) : applied.defaultDate === 'default' ? (
              // Not a token: a muted caption that still opens the picker and can choose 날짜 없음.
              <EditablePill
                muted
                icon="calendar"
                label={quickAddCopy.defaultDate(defaultLabel)}
                active={openPane === 'calendar'}
                editLabel={`${defaultLabel} 일정 바꾸기`}
                clearLabel={`${defaultLabel} 기본 일정 해제`}
                onEdit={toggleCalendarPane}
                onClear={() => {
                  setUndated(true);
                  input.current?.focus();
                }} />
            ) : null}

            {durationLabel ? (
              <Animated.View entering={pillEnter}>
                <EditablePill
                  icon="clock"
                  label={durationLabel}
                  editLabel={`소요 시간 ${durationLabel} 바꾸기`}
                  clearLabel="소요 시간 지우기"
                  onEdit={toggleCalendarPane}
                  onClear={() => {
                    updateAnalysisLine((current, lineTokens) => clearDuration(current, lineTokens));
                    input.current?.focus();
                  }} />
              </Animated.View>
            ) : null}

            {repeat ? (
              <Animated.View entering={pillEnter}>
                <EditablePill
                  icon="repeat"
                  label={repeat}
                  editLabel={`반복 ${repeat} 바꾸기`}
                  clearLabel="반복 지우기"
                  onEdit={toggleCalendarPane}
                  onClear={() => stripToken((token) => token.kind === 'recurrence')} />
              </Animated.View>
            ) : null}

            {reminderChipLabel ? (
              <Animated.View entering={pillEnter}>
                <EditablePill
                  icon={effectiveReminder === 'off' ? 'bell-off' : 'bell'}
                  label={reminderChipLabel}
                  active={openPane === 'reminder'}
                  onEdit={() => togglePane('reminder')}
                  onClear={() => setReminderChoice(undefined)} />
              </Animated.View>
            ) : null}

            {afterName ? (
              <Animated.View entering={pillEnter}>
                <EditablePill
                  icon="link"
                  label={afterName + ' 완료 후'}
                  active={openPane === 'after'}
                  editLabel="먼저 끝낼 일 바꾸기"
                  clearLabel="먼저 끝낼 일 지우기"
                  onEdit={() => togglePane('after')}
                  onClear={() => setAfterChoice(undefined)} />
              </Animated.View>
            ) : null}

            {draft?.project ? (
              <Animated.View entering={pillEnter}>
                <EditablePill
                  icon="hash"
                  label={draft.project + (selectedSectionName ? ` · ${selectedSectionName}` : '') + (isNewProject ? ' · 새 목록' : '')}
                  active={openPane === 'project'}
                  editLabel={`목록 ${draft.project} 바꾸기`}
                  clearLabel="목록 지우기"
                  onEdit={() => togglePane('project')}
                  onClear={() => {
                    stripToken((token) => token.kind === 'project');
                    setClearedDefaultProject(true);
                    setChosenSectionId(null);
                  }} />
              </Animated.View>
            ) : defaultProjectName ? (
              <EditablePill
                muted
                icon="hash"
                label={selectedSectionName ? `${defaultProjectName} · ${selectedSectionName}` : defaultProjectName}
                active={openPane === 'project'}
                editLabel={`기본 목록 ${defaultProjectName} 바꾸기`}
                clearLabel="기본 목록 해제"
                onEdit={() => togglePane('project')}
                onClear={() => {
                  setClearedDefaultProject(true);
                  setChosenSectionId(null);
                  input.current?.focus();
                }} />
            ) : null}

            {draft?.tags.filter(tag => !isHiddenTag(tag)).map((tag) => (
              <Animated.View key={tag} entering={pillEnter}>
                <EditablePill
                  icon="tag"
                  label={tag}
                  active={openPane === 'tag'}
                  editLabel={`태그 ${tag} 바꾸기`}
                  clearLabel={`태그 ${tag} 지우기`}
                  onEdit={() => togglePane('tag')}
                  onClear={() => stripToken((token) => token.kind === 'tag' && token.text.replace(/^@"?|"?$/g, '').toLowerCase() === tag.toLowerCase())} />
              </Animated.View>
            ))}

            {draft && draft.priority < 4 && draftPriorityTone ? (
              <Animated.View entering={pillEnter}>
                <EditablePill
                  icon="flag"
                  label={priorityOption(draft.priority)}
                  active={openPane === 'priority'}
                  toneColors={{
                    background: draftPriorityTone.soft,
                    border: openPane === 'priority' ? draftPriorityTone.mark : draftPriorityTone.soft,
                    foreground: draftPriorityTone.text,
                    icon: draftPriorityTone.mark,
                  }}
                  editLabel="우선순위 바꾸기"
                  clearLabel="우선순위 지우기"
                  onEdit={() => togglePane('priority')}
                  onClear={() => stripToken((token) => token.kind === 'priority')} />
              </Animated.View>
            ) : null}
          </View>
        ) : null}

        {lastAdded ? (
          <Animated.View
            entering={reduced ? undefined : FadeIn.duration(140)}
            exiting={reduced ? undefined : FadeOut.duration(140)}
            style={[styles.undoBanner, { backgroundColor: colors.surfaceMuted, borderColor: colors.border }]}>
            <Icon name="check" size={13} color={colors.accentText} />
            <Txt variant="caption" tone="muted" numberOfLines={1} style={{ flex: 1 }}>
              추가됨 · {lastAdded.title}
            </Txt>
            <Pressable hitSlop={8} onPress={undoLastAdded} accessibilityRole="button" accessibilityLabel="방금 추가한 할 일 실행 취소">
              <Txt variant="caption" tone="accent" style={{ fontWeight: '700' }}>실행 취소</Txt>
            </Pressable>
          </Animated.View>
        ) : null}

        {presetItems.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="always"
            contentContainerStyle={styles.presetRowContent}
            style={styles.presetRow}>
            {/* Shortcuts that insert a word. A reappearing one never animates in like an applied chip. */}
            <Txt variant="caption" tone="faint" accessibilityElementsHidden importantForAccessibility="no">
              {quickAddCopy.insertRow}
            </Txt>
            {presetItems.map((item) => (
              <Pressable
                key={item.label}
                accessibilityRole="button"
                accessibilityLabel={quickAddCopy.insertA11y(item.label)}
                accessibilityHint={item.kinds.has('date') && bulkDateCount !== null ? '날짜 없는 할 일 ' + bulkDateCount + '개에 적용' : undefined}
                onPress={() => applyPresetChip(item.label)}
                style={({ pressed }) => [
                  styles.presetChip,
                  { borderColor: colors.border, opacity: pressed ? 0.65 : 1 },
                ]}>
                <Icon name="plus" size={12} color={colors.textFaint} />
                <Txt variant="caption" tone="muted" style={{ fontWeight: '600' }}>
                  {item.label}{item.kinds.has('date') && bulkDateCount !== null ? ' · ' + bulkDateCount + '개' : ''}
                </Txt>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}

        </ScrollView>
        {!retryOnly && <View>
          <TaskKindToggle value={kindOverride ?? (isMultiLine && !checklistMode ? undefined : inferTaskKind({
            timed: isTimedDraft, durationMinutes: draft?.duration_minutes ?? null,
            listDefault: !!activeProject && projectMeta[activeProject.id]?.checkOnlyDefault === true,
          }))} onChange={setKindOverride} />
        </View>}
        <View style={[styles.actionBar, { borderTopColor: colors.border }]}>
          {retryOnly ? (
            <Txt variant="small" style={{ flex: 1 }} accessibilityLiveRegion="polite">
              기기 저장 대기 중
            </Txt>
          ) : (
            <>
              <AddTool name="일정 선택" label="일정" icon="calendar" active={openPane === 'calendar' || !!due}
                onPress={() => { haptic.tap(); toggleCalendarPane(); }} />
              {!parent ? (
                <AddTool name="목록 선택" label="목록" icon="hash" active={openPane === 'project' || !!activeProject || !!draft?.project}
                  onPress={() => togglePane('project')} />
              ) : null}
              <AddTool name="우선순위 선택" label="우선순위" icon="flag" active={openPane === 'priority' || !!draftPriorityTone}
                priority={draftPriorityTone} onPress={() => togglePane('priority')} />
              <AddTool name="메모 입력" label="메모" icon="align-left" active={showNotes || !!notes.trim()}
                onPress={() => { haptic.tap(); toggleNotes(); }} />
              <AddTool name="더 많은 설정" label="더 보기" icon="more-horizontal"
                active={openPane === 'more' || openPane === 'tag' || checklistMode || plainText || !!draft?.tags.length}
                onPress={() => togglePane('more')} />
              <Pressable
                accessibilityRole="switch" aria-checked={isKeepOpenOn} accessibilityLabel="연속 추가"
                onPress={toggleKeepOpen}
                style={({ pressed }) => [
                  styles.barIcon, isKeepOpenOn && { backgroundColor: colors.accentSoft }, pressed && { opacity: 0.6 },
                ]}>
                <Icon name={isKeepOpenOn ? 'toggle-right' : 'toggle-left'} size={19} color={isKeepOpenOn ? colors.accentText : colors.textMuted} />
                <Txt variant="caption" tone={isKeepOpenOn ? 'accent' : 'muted'} numberOfLines={1} maxFontSizeMultiplier={1.2} adjustsFontSizeToFit style={styles.toolText}>연속 추가</Txt>
              </Pressable>
            </>
          )}
          <Pressable
            accessibilityRole="button" accessibilityLabel={retryOnly ? '저장 다시 시도' : '할 일 추가'}
            accessibilityHint={isMultiLine && !retryOnly ? (checklistMode ? '체크리스트 한 개 추가' : multiLines.length + '개 각각 추가') : undefined}
            disabled={!canSend} accessibilityState={{ disabled: !canSend }} onPress={submit}
            style={({ pressed }) => [
              styles.send,
              { backgroundColor: canSend ? colors.accent : colors.surfaceMuted, opacity: pressed ? 0.8 : 1 },
            ]}>
            <Txt variant="section" tone={canSend ? 'onAccent' : 'faint'} numberOfLines={1} adjustsFontSizeToFit>
              {saving ? (retryOnly ? '다시 시도' : '저장 중') : isMultiLine && !checklistMode ? `${multiLines.length}개 추가` : '추가'}
            </Txt>
          </Pressable>
        </View>

        {keyboardMode && !retryOnly ? (
          <Txt variant="caption" tone="muted" numberOfLines={1} ellipsizeMode="tail" style={styles.keyboardHint}>
            {keyboardHint}
          </Txt>
        ) : null}
      </Animated.View>
    </KeyboardAvoidingView>
  );
}

/** Keep the timer and calendar controls clear of a floating button. */
export function QuickAddHeaderButton() {
  const { open, openQuickMenu } = useQuickAdd();
  const { colors } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="할 일 빠른 추가" accessibilityHint="길게 눌러 빠른 실행 메뉴 열기"
      onPress={() => { haptic.light(); open(); }}
      onLongPress={() => { haptic.medium(); openQuickMenu(); }}
      delayLongPress={320}
      style={({ pressed }) => [styles.headerAdd, pressed && { backgroundColor: colors.surfaceMuted }]}>
      <Icon name="plus" size={22} color={colors.accentText} />
    </Pressable>
  );
}

/** Floating quick-add button: tap opens QuickAdd immediately; long-press opens quick actions. */
export function QuickAddFab({
  onPress, onLongPress, label = '할 일 빠른 추가', bottom, right,
}: {
  onPress: () => void;
  onLongPress?: () => void;
  label?: string;
  bottom: number;
  right: number;
}) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const held = useRef(false);
  return (
    <Animated.View
      entering={reduced ? undefined : ZoomIn.duration(160)} pointerEvents="box-none"
      style={[styles.fabWrap, { bottom, right }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        // A new touch may start before the browser's next click. A previous hold only suppresses its own click.
        onTouchStart={Platform.OS === 'web' ? () => { held.current = false; } : undefined}
        onPress={onPress}
        onLongPress={onLongPress && (() => { held.current = true; onLongPress(); })}
        // Touch browsers otherwise send a click to the newly opened sheet on release.
        onTouchEnd={Platform.OS === 'web' ? (event) => { if (held.current && event.cancelable) event.preventDefault(); } : undefined}
        delayLongPress={320}
        style={({ pressed }) => [
          styles.fab,
          { backgroundColor: colors.accent, transform: [{ scale: pressed && !reduced ? 0.94 : 1 }] },
          elevation(colors, 2),
        ]}>
        <Icon name="plus" size={26} color={colors.onAccent} />
      </Pressable>
    </Animated.View>
  );
}

function QuickAddPlanDayHost({ onClose }: { onClose: () => void }) {
  const { dayStartHour } = usePersonalPrefs();
  const { tasks, roots } = useTaskIndex();
  const { progress: subtaskProgress } = useSubtaskProgress();
  const overdueTasks = useMemo(
    () => tasks.filter((t) => {
      if (t.parent_task_id) return false;
      const d = dueDate(t);
      if (!d) return false;
      return Temporal.PlainDate.compare(d, logicalToday(t.timezone, dayStartHour)) < 0;
    }),
    [tasks, dayStartHour],
  );
  return (
    <PlanDaySheet
      visible
      onClose={onClose}
      overdue={overdueTasks}
      allOpen={tasks}
      openRoots={roots}
      subtaskProgress={subtaskProgress} />
  );
}

/** The host and toast must reserve the same space for the floating button. */
export function hasQuickAddFab(segments: readonly string[]) {
  return segments[0] === '(tabs)' && !['diary', 'habits', 'upcoming', 'focus', 'growth', 'workout'].includes(segments[1]);
}

/** Hosts the floating add button and the entry bar. */
export function QuickAddProvider({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { column, twoPane } = useLayout();
  const segments: string[] = useSegments();
  const onToday = segments[0] === '(tabs)' && (segments[1] === undefined || segments[1] === 'index');
  const [active, setActive] = useState<{ key: number; defaults: QuickAddDefaults } | null>(null);
  const [fabHideCount, setFabHideCount] = useState(0);
  // Keep the floating button off while Today mounts and restores the saved view.
  const [todayFabVisible, setTodayFabVisible] = useState(false);
  const batchBarVisible = fabHideCount > 0;
  const fabHidden = (onToday && !todayFabVisible) || batchBarVisible;
  const setFabHidden = useCallback((hidden: boolean) => {
    setFabHideCount((count) => Math.max(0, count + (hidden ? 1 : -1)));
  }, []);
  const [fabMenuOpen, setFabMenuOpen] = useState(false);
  const [templatesContext, setTemplatesContext] = useState<null | { projectId?: string | null; sectionId?: string | null; dueToday?: boolean; dueDate?: string }>(null);
  const [planDayOpen, setPlanDayOpen] = useState(false);
  const screenDefaults = useRef<QuickAddDefaults | null>(null);
  const openKey = useRef(0);
  const deferredRaf = useRef<number | null>(null);
  const deferredTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearDeferred = useCallback(() => {
    if (deferredRaf.current !== null) {
      cancelAnimationFrame(deferredRaf.current);
      deferredRaf.current = null;
    }
    if (deferredTimer.current !== null) {
      clearTimeout(deferredTimer.current);
      deferredTimer.current = null;
    }
  }, []);

  useEffect(() => clearDeferred, [clearDeferred]);

  const open = useCallback((defaults?: QuickAddDefaults) => {
    clearDeferred();
    openKey.current += 1;
    setActive({ key: openKey.current, defaults: defaults ?? screenDefaults.current ?? {} });
  }, [clearDeferred]);

  const openDeferred = useCallback((defaults?: QuickAddDefaults, delayMs = 120) => {
    clearDeferred();
    deferredRaf.current = requestAnimationFrame(() => {
      deferredRaf.current = null;
      deferredTimer.current = setTimeout(() => {
        deferredTimer.current = null;
        openKey.current += 1;
        setActive({ key: openKey.current, defaults: defaults ?? screenDefaults.current ?? {} });
      }, delayMs);
    });
  }, [clearDeferred]);

  const setScreenDefaults = useCallback((defaults: QuickAddDefaults | null) => {
    screenDefaults.current = defaults;
  }, []);

  const value = useMemo<QuickAddValue>(() => ({
    open,
    openDeferred,
    setScreenDefaults,
    openQuickMenu: () => setFabMenuOpen(true),
    setTodayFabVisible,
    batchBarVisible,
    setFabHidden,
    fabHidden,
  }), [open, openDeferred, setScreenDefaults, setFabHidden, fabHidden, batchBarVisible]);
  const close = useCallback(() => setActive(null), []);
  const closeTemplates = useCallback(() => setTemplatesContext(null), []);
  const closePlanDay = useCallback(() => setPlanDayOpen(false), []);

  // The drawer covers the screen; the button would float above its scrim.
  const drawerOpen = useDrawerOpen();
  const showButton = hasQuickAddFab(segments) && !fabHidden && !drawerOpen;
  const paneFrame = twoPane && onToday ? twoPane : null;
  const fabRight = space.lg + (paneFrame ? paneFrame.inset + paneFrame.sideWidth : column.inset);
  const barFrame = useMemo<StyleProp<ViewStyle>>(() => (
    paneFrame ? { width: paneFrame.listWidth, marginLeft: paneFrame.inset, alignSelf: 'flex-start' }
      : column.maxWidth === undefined ? null : { width: column.maxWidth, maxWidth: '100%', alignSelf: 'center' }
  ), [paneFrame, column.maxWidth]);

  const openFromMenu = (extra: Partial<QuickAddDefaults>) => {
    setFabMenuOpen(false);
    value.open({ ...(screenDefaults.current ?? {}), ...extra });
  };

  return (
    <QuickAddContext.Provider value={value}>
      {children}
      {showButton && !active ? (
        <QuickAddFab
          label="할 일 빠른 추가"
          bottom={insets.bottom + TAB_BAR_HEIGHT + FAB_MARGIN}
          right={fabRight}
          onPress={() => {
            haptic.light();
            value.open();
          }}
          onLongPress={() => {
            haptic.medium();
            setFabMenuOpen(true);
          }} />
      ) : null}

      {active ? (
        <QuickAddSheet
          key={active.key}
          defaults={active.defaults}
          frame={barFrame}
          onClose={close}
          onOpenTemplates={(ctx) => setTemplatesContext(ctx)} />
      ) : null}

      <Sheet visible={fabMenuOpen} onClose={() => setFabMenuOpen(false)} title="빠른 실행">
        <Row
          icon="check-square"
          label="체크리스트"
          onPress={() => openFromMenu({ initialMode: 'checklist' })} />
        <Row
          icon="bookmark"
          label="템플릿"
          onPress={() => {
            setFabMenuOpen(false);
            const cur = screenDefaults.current;
            setTemplatesContext({
              projectId: cur?.projectId,
              sectionId: cur?.sectionId,
              dueToday: cur?.dueToday,
              dueDate: cur?.dueDate,
            });
          }} />
        <Row
          icon="layers"
          label="연속 추가"
          onPress={() => openFromMenu({ initialKeepOpen: true })} />
        <Row
          icon="compass"
          label="오늘 정리"
          onPress={() => {
            setFabMenuOpen(false);
            setPlanDayOpen(true);
          }} />
      </Sheet>

      {templatesContext !== null ? (
        <TemplatesSheet
          visible
          onClose={closeTemplates}
          projectId={templatesContext.projectId}
          sectionId={templatesContext.sectionId}
          dueToday={templatesContext.dueToday} dueDate={templatesContext.dueDate} />
      ) : null}

      {planDayOpen ? <QuickAddPlanDayHost onClose={closePlanDay} /> : null}
    </QuickAddContext.Provider>
  );
}

const styles = StyleSheet.create({
  bar: {
    borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingHorizontal: space.lg, paddingTop: space.md,
  },
  // The button stays under the finger while the text grows.
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm },
  inputBox: { flex: 1, minHeight: 48, justifyContent: 'center' },
  voiceStrip: { marginBottom: space.sm },
  topRow: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: 4,
  },
  topPill: {
    flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 9, height: 26, borderRadius: radius.pill,
  },
  clearDraftBtn: {
    paddingHorizontal: 6, height: 26, justifyContent: 'center', alignItems: 'center',
  },
  notesInput: {
    marginTop: space.sm, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 8,
    minHeight: 40, maxHeight: 84, textAlignVertical: 'top',
  },
  plainHint: {
    marginTop: space.sm, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 7,
    flexDirection: 'row', alignItems: 'center', gap: 6,
  },
  errorRow: {
    marginTop: 6, flexDirection: 'row', alignItems: 'center', gap: space.sm,
  },
  checklistBox: {
    marginTop: space.sm, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 8, gap: 6,
  },
  checklistHeader: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
  },
  checklistChip: {
    flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 8, height: 26,
    borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth,
  },
  multiBox: {
    marginTop: space.sm, borderRadius: radius.md, padding: space.md, gap: space.sm,
  },
  paneBox: {
    marginTop: space.sm, borderRadius: radius.md, padding: space.sm, gap: space.xs,
  },
  customTimeRow: {
    flexDirection: 'row', alignItems: 'center', gap: space.xs,
  },
  customTimeInput: {
    flex: 1, minHeight: 36, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.sm,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: space.sm },
  editablePill: {
    flexDirection: 'row', alignItems: 'center', borderRadius: radius.sm, borderWidth: 1, height: 30, overflow: 'hidden',
  },
  mutedPill: { borderStyle: 'dashed' },
  editablePillMain: {
    flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 8, paddingRight: 6, height: '100%',
  },
  editablePillClose: {
    paddingRight: 7, paddingLeft: 2, height: '100%', justifyContent: 'center', alignItems: 'center',
  },
  undoBanner: {
    marginTop: space.sm, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space.md, paddingVertical: 7, flexDirection: 'row', alignItems: 'center', gap: 6,
  },
  presetRow: {
    marginTop: space.sm,
  },
  presetRowContent: { gap: 6, alignItems: 'center' },
  // Insertion shortcuts: outlined, unfilled and led by +, never the filled look of an applied value.
  presetChip: {
    flexDirection: 'row', alignItems: 'center', gap: 3, borderWidth: 1, borderStyle: 'dashed', borderRadius: radius.pill,
    paddingHorizontal: 10, height: 28, backgroundColor: 'transparent',
  },
  actionBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 2, marginTop: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.sm, marginHorizontal: -space.xs,
  },
  barIcon: {
    flex: 1, minWidth: 0, maxWidth: 64, minHeight: 50, gap: 4, borderRadius: radius.md,
    alignItems: 'center', justifyContent: 'center',
  },
  toolText: { fontWeight: '600', fontSize: 10.5, letterSpacing: -0.3, maxWidth: '100%' },
  keyboardHint: { marginTop: space.sm },
  suggestion: {
    flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: radius.sm, paddingHorizontal: 10, height: 30,
  },
  send: { minWidth: 50, maxWidth: 78, paddingHorizontal: 7, minHeight: 46, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center' },
  headerAdd: { width: 40, height: 44, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center' },
  fabWrap: { position: 'absolute' },
  fab: { width: FAB_SIZE, height: FAB_SIZE, borderRadius: FAB_SIZE / 2, alignItems: 'center', justifyContent: 'center' },
});
