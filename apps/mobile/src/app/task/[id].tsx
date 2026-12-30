import { TaskAppRow } from '@/features/appLink/AppLink';
import { isHiddenTag } from '@/features/tasks/taskKind';
import { kindCopy } from '@/features/tasks/taskKindCopy';
import { TaskKindToggle } from '@/features/tasks/TaskKindToggle';
import { useTaskKinds } from '@/features/tasks/useTaskKinds';
import { useTaskApp } from '@/features/appLink/taskApps';
import { taskPomos, useTaskPomo } from '@/features/tasks/taskPomo';
import { TaskPomoRow } from '@/features/tasks/TaskPomoRow';
import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState, Keyboard, Linking, Platform, Pressable, ScrollView, type ScrollViewInstance, StyleSheet, Text, type TextStyle,
  TextInput, type TextInputInstance, useWindowDimensions, View, type ViewInstance,
} from 'react-native';
import { ScrollView as GestureScrollView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Checkbox, CheckMark } from '@/components/Checkbox';
import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { SubtaskCheck } from '@/components/SubtaskCheck';
import { SortableHandle, SortableList, SortScrollContext, useSortableRow, useSortScroll } from '@/components/SortableList';
import {
  Button, Chip, Divider, EmptyState, Icon, IconButton, Loading, ProgressBar, Row, safeBack, Screen, SectionCard, Sheet, Txt,
  useRowBackground,
} from '@/components/ui';
import { useRevealInput } from '@/components/useRevealInput';
import {
  attachTagByName, nextPosition, useCompletedTasks, useProjects, useSections, useSubtaskProgress, useTags, useTaskIndex,
  useTaskTags,
  setTaskKind,
} from '@/data/tasks';
import { checkpointWrites } from '@/data/client';
import { AiBreakdownSheet } from '@/features/ai';
import { copyTasksToClipboard } from '@/features/clipboard/itemClipboard';
import { orderProjects } from '@/features/drawer/model';
import { useDrawerOpen } from '@/features/drawer/store';
import { PracticeRow } from '@/features/growth/GrowthBridge';
import { AssistantButton, useAssistantSource } from '@/features/ai/assistantSource';
import { KEY_PRIORITY, matchesCombo, useKeyboard, useKeyHandler, useScreenContext, useScreenFocused } from '@/features/keyboard';
import { parseChecklistLines } from '@/features/quick-add/suggest';
import { reminderSummary } from '@/features/reminders/lead';
import { REMINDERS_SUPPORTED, TaskReminderPicker } from '@/features/reminders/ReminderChips';
import { useReminderOverrides } from '@/features/reminders/overrides';
import { useReminderSettings } from '@/features/reminders/settings';
import { StartAfterSheet, useStartLabel } from '@/features/tasks/StartAfter';
import { setTaskLink, taskLinks } from '@/features/tasks/taskLinks';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { listColor } from '@/features/tasks/listColors';
import { useDailyFocus } from '@/features/tasks/mitStore';
import { useProjectMetaMap } from '@/features/tasks/projectMeta';
import { priorityA11y } from '@/features/tasks/priority';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import { PriorityPicker } from '@/features/tasks/PriorityPicker';
import { RepeatSheet, repeatPatch } from '@/features/tasks/RepeatSheet';
import { ScheduleSheet } from '@/features/tasks/ScheduleSheet';
import { SubtaskMenu, usePromoteSubtask } from '@/features/tasks/SubtaskMenu';
import { SwipeDeleteRow } from '@/features/tasks/SwipeDeleteRow';
import { positionsFor } from '@/features/tasks/taskOrdering';
import { saveCustomTemplate } from '@/features/tasks/templates';
import { PageHead, Tile, Tiles } from '@/features/tasks/Tiles';
import { toMarkdownChecklist, useTaskFlow } from '@/features/tasks/useTaskFlow';
import { errorMessage } from '@/lib/api';
import { useLogicalTodayKey } from '@/lib/clock';
import { showCopied } from '@/lib/copiedToast';
import { describeRecurrence, deviceTimeZone, dueBucket, dueDate, formatDue, formatDurationMinutes, Temporal } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import { sayDone } from '@/lib/say';
import { analyzeTask, type Priority, type RecurrenceMode, type Section, type Task, type TaskPatch } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { CARD_GAP, CARD_INSET, priorityTone, radius, space, type, useTheme } from '@/theme';

function extractUrls(raw: string): string[] {
  const matches = raw.match(/https?:\/\/[^\s<>()"']+/gi);
  if (!matches) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const hit of matches) {
    const cleaned = hit.replace(/[.,;:!?)\]}]+$/, '');
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

export default function TaskDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { byId, isLoading } = useTaskIndex();
  const { data: completed, isLoading: completedLoading } = useCompletedTasks();
  const task = byId.get(id);
  // Only hide the empty state briefly when THIS screen initiated a local delete/complete/split and is popping back.
  // If the task disappears externally (completed or deleted elsewhere), fall through to CompletedTask or EmptyState.
  const [exitingId, setExitingId] = useState<string | null>(null);
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const markExiting = useCallback(() => {
    setExitingId(id);
    if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
    exitTimerRef.current = setTimeout(() => {
      exitTimerRef.current = null;
      setExitingId(null);
    }, 600);
  }, [id]);
  useEffect(() => () => {
    if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
  }, []);

  if (isLoading) return <Screen><Loading /></Screen>;
  if (!task && exitingId === id) return <Screen>{null}</Screen>;
  if (!task) {
    // Completed tasks (either opened from 완료/타임라인 or completed externally while viewing) show read-only with 완료 취소.
    const done = completed?.find((item) => item.id === id);
    if (done) return <CompletedTask task={done} />;
    if (completedLoading) return <Screen><Loading /></Screen>;
    return (
      <Screen>
        <View style={styles.bar}>
          <IconButton name="arrow-left" label="뒤로" onPress={safeBack} />
        </View>
        <EmptyState
          icon="trash-2" title="삭제된 할 일이에요."
          action={<Button label="돌아가기" kind="secondary" onPress={safeBack} />} />
      </Screen>
    );
  }
  // Keyed by task so the text fields start fresh for each task and are never overwritten while typing.
  return <TaskEditor key={task.id} task={task} onExiting={markExiting} />;
}

/** A completed one-off task: read-only, with 완료 취소 (the screen then shows the editor for the reopened task). */
function CompletedTask({ task }: { task: Task }) {
  const { colors, taskTitleFace } = useTheme();
  const { timeFormat, dayStartHour } = usePersonalPrefs();
  const flow = useTaskFlow();
  const due = formatDue(task, timeFormat, dayStartHour);
  return (
    <Screen>
      <View style={styles.bar}>
        <IconButton name="arrow-left" label="뒤로" onPress={safeBack} />
      </View>
      <GestureScrollView contentContainerStyle={{ paddingBottom: space.xxl * 2 }}>
        <View style={[styles.doneBanner, { backgroundColor: colors.surfaceMuted, borderColor: colors.border }]}>
          <Icon name="check-circle" size={16} color={colors.textMuted} />
          <Txt variant="smallStrong" tone="muted" style={{ flex: 1 }}>완료한 할 일</Txt>
          <Pressable
            accessibilityRole="button" accessibilityLabel="완료 취소" hitSlop={8}
            onPress={() => {
              haptic.tap();
              flow.reopen(task);
            }}
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>
            <Txt variant="smallStrong" tone="accent">완료 취소</Txt>
          </Pressable>
        </View>
        <View style={styles.doneHero}>
          <View style={styles.doneTitleRow}>
            <View style={{ paddingTop: 4 }}>
              <Checkbox
                checked done size={24} priority={task.priority} label={task.title + ' 완료 취소'}
                onPress={() => {
                  haptic.tap();
                  flow.reopen(task);
                }} />
            </View>
            <Text style={[type.heading as TextStyle, taskTitleFace, { flex: 1, color: colors.textMuted, textDecorationLine: 'line-through' }]}>
              {task.title}
            </Text>
          </View>
          {task.notes?.trim() ? (
            <Txt variant="body" tone="muted" style={styles.doneNotes}>{task.notes.trim()}</Txt>
          ) : null}
          <Txt variant="caption" tone="faint" tabular style={{ paddingLeft: 36 }}>
            {[task.completed_at ? shortStamp(task.completed_at, task.timezone) + ' 완료' : null, due].filter(Boolean).join(' · ')}
          </Txt>
        </View>
        <View style={styles.doneAction}>
          <Button
            label="완료 취소" kind="secondary" icon="rotate-ccw"
            onPress={() => {
              haptic.tap();
              flow.reopen(task);
            }} />
        </View>
      </GestureScrollView>
    </Screen>
  );
}

type ModalKind = null | 'schedule' | 'duration' | 'repeat' | 'reminder' | 'after' | 'priority' | 'project' | 'tags' | 'more' | 'copy' | 'breakdown';

const durationPresets = [15, 30, 45, 60, 90, 120, 180] as const;
/** The browser's focus ring on the inline fields (web build only; native draws none). */
const NO_WEB_OUTLINE = Platform.select({ web: { outlineStyle: 'none' } as object, default: {} });

function shortStamp(iso: string, zone: string): string {
  const dt = Temporal.Instant.from(iso).toZonedDateTimeISO(zone);
  return `${dt.year}.${String(dt.month).padStart(2, '0')}.${String(dt.day).padStart(2, '0')}`;
}

/** The title and the square are a single target. A drag or a held release belongs to SortableList. */
const InlineSubtaskRow = memo(function InlineSubtaskRow({
  sub,
  timeFormat,
  dayStartHour,
  editing,
  draftTitle,
  onChangeDraft,
  onCommitEdit,
  onComplete,
  onDelete,
  onMenu,
  listOwnsHold,
  showHandle,
}: {
  sub: Task;
  timeFormat: '12h' | '24h';
  dayStartHour: number;
  /** The ≡ grip on the right: a finger moved on it picks the row up at once. */
  showHandle?: boolean;
  editing: boolean;
  draftTitle: string;
  onChangeDraft: (next: string) => void;
  onCommitEdit: (focusNext: boolean) => void;
  onComplete: () => void;
  onDelete: () => void;
  onMenu: () => void;
  listOwnsHold: boolean;
}) {
  const { colors, taskTitleFace } = useTheme();
  const resting = useRowBackground();
  const { dragging } = useSortableRow();
  const [checked, setChecked] = useState(false);
  const subDue = formatDue(sub, timeFormat, dayStartHour);
  const subDuration = sub.duration_minutes ? formatDurationMinutes(sub.duration_minutes) : null;
  const subMeta = [subDue, subDuration].filter(Boolean).join(' · ');

  const handleCheck = () => {
    if (checked) return;
    setChecked(true);
    setTimeout(() => {
      onComplete();
      if (sub.recurrence_rule) setChecked(false);
    }, 180);
  };

  return (
    <SwipeDeleteRow enabled={!editing && !dragging} label={sub.title + ' 삭제'} onDelete={onDelete}>
      <View style={[styles.subRow, { backgroundColor: resting, borderBottomColor: colors.border }]}>
        {editing ? (
          <View style={styles.subTitleTouch}>
            <Checkbox checked={checked} size={18} priority={sub.priority} label={sub.title + ' 완료'} onPress={handleCheck} />
            <TextInput
              autoFocus
              value={draftTitle}
              onChangeText={onChangeDraft}
              onBlur={() => onCommitEdit(false)}
              onSubmitEditing={() => onCommitEdit(true)}
              returnKeyType="next"
              submitBehavior="submit"
              maxLength={500}
              accessibilityLabel={sub.title + ' 제목 수정'}
              style={[type.taskTitle, taskTitleFace, styles.subInlineInput, { color: colors.text }]} />
          </View>
        ) : (
          <SubtaskCheck
            label={sub.title + ' 완료'} checked={checked} onToggle={handleCheck} onMenu={onMenu} listOwnsHold={listOwnsHold}
            style={({ pressed }) => [styles.subTitleTouch, pressed && { opacity: 0.65 }]}>
            <CheckMark checked={checked} size={18} priority={sub.priority} />
            <View style={{ flex: 1, gap: 2 }}>
              <Txt variant="taskTitle" numberOfLines={3} style={checked ? { color: colors.textFaint, textDecorationLine: 'line-through' } : undefined}>
                <PriorityMark priority={sub.priority} muted={checked} />
                {sub.title}
              </Txt>
              {subMeta ? (
                <Txt variant="caption" tone={subDue && dueBucket(sub, dayStartHour) === 'overdue' ? 'danger' : 'faint'} numberOfLines={1}>
                  {subMeta}
                </Txt>
              ) : null}
            </View>
          </SubtaskCheck>
        )}
        {showHandle && !editing ? (
          <SortableHandle>
            <View accessibilityLabel={sub.title + ' 순서 바꾸기'} style={styles.handle}>
              <Icon name="menu" size={16} color={colors.textFaint} />
            </View>
          </SortableHandle>
        ) : null}
        <IconButton
          name="more-horizontal"
          label={sub.title + ' 하위 작업 메뉴'}
          size={17}
          color={colors.textFaint}
          onPress={onMenu}
          style={{ width: 36, height: 40 }} />
      </View>
    </SwipeDeleteRow>
  );
});

function TaskEditor({ task, onExiting }: { task: Task; onExiting: () => void }) {
  const { colors, isDark, taskTitleFace } = useTheme();
  const { height: windowHeight, width: windowWidth, fontScale } = useWindowDimensions();
  const narrow = windowWidth / Math.max(1, fontScale) < 300;
  const insets = useSafeAreaInsets();
  const drawerOpen = useDrawerOpen();
  // The toolbar sits on the keyboard while it is up; otherwise it keeps clear of the navigation bar.
  const [keyboardUp, setKeyboardUp] = useState(false);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => setKeyboardUp(true));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setKeyboardUp(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  const isFocused = useScreenFocused();
  useAssistantSource(isFocused, { screen: 'taskDetail', taskIds: [task.id], view: '할 일 상세 · 상단 목록 / 일정 / 제목 / 메모 / 추가 설정 / 하위 작업 / 집중 시작' });
  useScreenContext('task-detail', isFocused);
  const { blurActiveInput } = useKeyboard();
  const personalPrefs = usePersonalPrefs();
  const todayIso = useLogicalTodayKey(personalPrefs.dayStartHour);
  const todayDate = useMemo(() => Temporal.PlainDate.from(todayIso), [todayIso]);
  const dailyFocus = useDailyFocus(todayIso);
  const { byId, children } = useTaskIndex();
  const { completedChildren } = useSubtaskProgress();
  const { data: projects } = useProjects();
  const projectMeta = useProjectMetaMap();
  const { checks, focusable } = useTaskKinds();
  const checkOnly = checks.has(task.id);
  const kindsReady = checkOnly || focusable.has(task.id);
  const { data: sections } = useSections();
  const { data: tags } = useTags();
  const { data: links } = useTaskTags();
  const reminderSettings = useReminderSettings();
  const reminderOverrides = useReminderOverrides();
  const flow = useTaskFlow();

  const [title, setTitle] = useState(task.title);
  const [notes, setNotes] = useState(task.notes ?? '');
  // Sync external updates (e.g. another device or undo toast) without clobbering fields the user is editing.
  const [syncedTitle, setSyncedTitle] = useState(task.title);
  const [syncedNotes, setSyncedNotes] = useState(task.notes ?? '');
  // What the text in the box was made from, or last saved as. Another device's text may arrive meanwhile; that is not it.
  const [notesFrom, setNotesFrom] = useState(task.notes ?? '');
  const titleDirty = title.trim() !== syncedTitle.trim();
  const [notesFocused, setNotesFocused] = useState(false);
  const notesDirty = (notes.trim() ? notes : '') !== notesFrom;
  if (task.title !== syncedTitle) {
    setSyncedTitle(task.title);
    if (!titleDirty) setTitle(task.title);
  }
  // Not under the cursor: a letter on its way from the old text would be taken for a change to the new one.
  if ((task.notes ?? '') !== syncedNotes && !notesFocused) {
    setSyncedNotes(task.notes ?? '');
    if (!notesDirty) {
      setNotes(task.notes ?? '');
      setNotesFrom(task.notes ?? '');
    }
  }

  const [subtaskText, setSubtaskText] = useState('');
  // New subtasks are taken as typed; reading a date or priority out of the text is opt-in per entry (적용).
  const [subtaskParse, setSubtaskParse] = useState(false);
  const [subtaskMenu, setSubtaskMenu] = useState<Task | null>(null);
  const [editingSubId, setEditingSubId] = useState<string | null>(null);
  const [editingSubTitle, setEditingSubTitle] = useState('');
  // The subtask being edited and its draft, read by blur/submit handlers that may run after the next edit started.
  const editingSubRef = useRef<{ id: string; draft: string } | null>(null);
  const [newTag, setNewTag] = useState('');
  const [sheet, setSheet] = useState<ModalKind>(null);
  const [completedSubsOverride, setCompletedSubsOverride] = useState<boolean | null>(null);
  const [done, setDone] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const skippedAt = useRef(0);
  const titleInput = useRef<TextInputInstance>(null);
  const notesInput = useRef<TextInputInstance>(null);
  const subtaskInput = useRef<TextInputInstance>(null);
  const subtaskRow = useRef<ViewInstance>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The subtask list is sortable: holding a row locks this ScrollView so the finger moves the row, not the page.
  const { context: sortScroll, scrollEnabled, onScroll, onLayout: onScrollLayout, onContentSizeChange } = useSortScroll(scrollRef);
  const promoteSubtask = usePromoteSubtask();
  // Prevents unmount auto-save from firing a stale PATCH after the user explicitly deleted or completed a one-off task.
  const skipSave = useRef(false);

  const parent = task.parent_task_id ? byId.get(task.parent_task_id) : undefined;
  const subtasks = children.get(task.id) ?? [];
  const { onFocus: onSubtaskFocus, onBlur: onSubtaskBlur } = useRevealInput(subtaskInput, subtaskRow, subtasks.length, scrollRef);
  const completedSubtasks = completedChildren.get(task.id) ?? [];
  const showCompletedSubs = completedSubsOverride ?? (completedSubtasks.length <= 2);
  const totalSubtasks = subtasks.length + completedSubtasks.length;
  const progressRatio = totalSubtasks > 0 ? completedSubtasks.length / totalSubtasks : 0;
  const allSubtasksDone = !parent && !done && subtasks.length === 0 && completedSubtasks.length > 0;
  const isMit = dailyFocus.isMit(task.id);
  const isEvening = dailyFocus.isEvening(task.id);
  const startLink = taskLinks.useValue()[task.id];
  const startLabel = useStartLabel(startLink);
  const pomo = useTaskPomo(task.id);
  const app = useTaskApp(task.id);
  const noteLinks = useMemo(() => extractUrls(notes), [notes]);

  const attachedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const link of links ?? []) {
      if (link.task_id === task.id) ids.add(link.tag_id);
    }
    return ids;
  }, [links, task.id]);
  const attachedTags = useMemo(
    () => (tags ?? []).filter((tag) => attachedIds.has(tag.id)),
    [tags, attachedIds],
  );
  const projectSheetGroups = useMemo(() => {
    if (sheet !== 'project') return [];
    const byProject = new Map<string, Section[]>();
    for (const section of sections ?? []) {
      const list = byProject.get(section.project_id);
      if (list) list.push(section);
      else byProject.set(section.project_id, [section]);
    }
    byProject.forEach((list) => list.sort((a, b) => a.position - b.position));
    return orderProjects(projects ?? [], projectMeta).map((project) => ({
      project,
      meta: projectMeta[project.id],
      sections: byProject.get(project.id) ?? [],
    }));
  }, [sheet, projects, projectMeta, sections]);
  const projectName = task.project_id ? projects?.find((item) => item.id === task.project_id)?.name : undefined;
  const projMeta = task.project_id ? projectMeta[task.project_id] : undefined;
  const sectionName = task.section_id ? sections?.find((item) => item.id === task.section_id)?.name : undefined;
  const due = formatDue(task, personalPrefs.timeFormat, personalPrefs.dayStartHour);
  const repeat = describeRecurrence(task.recurrence_rule, task.recurrence_mode);
  const durationLabel = task.duration_minutes ? formatDurationMinutes(task.duration_minutes) : null;
  const bucket = dueBucket(task, personalPrefs.dayStartHour);
  const late = !!due && bucket === 'overdue';
  const ofToday = isMit || isEvening || bucket === 'today' || bucket === 'overdue';

  const subtaskPreview = useMemo(() => {
    const raw = subtaskText.trim();
    if (!raw || raw.includes('\n')) return null;
    try {
      const tz = deviceTimeZone();
      const { task: parsed, tokens } = analyzeTask({ text: raw, timezone: tz });
      if (!parsed.title || tokens.length === 0) return null;
      const summary = [
        parsed.due_at
          ? formatDue({ due_at: parsed.due_at, timezone: tz, all_day: parsed.all_day }, personalPrefs.timeFormat, personalPrefs.dayStartHour)
          : null,
        parsed.duration_minutes ? formatDurationMinutes(parsed.duration_minutes) : null,
        parsed.priority < 4 ? 'P' + parsed.priority : null,
      ].filter(Boolean).join(' · ');
      return summary ? { parsed, summary } : null;
    } catch {
      return null;
    }
  }, [subtaskText, personalPrefs.timeFormat, personalPrefs.dayStartHour]);

  // Compact reminder summary for the metadata pill.
  const { label: reminderLabel, off: reminderOff } = reminderSummary(reminderOverrides.tasks[task.id], reminderSettings, task.all_day);
  // An alert of its own (not the default) is worth a chip; the default one lives in the date sheet.
  const showReminderChip = REMINDERS_SUPPORTED && !!task.due_at && reminderOverrides.tasks[task.id] !== undefined;

  const cancelDebounce = () => {
    if (debounceTimer.current) {
      clearTimeout(debounceTimer.current);
      debounceTimer.current = null;
    }
  };

  const saveText = useCallback((patch: TaskPatch) => {
    if (!('notes' in patch) || patch.notes === undefined) {
      flow.update(task.id, patch);
      return;
    }
    flow.update(task.id, patch, notesFrom);
    setNotesFrom(patch.notes ?? '');
    // The list still has the text of before for a moment. Only what arrives from here on may refill the box.
    setSyncedNotes(task.notes ?? '');
  }, [flow, task.id, task.notes, notesFrom]);

  /** Flushes any unsaved title/notes edits immediately and returns the task with those latest values. */
  const flushEdits = (): Task => {
    cancelDebounce();
    if (skipSave.current) return task;
    const trimmedTitle = title.trim();
    const nextTitle = trimmedTitle || task.title;
    const nextNotes = notes.trim() ? notes : null;
    const patch: TaskPatch = {};
    if (trimmedTitle && trimmedTitle !== task.title) patch.title = trimmedTitle;
    if (notesDirty && notes !== (task.notes ?? '')) patch.notes = nextNotes;
    if (Object.keys(patch).length > 0) saveText(patch);
    return { ...task, title: nextTitle, notes: notesDirty ? nextNotes : task.notes };
  };

  const saveTitle = () => {
    cancelDebounce();
    if (skipSave.current) return;
    const next = title.trim();
    if (next && next !== task.title) flow.update(task.id, { title: next });
    else setTitle(task.title);
  };
  const saveNotes = () => {
    cancelDebounce();
    setNotesFocused(false);
    if (skipSave.current) return;
    if (notesDirty && notes !== (task.notes ?? '')) saveText({ notes: notes.trim() ? notes : null });
  };

  // Debounced auto-save so edits while typing land promptly without waiting for blur.
  useEffect(() => {
    if (skipSave.current || (!titleDirty && !notesDirty)) return;
    debounceTimer.current = setTimeout(() => {
      debounceTimer.current = null;
      if (skipSave.current) return;
      const patch: TaskPatch = {};
      if (title.trim() && title.trim() !== task.title) patch.title = title.trim();
      if (notesDirty && notes !== (task.notes ?? '')) patch.notes = notes.trim() ? notes : null;
      if (Object.keys(patch).length > 0) saveText(patch);
    }, 700);
    return () => {
      if (debounceTimer.current) {
        clearTimeout(debounceTimer.current);
        debounceTimer.current = null;
      }
    };
  }, [title, notes, titleDirty, notesDirty, task.id, task.title, task.notes, saveText]);

  // Leaving the screen does not blur a focused field on a phone, so unsaved text (including an inline subtask rename)
  // is also saved on the way out, and when the app goes to the background: its timers stop there and it may be closed.
  const unsaved = useRef({ title, notes, notesDirty, task, save: saveText, update: flow.update, byId });
  useEffect(() => {
    unsaved.current = { title, notes, notesDirty, task, save: saveText, update: flow.update, byId };
  });
  useEffect(() => {
    const save = (): boolean => {
      cancelDebounce();
      if (skipSave.current) return false;
      const { title: lastTitle, notes: lastNotes, notesDirty: unsavedNotes, task: last, save: saveLast, update, byId: latestById } = unsaved.current;
      const patch: TaskPatch = {};
      if (lastTitle.trim() && lastTitle.trim() !== last.title) patch.title = lastTitle.trim();
      if (unsavedNotes && lastNotes !== (last.notes ?? '')) patch.notes = lastNotes.trim() ? lastNotes : null;
      if (Object.keys(patch).length) saveLast(patch);
      const edit = editingSubRef.current;
      const trimmed = edit?.draft.trim();
      const original = edit && latestById.get(edit.id);
      const renamed = !!original && !!trimmed && trimmed !== original.title;
      if (renamed) update(original.id, { title: trimmed });
      return renamed || Object.keys(patch).length > 0;
    };
    const app = AppState.addEventListener('change', (state) => {
      if (state !== 'active' && save()) void checkpointWrites();
    });
    return () => {
      app.remove();
      save();
      editingSubRef.current = null;
    };
  }, []);

  const submittedByNewlineRef = useRef(false);

  const createSubtaskLine = (raw: string, position: number, plain: boolean) => {
    const timezone = deviceTimeZone();
    let input: Parameters<typeof flow.create>[0]['input'] = {
      title: raw, priority: 4, timezone, position, parent_task_id: task.id,
    };
    let tagNames: string[] = [];
    if (!plain) {
      try {
        const { task: parsed } = analyzeTask({ text: raw, timezone });
        if (parsed.title) {
          input = {
            title: parsed.title, priority: parsed.priority, timezone, position,
            parent_task_id: task.id,
            ...(parsed.due_at ? { due_at: parsed.due_at, all_day: parsed.all_day } : {}),
            ...(parsed.recurrence_rule ? { recurrence_rule: parsed.recurrence_rule, recurrence_mode: parsed.recurrence_mode } : {}),
            ...(parsed.recurrence_local_time ? { recurrence_local_time: parsed.recurrence_local_time } : {}),
            ...(parsed.duration_minutes ? { duration_minutes: parsed.duration_minutes } : {}),
          };
          tagNames = parsed.tags;
        }
      } catch {
        // Plain title fallback when the text is not a special schedule phrase.
      }
    }
    flow.create({ input, projectName: null, tagNames });
  };

  const addSubtask = () => {
    if (submittedByNewlineRef.current) {
      submittedByNewlineRef.current = false;
      return;
    }
    const raw = subtaskText.trim();
    if (!raw) return;
    const basePos = nextPosition(subtasks);
    if (raw.includes('\n')) {
      const lines = parseChecklistLines(raw);
      if (lines.length === 0) return;
      lines.forEach((line, index) => createSubtaskLine(line, basePos + index * 1024, !subtaskParse));
      haptic.success();
      setSubtaskText('');
      setSubtaskParse(false);
      if (lines.length > 1) sayDone(`하위 작업 ${lines.length}개를 추가했어요.`);
      subtaskInput.current?.focus();
      return;
    }
    createSubtaskLine(raw, basePos, !subtaskParse);
    haptic.success();
    setSubtaskText('');
    setSubtaskParse(false);
    subtaskInput.current?.focus();
  };

  const handleSubtaskChange = (next: string) => {
    if (next.includes('\n')) {
      const lines = parseChecklistLines(next);
      if (lines.length >= 2) {
        const basePos = nextPosition(subtasks);
        lines.forEach((line, index) => createSubtaskLine(line, basePos + index * 1024, !subtaskParse));
        haptic.success();
        setSubtaskText('');
        setSubtaskParse(false);
        sayDone(`하위 작업 ${lines.length}개를 추가했어요.`);
        subtaskInput.current?.focus();
        return;
      }
      if (lines.length === 1 && /[\r\n]$/.test(next)) {
        submittedByNewlineRef.current = true;
        requestAnimationFrame(() => { submittedByNewlineRef.current = false; });
        const basePos = nextPosition(subtasks);
        createSubtaskLine(lines[0], basePos, !subtaskParse);
        haptic.success();
        setSubtaskText('');
        setSubtaskParse(false);
        subtaskInput.current?.focus();
        return;
      }
      setSubtaskText(lines[0] ?? '');
      if (!lines[0]) setSubtaskParse(false);
      return;
    }
    setSubtaskText(next);
    if (!next) setSubtaskParse(false);
  };

  const saveSubDraft = (edit: { id: string; draft: string }) => {
    const trimmed = edit.draft.trim();
    const original = byId.get(edit.id);
    if (original && trimmed && trimmed !== original.title) flow.update(edit.id, { title: trimmed });
  };

  const startInlineSubtaskEdit = (sub: Task) => {
    haptic.tap();
    const previous = editingSubRef.current;
    if (previous && previous.id !== sub.id) saveSubDraft(previous);
    editingSubRef.current = { id: sub.id, draft: sub.title };
    setEditingSubId(sub.id);
    setEditingSubTitle(sub.title);
  };

  const changeSubDraft = (next: string) => {
    if (editingSubRef.current) editingSubRef.current = { ...editingSubRef.current, draft: next };
    setEditingSubTitle(next);
  };

  const commitInlineSubtaskEdit = (sub: Task, focusNext: boolean) => {
    const edit = editingSubRef.current;
    if (!edit || edit.id !== sub.id) return;
    editingSubRef.current = null;
    saveSubDraft(edit);
    setEditingSubId(null);
    setEditingSubTitle('');
    if (focusNext) {
      setTimeout(() => subtaskInput.current?.focus(), 20);
    }
  };

  // While a subtask is being renamed, its list stays put (a long press in the field selects text).
  const sortable = editingSubId === null;
  const openSubtaskMenu = (sub: Task) => {
    flushEdits();
    const edit = editingSubRef.current;
    if (edit) commitInlineSubtaskEdit(byId.get(edit.id) ?? sub, false);
    setSubtaskMenu(sub);
  };

  // 상위 할 일로 분리 for this subtask: what was typed lands first, the copy takes it along, and the screen closes (the
  // original is hidden until the undo toast goes).
  const splitOff = () => {
    const latest = flushEdits();
    if (!promoteSubtask(latest)) return;
    skipSave.current = true;
    onExiting();
    safeBack();
  };

  const handleToggleMit = () => {
    const undo = dailyFocus.undoOf('mitIds', [task.id]);
    const res = dailyFocus.toggleMit(task.id);
    if (res.full) {
      haptic.warning();
      showToast('오늘의 핵심은 최대 3개까지 지정할 수 있어요.', { why: 'blocked' });
      return;
    }
    haptic.tap();
    showToast(isMit ? '오늘의 핵심에서 해제했어요.' : '오늘의 핵심으로 지정했어요.', {
      actionLabel: '실행 취소',
      onAction: undo,
    });
  };

  const handleToggleEvening = () => {
    haptic.tap();
    const undo = dailyFocus.undoOf('eveningIds', [task.id]);
    if (!isEvening && !ofToday) {
      const undoMove = flow.reschedule(task, todayDate, undefined, { silent: true });
      dailyFocus.toggleEvening(task.id);
      showToast('오늘 저녁으로 옮겼어요.', {
        actionLabel: '실행 취소',
        onAction: () => {
          undo();
          undoMove();
        },
      });
      return;
    }
    dailyFocus.toggleEvening(task.id);
    showToast(isEvening ? '오늘 저녁에서 해제했어요.' : '오늘 저녁으로 옮겼어요.', {
      actionLabel: '실행 취소',
      onAction: undo,
    });
  };

  const applyRepeat = (rule: string | null, mode: RecurrenceMode) => {
    setSheet(null);
    const patch = repeatPatch(task, rule, mode, personalPrefs.dayStartHour);
    if (!patch) return;
    flow.update(task.id, patch);
    if (rule) haptic.tap();
  };

  const applyDuration = (minutes: number | null) => {
    haptic.tap();
    flow.update(task.id, { duration_minutes: minutes });
  };

  const addTag = async () => {
    const name = newTag.trim().replace(/^@/, '');
    if (isHiddenTag(name)) return showToast(kindCopy.reserved, { why: 'blocked' });
    if (!name) return;
    setNewTag('');
    try {
      await attachTagByName(task.id, name);
    } catch (error) {
      showToast(errorMessage(error), { tone: 'error' });
    }
  };

  // The short check animation before completing still completes after the user left, but only goes back from here.
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = isFocused;
  }, [isFocused]);
  useEffect(() => () => {
    onScreen.current = false;
  }, []);
  const complete = () => {
    if (done) return;
    // Unsaved title and notes land before the auto-save is switched off for a one-off task.
    const latest = flushEdits();
    if (!task.recurrence_rule) {
      skipSave.current = true;
      onExiting();
    }
    setDone(true);
    setTimeout(() => {
      flow.complete(latest);
      if (!onScreen.current) return;
      if (task.recurrence_rule) setDone(false);
      else safeBack();
    }, 240);
  };

  const openMoreMenu = () => {
    flushEdits();
    setSheet('more');
  };

  const openBreakdown = () => {
    flushEdits();
    setSheet('breakdown');
  };

  const saveAsTemplate = () => {
    const latest = flushEdits();
    const items = [...subtasks, ...completedSubtasks].map((sub) => sub.title);
    saveCustomTemplate({
      title: latest.title,
      icon: 'check-square',
      notes: latest.notes?.trim() || undefined,
      priority: latest.priority,
      defaultDurationMinutes: latest.duration_minutes ?? undefined,
      tags: attachedTags.length ? attachedTags.map((t) => t.name) : undefined,
      items,
    });
    setSheet(null);
    haptic.success();
    showToast(`‘${latest.title}’${josa(latest.title, '을/를')} 체크리스트 템플릿으로 저장했어요.`, { why: 'unseen' });
  };

  const copyTitle = () => {
    const latest = flushEdits();
    setSheet(null);
    void Clipboard.setStringAsync(latest.title)
      .then(() => showCopied('제목을 복사했어요.'))
      .catch(() => showToast('복사하지 못했어요.', { tone: 'error' }));
  };

  const copyMarkdown = () => {
    const latest = flushEdits();
    setSheet(null);
    const md = toMarkdownChecklist(latest, subtasks, completedSubtasks);
    void Clipboard.setStringAsync(md)
      .then(() => showCopied('체크리스트를 복사했어요.'))
      .catch(() => showToast('복사하지 못했어요.', { tone: 'error' }));
  };

  const openFocus = (autostart = true) => {
    if (!kindsReady || checkOnly) return;
    const latest = flushEdits();
    router.navigate({
      pathname: '/focus',
      params: {
        taskId: latest.id,
        title: latest.title,
        at: String(Date.now()),
        ...(latest.duration_minutes && !taskPomos.get()[latest.id] ? { duration: String(latest.duration_minutes), minutes: String(latest.duration_minutes) } : {}),
        ...(autostart ? { autostart: '1' } : {}),
      },
    });
  };

  const copyToClipboard = () => {
    const latest = flushEdits();
    setSheet(null);
    copyTasksToClipboard([latest], {
      tagsOf: (targetId) => (targetId === latest.id ? attachedTags.map((t) => t.name) : []),
      childrenOf: (targetId) => children.get(targetId) ?? [],
    });
  };

  const duplicateTask = () => {
    const latest = flushEdits();
    setSheet(null);
    flow.duplicate(latest, { openSubtasks: subtasks, completedSubtasks, tagNames: attachedTags.map((t) => t.name) });
  };

  const skipRecurrence = () => {
    // The line stays where it was, so a double tap would skip two and leave an undo for one.
    if (Date.now() - skippedAt.current < 1000) return;
    skippedAt.current = Date.now();
    const latest = flushEdits();
    setSheet(null);
    flow.skipOccurrence(latest);
  };

  const deleteTask = () => {
    cancelDebounce();
    skipSave.current = true;
    onExiting();
    setSheet(null);
    flow.remove(task);
    safeBack();
  };

  useKeyHandler(
    (event) => {
      if (event.modal) return false;
      if (matchesCombo(event, 'mod+enter')) {
        if (event.editing) {
          flushEdits();
          blurActiveInput();
        } else if (!event.repeat) {
          complete();
        }
        return true;
      }
      if (matchesCombo(event, 'escape')) {
        if (event.repeat) return true;
        if (event.editing) {
          flushEdits();
          blurActiveInput();
        } else {
          safeBack();
        }
        return true;
      }
      if (event.editing) return false;

      if (matchesCombo(event, 'e')) {
        titleInput.current?.focus();
        return true;
      }
      if (matchesCombo(event, 'shift+e')) {
        notesInput.current?.focus();
        return true;
      }
      if (matchesCombo(event, 'a')) {
        subtaskInput.current?.focus();
        return true;
      }
      if (matchesCombo(event, 'x') || matchesCombo(event, 'space')) {
        if (!event.repeat) complete();
        return true;
      }
      if (matchesCombo(event, 's') || matchesCombo(event, 'd')) {
        setSheet('schedule');
        return true;
      }
      if (matchesCombo(event, 'p')) {
        setSheet('priority');
        return true;
      }
      if (event.shift && !event.ctrl && !event.alt && !event.meta && ['1', '2', '3', '4'].includes(event.key)) {
        haptic.tap();
        flow.update(task.id, { priority: Number(event.key) as Priority });
        return true;
      }
      if (matchesCombo(event, 'l')) {
        if (!parent) {
          setSheet('project');
          return true;
        }
        return false;
      }
      if (matchesCombo(event, 't')) {
        setSheet('tags');
        return true;
      }
      if (matchesCombo(event, 'r')) {
        setSheet('repeat');
        return true;
      }
      if (matchesCombo(event, 'u')) {
        setSheet('duration');
        return true;
      }
      if (matchesCombo(event, 'f')) {
        if (!event.repeat) openFocus(true);
        return true;
      }
      if (matchesCombo(event, 'm')) {
        openMoreMenu();
        return true;
      }
      if (matchesCombo(event, 'delete')) {
        if (!event.repeat) {
          deleteTask();
        }
        return true;
      }
      if (matchesCombo(event, 'backspace')) {
        if (!event.repeat) safeBack();
        return true;
      }
      return false;
    },
    { priority: KEY_PRIORITY.screen, enabled: isFocused && sheet === null && subtaskMenu === null && !drawerOpen },
  );

  useKeyHandler(
    (event) => {
      if (event.editing) return false;
      if (sheet === 'priority') {
        if (!event.ctrl && !event.alt && !event.meta && !event.shift && ['1', '2', '3', '4'].includes(event.key)) {
          haptic.tap();
          flow.update(task.id, { priority: Number(event.key) as Priority });
          setSheet(null);
          return true;
        }
        return false;
      }
      if (sheet === 'duration') {
        if (matchesCombo(event, '-')) {
          if (task.duration_minutes !== null) {
            applyDuration(task.duration_minutes <= 5 ? null : task.duration_minutes - 5);
          }
          return true;
        }
        if (matchesCombo(event, '+') || matchesCombo(event, '=')) {
          applyDuration(task.duration_minutes === null ? 15 : Math.min(1440, task.duration_minutes + 5));
          return true;
        }
        if (matchesCombo(event, '0')) {
          applyDuration(null);
          return true;
        }
        if (matchesCombo(event, 'enter')) {
          if (!event.repeat) setSheet(null);
          return true;
        }
        return false;
      }
      if (sheet === 'more' || sheet === 'copy') {
        if (matchesCombo(event, 'c')) {
          if (!event.repeat) copyMarkdown();
          return true;
        }
        if (matchesCombo(event, 'd')) {
          if (!event.repeat) duplicateTask();
          return true;
        }
        if (matchesCombo(event, 'delete')) {
          if (!event.repeat) deleteTask();
          return true;
        }
        return false;
      }
      return false;
    },
    {
      priority: KEY_PRIORITY.sheet,
      enabled: isFocused && !drawerOpen && subtaskMenu === null && (sheet === 'priority' || sheet === 'duration' || sheet === 'more' || sheet === 'copy'),
    },
  );

  const moreMaxHeight = Math.min(480, Math.max(240, windowHeight * 0.65));
  const startAfterName = startLabel?.replace(/ 완료 후$/, '');
  const tagLine = attachedTags.map((tag) => '@' + tag.name).join(' ');
  const chevron = <Icon name="chevron-right" size={18} color={colors.textFaint} />;
  const open = (next: ModalKind) => () => {
    haptic.tap();
    setSheet(next);
  };

  return (
    <Screen>
      <View style={styles.bar}>
        <IconButton name="arrow-left" label="뒤로" onPress={safeBack} />
        {parent ? (
          <Pressable
            accessibilityRole="button" accessibilityLabel={'상위 할 일 ' + parent.title + ' 열기'}
            onPress={() => {
              flushEdits();
              router.replace({ pathname: '/task/[id]', params: { id: parent.id } });
            }}
            style={({ pressed }) => [styles.crumb, { opacity: pressed ? 0.6 : 1 }]}>
            <Icon name="corner-left-up" size={14} color={colors.textMuted} />
            <Txt variant="smallStrong" tone="muted" numberOfLines={1} style={styles.crumbText}>{parent.title}</Txt>
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button" accessibilityLabel="목록·섹션 바꾸기"
            onPress={() => setSheet('project')}
            style={({ pressed }) => [styles.crumb, { opacity: pressed ? 0.6 : 1 }]}>
            <Icon name={projectName ? (projMeta?.icon ?? 'hash') : 'inbox'} size={14} color={listColor(projMeta?.color, isDark) ?? colors.textFaint} />
            <Txt variant="smallStrong" tone="muted" numberOfLines={1} style={styles.crumbText}>
              {projectName ? (sectionName ? `${projectName} · ${sectionName}` : projectName) : '미분류'}
            </Txt>
            <Icon name="chevron-down" size={13} color={colors.textFaint} />
          </Pressable>
        )}
        <View style={{ flex: 1 }} />
        <AssistantButton onOpen={flushEdits} />
        <IconButton name="more-horizontal" label="더 보기" color={colors.textMuted} onPress={openMoreMenu} />
      </View>

      <ScreenKeyboardAvoid scroll={scrollRef}><SortScrollContext.Provider value={sortScroll}>
        <GestureScrollView
          ref={scrollRef} scrollEnabled={scrollEnabled} onScroll={onScroll} scrollEventThrottle={16}
          onLayout={onScrollLayout} onContentSizeChange={onContentSizeChange}
          contentContainerStyle={{ paddingBottom: space.xl + insets.bottom }} keyboardShouldPersistTaps="handled">
          {/* Meta line: done · when (date, time, repeat) · quiet duration chip · priority flag. */}
          <View style={styles.meta}>
            <Checkbox checked={done} size={22} priority={task.priority} onPress={complete} label="완료" />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={due ? `일정 ${due}${repeat ? ', ' + repeat : ''} 바꾸기` : '날짜 · 시간 · 반복 정하기'}
              onPress={() => {
                haptic.tap();
                setSheet('schedule');
              }}
              style={({ pressed }) => [
                styles.when,
                { backgroundColor: due && !late ? colors.accentSoft : colors.surfaceMuted, opacity: pressed ? 0.7 : 1 },
              ]}>
              <Icon name="calendar" size={14} color={late ? colors.danger : due ? colors.accentText : colors.textMuted} />
              <Txt variant="smallStrong" tone={late ? 'danger' : due ? 'accent' : 'muted'} numberOfLines={1} style={styles.whenText}>
                {due ?? '날짜 · 시간'}
              </Txt>
              {repeat ? (
                <>
                  <Icon name="repeat" size={12} color={due && !late ? colors.accentText : colors.textMuted} />
                  <Txt variant="small" tone={due && !late ? 'accent' : 'muted'} numberOfLines={1} style={styles.whenRepeat}>{repeat}</Txt>
                </>
              ) : null}
            </Pressable>
            <View style={{ flex: 1 }} />
            <Pressable
              accessibilityRole="button" accessibilityLabel={priorityA11y(task.priority)} hitSlop={6}
              onPress={() => {
                haptic.tap();
                setSheet('priority');
              }}
              style={({ pressed }) => [styles.flag, pressed && { backgroundColor: colors.surfaceMuted }]}>
              <Icon name="flag" size={20} color={task.priority < 4 ? priorityTone(colors, task.priority).mark : colors.textFaint} />
            </Pressable>
          </View>

          {task.recurrence_rule && task.due_at ? (
            <Pressable
              accessibilityRole="button" onPress={skipRecurrence}
              style={({ pressed }) => [styles.skip, { opacity: pressed ? 0.6 : 1 }]}>
              <Icon name="skip-forward" size={14} color={colors.textMuted} />
              <Txt variant="small" tone="muted">이번만 건너뛰기</Txt>
            </Pressable>
          ) : null}

          <View style={styles.hero}>
            <TextInput
              ref={titleInput}
              value={title} onChangeText={setTitle} onBlur={saveTitle} multiline submitBehavior="blurAndSubmit" maxLength={500}
              accessibilityLabel="제목" placeholder="제목" placeholderTextColor={colors.textFaint}
              style={[type.heading, styles.title, { color: colors.text }, NO_WEB_OUTLINE]} />
            <TextInput
              ref={notesInput}
              value={notes} onChangeText={setNotes} onFocus={() => setNotesFocused(true)} onBlur={saveNotes} multiline maxLength={10000}
              placeholder="메모" placeholderTextColor={colors.textFaint} accessibilityLabel="메모"
              style={[type.body, styles.notes, { color: colors.textMuted }, NO_WEB_OUTLINE]} />
            {noteLinks.length > 0 ? (
              <View style={styles.chipLine}>
                {noteLinks.map((url) => (
                  <Pressable
                    key={url}
                    accessibilityRole="link"
                    accessibilityLabel={'링크 열기 ' + url}
                    onPress={() => {
                      haptic.tap();
                      void Linking.openURL(url).catch(() => showToast('링크를 열지 못했어요.', { tone: 'error' }));
                    }}
                    style={({ pressed }) => [
                      styles.noteLinkPill,
                      { backgroundColor: colors.surfaceMuted, borderColor: colors.border, opacity: pressed ? 0.65 : 1 },
                    ]}>
                    <Icon name="external-link" size={12} color={colors.accentText} />
                    <Txt variant="caption" tone="accent" numberOfLines={1} style={{ maxWidth: 240, fontWeight: '600' }}>
                      {url.replace(/^https?:\/\//, '')}
                    </Txt>
                  </Pressable>
                ))}
              </View>
            ) : null}
            <PracticeRow day={todayIso} target={{ kind: 'task', id: task.id }} />
            {app ? <TaskAppRow taskId={task.id} checkOnly={checkOnly} /> : null}
            {/* Only what is set, each with its own way to change it. What is not set waits in 추가 설정. */}
            {parent || isMit || isEvening || showReminderChip || attachedTags.length || durationLabel || startAfterName || checkOnly || pomo ? (
              <View style={styles.chipLine}>
                {parent ? <Chip icon="corner-left-up" label="일반 할 일로 빼기" onPress={splitOff} /> : null}
                {!parent && isMit ? (
                  <Chip icon="star" label="핵심" accessibilityLabel="오늘의 핵심 해제" selected onPress={handleToggleMit} />
                ) : null}
                {!parent && isEvening ? (
                  <Chip icon="moon" label="저녁" accessibilityLabel="오늘 저녁 해제" selected onPress={handleToggleEvening} />
                ) : null}
                {showReminderChip ? (
                  <Chip
                    icon={reminderOff ? 'bell-off' : 'bell'} label={reminderLabel} tone={reminderOff ? undefined : 'set'}
                    onPress={() => setSheet('reminder')} />
                ) : null}
                {attachedTags.map((tag) => (
                  <Chip key={tag.id} label={'@' + tag.name} tone="set" onPress={() => setSheet('tags')} />
                ))}
                {durationLabel ? (
                  <Chip icon="clock" label={durationLabel} accessibilityLabel={`소요 시간 ${durationLabel}`} tone="set" onPress={() => setSheet('duration')} />
                ) : null}
                {kindsReady && !checkOnly && pomo ? <TaskPomoRow taskId={task.id} chip /> : null}
                {!parent && startAfterName ? (
                  <Chip
                    icon="link" label={startAfterName} accessibilityLabel={`먼저 끝낼 일 ${startAfterName}`} tone="set"
                    onPress={() => setSheet('after')} />
                ) : null}
                {checkOnly ? (
                  <Chip
                    icon="check-square" label={kindCopy.check} accessibilityLabel={`${kindCopy.heading}, ${kindCopy.check}`} tone="set"
                    onPress={() => setDetailsOpen(true)} />
                ) : null}
              </View>
            ) : null}
          </View>

          <SectionCard
            style={styles.detailsCard}
            header={(
              <Pressable
                accessibilityRole="button" accessibilityLabel="추가 설정" accessibilityState={{ expanded: detailsOpen }} aria-expanded={detailsOpen}
                onPress={() => {
                  haptic.tap();
                  setDetailsOpen(!detailsOpen);
                }}
                style={({ pressed }) => [styles.detailsHead, { opacity: pressed ? 0.6 : 1 }]}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt variant="section" tone="muted">추가 설정</Txt>
                  {detailsOpen ? null : (
                    <Txt variant="meta" tone="muted">
                      {['태그', '소요 시간', ...(parent ? [] : ['먼저 끝낼 일']), ...(kindsReady ? [kindCopy.heading, '뽀모도로'] : [])].join(' · ')}
                    </Txt>
                  )}
                </View>
                <Icon name={detailsOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textFaint} />
              </Pressable>
            )}>
            {detailsOpen ? (
              <View style={styles.details}>
                <Row icon="at-sign" label="태그" detail={tagLine || '없음'} detailBelow={narrow} trailing={chevron} onPress={open('tags')} />
                <Row icon="clock" label="소요 시간" detail={durationLabel ?? '없음'} detailBelow={narrow} trailing={chevron} onPress={open('duration')} />
                {parent ? null : (
                  <Row icon="link" label="먼저 끝낼 일" detail={startAfterName ?? '없음'} detailBelow={narrow} trailing={chevron} onPress={open('after')} />
                )}
                {kindsReady && !checkOnly ? <TaskPomoRow taskId={task.id} /> : null}
                {app ? null : <TaskAppRow taskId={task.id} checkOnly={checkOnly} />}
                {kindsReady ? (
                  <TaskKindToggle value={checkOnly ? 'check' : 'focus'} onChange={kind => setTaskKind(task.id, kind)} />
                ) : null}
              </View>
            ) : null}
          </SectionCard>

          <SectionCard
            style={styles.subCard}
            header={(
              <View style={styles.subtaskHeader}>
                <Txt variant="section" tone="muted" accessibilityRole="header">하위 작업</Txt>
                {totalSubtasks > 0 ? (
                  <Txt variant="small" tone="faint" tabular>{`${completedSubtasks.length}/${totalSubtasks}`}</Txt>
                ) : null}
                <View style={{ flex: 1 }} />
                {completedSubtasks.length > 0 ? (
                  <Pressable
                    accessibilityRole="button" accessibilityLabel="하위 작업 체크 모두 해제" hitSlop={8}
                    onPress={() => {
                      haptic.tap();
                      flow.resetChecklist(completedSubtasks);
                    }}
                    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 4, opacity: pressed ? 0.6 : 1 })}>
                    <Icon name="rotate-ccw" size={12} color={colors.accentText} />
                    <Txt variant="caption" tone="accent" style={{ fontWeight: '600' }}>완료 {completedSubtasks.length}개 체크 해제</Txt>
                  </Pressable>
                ) : null}
              </View>
            )}>
            {totalSubtasks > 0 ? (
              <View style={styles.progressWrap}>
                <ProgressBar value={progressRatio} color={colors.accent} height={3} />
              </View>
            ) : null}

            {subtasks.length ? (
              <SortableList
                items={subtasks} keyOf={(sub) => sub.id} enabled={sortable}
                onReorder={(ordered, moved) => flow.reorder(positionsFor(ordered, moved))}
                onHold={openSubtaskMenu}
                renderItem={(sub) => (
                  <InlineSubtaskRow
                    sub={sub}
                    timeFormat={personalPrefs.timeFormat}
                    dayStartHour={personalPrefs.dayStartHour}
                    editing={editingSubId === sub.id}
                    draftTitle={editingSubTitle}
                    showHandle={sortable && subtasks.length > 1}
                    onChangeDraft={changeSubDraft}
                    onCommitEdit={(focusNext) => commitInlineSubtaskEdit(sub, focusNext)}
                    onComplete={() => flow.complete(sub)}
                    onDelete={() => flow.remove(sub)}
                    onMenu={() => openSubtaskMenu(sub)}
                    listOwnsHold={sortable} />
                )} />
            ) : null}

            <View ref={subtaskRow} style={styles.inlineAdd}>
              <Icon name="plus" size={18} color={colors.textMuted} />
              <TextInput
                ref={subtaskInput}
                onFocus={onSubtaskFocus} onBlur={onSubtaskBlur}
                value={subtaskText}
                onChangeText={handleSubtaskChange}
                placeholder="하위 작업 추가"
                placeholderTextColor={colors.textFaint}
                multiline
                numberOfLines={1}
                returnKeyType="done"
                submitBehavior="submit"
                onSubmitEditing={addSubtask}
                maxLength={2000}
                accessibilityLabel="하위 작업 추가"
                style={[type.body, { flex: 1, color: colors.text, paddingVertical: 10, textAlignVertical: 'center' }, NO_WEB_OUTLINE]} />
              {subtaskText.trim() ? (
                <Pressable
                  accessibilityRole="button" accessibilityLabel="하위 작업 저장" onPress={addSubtask} hitSlop={8}
                  style={({ pressed }) => [styles.inlineSend, { backgroundColor: colors.accent, opacity: pressed ? 0.7 : 1 }]}>
                  <Icon name="arrow-up" size={16} color={colors.onAccent} />
                </Pressable>
              ) : null}
            </View>
            {subtaskPreview ? (
              <View style={[styles.subPreview, { backgroundColor: colors.surfaceMuted }]}>
                <Txt variant="caption" tone={subtaskParse ? 'default' : 'muted'} numberOfLines={1} style={{ flex: 1 }}>
                  {(subtaskParse ? '자동 인식 · ' : '날짜·우선순위 인식 가능 · ') + subtaskPreview.summary}
                </Txt>
                <Pressable
                  accessibilityRole="button" accessibilityLabel={subtaskParse ? '입력한 그대로 추가' : '인식한 날짜와 우선순위 적용'}
                  hitSlop={8} onPress={() => setSubtaskParse((on) => !on)}>
                  <Txt variant="caption" tone={subtaskParse ? 'muted' : 'accent'} style={{ fontWeight: '600' }}>
                    {subtaskParse ? '그대로 입력' : '적용'}
                  </Txt>
                </Pressable>
              </View>
            ) : null}

            {completedSubtasks.length > 0 ? (
              <View style={[styles.completedWrap, { borderTopColor: colors.border }]}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`완료한 하위 작업 ${completedSubtasks.length}개 ${showCompletedSubs ? '접기' : '펼치기'}`}
                  onPress={() => {
                    haptic.tap();
                    setCompletedSubsOverride(!showCompletedSubs);
                  }}
                  style={({ pressed }) => [styles.completedToggle, { opacity: pressed ? 0.6 : 1 }]}>
                  <Icon name={showCompletedSubs ? 'chevron-down' : 'chevron-right'} size={15} color={colors.textFaint} />
                  <Txt variant="smallStrong" tone="muted" tabular>
                    {showCompletedSubs
                      ? `완료한 하위 작업 ${completedSubtasks.length}`
                      : `완료한 하위 작업 ${completedSubtasks.length}개 보기`}
                  </Txt>
                </Pressable>
                {showCompletedSubs ? completedSubtasks.map((sub, index) => (
                  <View key={sub.id} style={[styles.subRow, { borderBottomColor: colors.border },
                    index === completedSubtasks.length - 1 && { borderBottomWidth: 0 }]}>
                    <SubtaskCheck checked label={sub.title + ' 완료 취소'} onToggle={() => flow.reopen(sub)}
                      onMenu={() => openSubtaskMenu(sub)} style={({ pressed }) => [styles.subTitleTouch, pressed && { opacity: 0.65 }]}>
                      <CheckMark checked done size={18} priority={sub.priority} />
                      <Text numberOfLines={2} style={[type.taskTitle as TextStyle, taskTitleFace, { color: colors.textFaint, textDecorationLine: 'line-through', flex: 1 }]}>
                        {sub.title}
                      </Text>
                    </SubtaskCheck>
                    <IconButton
                      name="more-horizontal" label={sub.title + ' 하위 작업 메뉴'} size={16} color={colors.textFaint}
                      onPress={() => openSubtaskMenu(sub)} style={{ width: 36, height: 40 }} />
                  </View>
                )) : null}
              </View>
            ) : null}
          </SectionCard>

          {allSubtasksDone ? (
            <View style={[styles.allDoneCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <Icon name="check-circle" size={16} color={colors.accentText} />
              <Txt variant="small" tone="muted" style={{ flex: 1 }}>하위 작업을 모두 완료했어요.</Txt>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="상위 할 일 완료"
                hitSlop={8}
                onPress={complete}
                style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>
                <Txt variant="smallStrong" tone="accent">완료</Txt>
              </Pressable>
            </View>
          ) : null}
        </GestureScrollView>

        {/* The one filled button. It steps aside for the keyboard, so the text being written keeps the room. */}
        {kindsReady && !checkOnly && !keyboardUp ? (
          <View style={[styles.start, { paddingBottom: insets.bottom + space.md }]}>
            <Button icon="play" label="집중 시작" onPress={() => openFocus(true)} style={styles.startButton} />
          </View>
        ) : null}
      </SortScrollContext.Provider></ScreenKeyboardAvoid>

      <ScheduleSheet task={sheet === 'schedule' ? task : null} onClose={() => setSheet(null)} onPick={flow.reschedule} />
      <RepeatSheet
        visible={sheet === 'repeat'} currentRule={task.recurrence_rule} currentMode={task.recurrence_mode}
        dueAt={task.due_at} timezone={task.timezone} allDay={task.all_day} localTime={task.recurrence_local_time}
        onClose={() => setSheet(null)} onSelect={applyRepeat} />

      <Sheet visible={sheet === 'duration'} onClose={() => setSheet(null)} title="예상 소요 시간">
        {sheet === 'duration' ? (
          <View style={{ gap: space.md }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
              <Chip
                icon="slash" label="없음" selected={task.duration_minutes === null}
                onPress={() => {
                  applyDuration(null);
                  setSheet(null);
                }} />
              {durationPresets.map((mins) => (
                <Chip
                  key={mins} icon="clock" label={formatDurationMinutes(mins)} selected={task.duration_minutes === mins}
                  onPress={() => {
                    applyDuration(mins);
                    setSheet(null);
                  }} />
              ))}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
              <Txt variant="bodyStrong" style={{ flex: 1 }}>직접 조정</Txt>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="5분 줄이기"
                accessibilityState={{ disabled: task.duration_minutes === null }}
                disabled={task.duration_minutes === null}
                hitSlop={8}
                onPress={() => {
                  if (task.duration_minutes === null) return;
                  applyDuration(task.duration_minutes <= 5 ? null : task.duration_minutes - 5);
                }}
                style={({ pressed }) => [
                  styles.durationStepBtn,
                  {
                    backgroundColor: colors.surfaceMuted,
                    opacity: task.duration_minutes === null ? 0.35 : pressed ? 0.65 : 1,
                  },
                ]}>
                <Icon name="minus" size={18} color={task.duration_minutes === null ? colors.textFaint : colors.text} />
              </Pressable>
              <Txt variant="bodyStrong" tone={task.duration_minutes === null ? 'faint' : 'default'} style={{ minWidth: 82, textAlign: 'center' }}>
                {task.duration_minutes !== null ? formatDurationMinutes(task.duration_minutes) : '없음'}
              </Txt>
              <IconButton
                name="plus" label="5분 늘리기" size={18}
                onPress={() => applyDuration(task.duration_minutes === null ? 15 : Math.min(1440, task.duration_minutes + 5))}
                style={{ backgroundColor: colors.surfaceMuted, width: 36, height: 36 }} />
            </View>
            <Button label="완료" onPress={() => setSheet(null)} />
          </View>
        ) : null}
      </Sheet>

      <Sheet visible={sheet === 'reminder'} onClose={() => setSheet(null)} title="알림">
        {sheet === 'reminder' ? (
          <TaskReminderPicker
            taskId={task.id} allDay={task.all_day} dueAt={task.due_at} timezone={task.timezone}
            repeats={!!task.recurrence_rule} onPicked={() => setSheet(null)} />
        ) : null}
      </Sheet>

      <StartAfterSheet
        visible={sheet === 'after'} taskId={task.id} targetDate={dueDate(task)?.toString() ?? null} value={startLink}
        onChange={(link) => setTaskLink(task.id, link)} onClose={() => setSheet(null)} />

      <Sheet visible={sheet === 'priority'} onClose={() => setSheet(null)} title="우선순위">
        {sheet === 'priority' ? (
          <PriorityPicker
            layout="list" value={task.priority}
            onChange={(priority) => {
              haptic.tap();
              flow.update(task.id, { priority });
              setSheet(null);
            }} />
        ) : null}
      </Sheet>

      <Sheet visible={sheet === 'project'} onClose={() => setSheet(null)} title="목록 · 섹션">
        {sheet === 'project' ? (
          <ScrollView style={{ maxHeight: Math.min(420, Math.max(220, windowHeight * 0.56)) }}>
            <Row
              icon="inbox" label="미분류"
              trailing={!task.project_id ? <Icon name="check" size={18} color={colors.accentText} /> : undefined}
              onPress={() => {
                flow.update(task.id, { project_id: null, section_id: null });
                setSheet(null);
              }} />
            {projectSheetGroups.map(({ project, meta, sections: projSections }) => (
              <View key={project.id}>
                <Row
                  leading={<Icon name={meta?.icon ?? 'hash'} size={20} color={listColor(meta?.color, isDark) ?? colors.textMuted} />}
                  label={project.name}
                  trailing={task.project_id === project.id && !task.section_id ? <Icon name="check" size={18} color={colors.accentText} /> : undefined}
                  onPress={() => {
                    flow.update(task.id, { project_id: project.id, section_id: null });
                    setSheet(null);
                  }} />
                {projSections.map((section) => (
                  <View key={section.id} style={{ paddingLeft: space.xl }}>
                    <Row
                      icon="bookmark" label={section.name}
                      trailing={task.section_id === section.id ? <Icon name="check" size={18} color={colors.accentText} /> : undefined}
                      onPress={() => {
                        flow.update(task.id, { project_id: project.id, section_id: section.id });
                        setSheet(null);
                      }} />
                  </View>
                ))}
              </View>
            ))}
          </ScrollView>
        ) : null}
      </Sheet>

      <Sheet visible={sheet === 'tags'} onClose={() => setSheet(null)} title="태그">
        {sheet === 'tags' ? (
          <View style={{ gap: space.md }}>
            {tags?.length ? (
              <ScrollView style={{ maxHeight: Math.min(280, Math.max(160, windowHeight * 0.36)) }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                  {tags.map((tag) => {
                    const on = attachedIds.has(tag.id);
                    return (
                      <Chip
                        key={tag.id} icon="tag" label={tag.name} selected={on}
                        onPress={() => flow.setTags({ taskId: task.id, attach: on ? [] : [tag.id], detach: on ? [tag.id] : [] })} />
                    );
                  })}
                </View>
              </ScrollView>
            ) : <Txt variant="small" tone="muted">아직 태그가 없어요.</Txt>}
            <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
              <TextInput
                value={newTag} onChangeText={setNewTag} placeholder="새 태그 이름" placeholderTextColor={colors.textFaint} maxLength={120}
                autoCapitalize="none" returnKeyType="done" onSubmitEditing={addTag} accessibilityLabel="새 태그 이름"
                style={[type.body, styles.tagInput, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text, flex: 1 }]} />
              <Button label="추가" kind="secondary" onPress={addTag} disabled={!newTag.trim()} style={{ minHeight: 46 }} />
            </View>
          </View>
        ) : null}
      </Sheet>

      <Sheet
        visible={sheet === 'more' || sheet === 'copy'} onClose={() => setSheet(null)}
        onBack={sheet === 'copy' ? () => setSheet('more') : undefined}>
        {sheet === 'more' ? (
          <ScrollView style={{ maxHeight: moreMaxHeight }} showsVerticalScrollIndicator={false}>
            {parent ? null : (
              <View style={{ marginBottom: space.sm }}>
                <Tiles ruler="오늘의 핵심" columns={[2]}>
                  <Tile
                    icon="star" label="오늘의 핵심" accessibilityLabel={isMit ? '오늘의 핵심 해제' : undefined} selected={isMit}
                    onPress={() => {
                      setSheet(null);
                      handleToggleMit();
                    }} />
                  <Tile
                    icon="moon" label="오늘 저녁" accessibilityLabel={isEvening ? '오늘 저녁 해제' : undefined} selected={isEvening}
                    onPress={() => {
                      setSheet(null);
                      handleToggleEvening();
                    }} />
                </Tiles>
              </View>
            )}
            {/* Swapping `sheet` closes 더 보기 as AI로 쪼개기 opens, so the two never stack. */}
            {parent ? null : <Row icon="layers" label="AI로 쪼개기" trailing={chevron} onPress={openBreakdown} />}
            <Row icon="copy" label="복사 · 복제" trailing={chevron} onPress={() => setSheet('copy')} />
            <Divider style={{ marginVertical: space.xs }} />
            <Row icon="trash-2" label="할 일 삭제" tone="danger" onPress={deleteTask} />
          </ScrollView>
        ) : sheet === 'copy' ? (
          <ScrollView style={{ maxHeight: moreMaxHeight }} showsVerticalScrollIndicator={false}>
            <PageHead title="복사 · 복제" onBack={() => setSheet('more')} />
            <Row icon="copy" label="할 일 복사" detail="다른 날짜·목록에 붙여넣기" detailBelow onPress={copyToClipboard} />
            <Row icon="plus-square" label="할 일 복제" onPress={duplicateTask} />
            <Row icon="type" label="제목 복사" onPress={copyTitle} />
            <Row icon="clipboard" label="체크리스트 복사" onPress={copyMarkdown} />
            <Row icon="bookmark" label="체크리스트 템플릿으로 저장" onPress={saveAsTemplate} />
          </ScrollView>
        ) : null}
      </Sheet>
      {sheet === 'breakdown' ? <AiBreakdownSheet task={task} visible onClose={() => setSheet(null)} /> : null}
      <SubtaskMenu task={subtaskMenu} onClose={() => setSubtaskMenu(null)} onRename={startInlineSubtaskEdit} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', paddingLeft: space.xs, paddingRight: space.sm, height: 52, gap: 2 },
  crumb: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: space.sm, paddingVertical: 6, flexShrink: 1, maxWidth: 260 },
  crumbText: { flexShrink: 1 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: space.lg, paddingRight: space.sm, minHeight: 44 },
  when: {
    flexDirection: 'row', alignItems: 'center', gap: 5, height: 32, paddingHorizontal: 10, borderRadius: radius.pill, flexShrink: 1,
  },
  whenText: { flexShrink: 1 },
  whenRepeat: { flexShrink: 2 },
  flag: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  hero: { paddingHorizontal: space.lg, paddingTop: space.xs, paddingBottom: space.md, gap: space.xs },
  title: { padding: 0, textAlignVertical: 'top' },
  notes: { paddingVertical: 2, minHeight: 28, textAlignVertical: 'top' },
  chipLine: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingTop: space.xs },
  noteLinkPill: {
    flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 9, height: 28,
    borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth,
  },
  skip: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, minHeight: 44, marginLeft: space.lg + 22 + space.sm, paddingHorizontal: 10 },
  detailsCard: { marginTop: space.xs, paddingTop: 0, paddingBottom: 0 },
  detailsHead: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52, paddingHorizontal: space.lg, paddingVertical: space.md },
  details: { paddingHorizontal: space.lg, paddingBottom: space.sm },
  subCard: { marginTop: CARD_GAP },
  subtaskHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.lg, minHeight: 38 },
  progressWrap: { paddingHorizontal: space.lg, paddingBottom: space.xs },
  subRow: {
    flexDirection: 'row', alignItems: 'center', gap: 6, paddingRight: space.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  subTitleTouch: {
    flex: 1, flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', gap: space.md,
    minHeight: 48, paddingVertical: 8, paddingLeft: space.lg,
  },
  subInlineInput: { flex: 1, paddingVertical: 0, paddingHorizontal: 0 },
  handle: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  inlineAdd: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingLeft: space.lg, paddingRight: space.md, minHeight: 44 },
  inlineSend: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  subPreview: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm,
    marginHorizontal: space.md, marginBottom: space.xs, paddingHorizontal: space.md, paddingVertical: 6, borderRadius: radius.sm,
  },
  completedWrap: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: space.xs },
  completedToggle: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.lg, paddingVertical: space.sm },
  allDoneCard: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm,
    marginHorizontal: CARD_INSET, marginTop: space.sm,
    paddingHorizontal: space.lg, paddingVertical: space.md,
    borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth,
  },
  start: { paddingHorizontal: CARD_INSET, paddingTop: space.sm },
  startButton: { minHeight: 52 },
  durationStepBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  tagInput: { minHeight: 46, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.md },
  // The read-only screen of a completed one-off task.
  doneBanner: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm,
    marginHorizontal: CARD_INSET, marginBottom: space.md,
    paddingHorizontal: space.md, paddingVertical: 10,
    borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth,
  },
  doneHero: { paddingHorizontal: space.lg, paddingTop: space.xs, gap: 6 },
  doneTitleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  doneNotes: { paddingLeft: 36, paddingVertical: 2 },
  doneAction: { paddingHorizontal: CARD_INSET, paddingTop: space.xl },
});
