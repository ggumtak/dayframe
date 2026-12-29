import { meditationLabels } from '@/features/meditation/assistant';
import { applyMeditation, meditationWorkspace } from '@/features/meditation/assistantRuntime';
import { applyTaskApp, describeApp, describeSubjectApps, linkedTaskApps } from '@/features/appLink/assistant';
import { taskPomos } from '@/features/tasks/taskPomo';
import { copyTaskApps, taskApps } from '@/features/appLink/taskApps';
import { breakIdeas } from '@/features/breakIdeas/store';
import { inferTaskKind, visibleTags } from '@/features/tasks/taskKind';
import { kindCopy } from '@/features/tasks/taskKindCopy';
import { copySources, kindReader, liveKinds } from '@/features/tasks/useTaskKinds';
import { applyStepProposal, assertReadable, type StepBatch, stepToday } from '@/features/habitSteps/actions';
import { habitDetailsForPrompt, parentLabel, type StepContext, undoBatch } from '@/features/habitSteps/assistant';
import { stepCopy } from '@/features/habitSteps/copy';
import { activeStepHabit, viewSteps } from '@/features/habitSteps/state';
import { showCopied } from '@/lib/copiedToast';
import { uuid } from '@/lib/ids';
import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams } from 'expo-router';
import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  FlatList,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  type TextInputInstance,
  View,
} from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Button, Chip, Divider, Icon, IconButton, Row, safeBack, Sheet, Txt } from '@/components/ui';
import { claimedAccountId, queryClient } from '@/data/client';
import { useDeleteFocus } from '@/data/focus';
import { requireHabitHistory, useHabitActions, useHabits } from '@/data/habits';
import { keys, writes } from '@/data/keys';
import {
  hideTasks,
  isTaskHidden,
  nextDueAfterComplete,
  nextPosition,
  openFamily,
  unhideTasks,
  useProjectActions,
  useProjects,
  useSectionActions,
  useSections,
  useTagActions,
  useTags,
  useTaskActions,
  useTasks,
  setTaskKind,
} from '@/data/tasks';
import { withDescendants } from '@/data/taskTree';
import { api } from '@/lib/api';
import {
  appendChatToRoom,
  askChat,
  AUTO_RESET_OPTIONS,
  type AutoResetDays,
  type ChatMessage,
  type ChatMessageStatus,
  type ChatRoom,
  checkAndApplyAutoReset,
  clearChatRoom,
  createChatRoom,
  DEFAULT_ROOM_TITLE,
  deleteChatRoom,
  getActiveRoom,
  setAutoResetDays,
  switchChatRoom,
} from '@/features/ai/askChat';
import { outcomeMessage } from '@/features/ai/askChatModel';
import {
  type AskChoice,
  type AskDraftAction,
  type AskRequest,
  askRequest,
  boxUnanswered,
  cancelAskRoom,
  clearAskRoomRuntime,
  getAskRoomRuntime,
  dropUnanswered,
  forgetChoices,
  isAskRoomBusy,
  isAskRoomOccupied,
  leaveUnanswered,
  NO_CHOICE,
  registerAskScreenMount,
  runAskInBackground,
  sendBoxed,
  setAskRoomDrafts,
  unboxUnanswered,
  updateAskRoomDrafts,
  useAskGlobalSummary,
  useAskRoomRuntime,
} from '@/features/ai/askRuntime';
import { askedReminder } from '@/features/ai/askedReminder';
import { runAi } from '@/features/ai/client';
import {
  buildDeleteConfirmCopy, habitState,
  COMMAND_KIND_LABEL,
  type DeleteConfirmLookup,
  isDeleteAction,
  keptLocal,
  blocksBatchUndo,
  isIrreversibleDeleteAction,
  requiresDeleteConfirmation,
} from '@/features/ai/commandMeta';
import { AiErrorView, AiLoading, AiScreen, KeyGate, Toggle, UsageLine } from '@/features/ai/components';
import { useAiKeyStatus } from '@/features/ai/keyStore';
import { PRIORITY_LABEL } from '@/features/ai/labels';
import {
  buildCommandTaskTree,
  collectCommandTaskIds,
  commandTaskNotes,
  COMMAND_SYSTEM,
  type CommandCompletedTaskInput,
  type CommandDayScheduleInput,
  type CommandHabitInput,
  type CommandInsightInput,
  type CommandListInput,
  type CommandRotationInput,
  type CommandSectionInput,
  type CommandTagInput,
  type CommandTaskInput,
  commandUserParts,
  fromChat,
  pickAskEffort,
} from '@/features/ai/prompts';
import {
  type AiSettingKey,
  type CommandAction,
  type CommandHabitDays,
  type CommandInstalledApp,
  commandSchema,
  notesMoved,
} from '@/features/ai/schemas';
import { appsForPrompt } from '@/features/ai/installedApps';
import {
  isViewSetting, presetsOf, presetsText, type ViewSettingKey, viewSettings, windowOf, windowText,
} from '@/features/ai/moreSettings';
import { readAiPrefs, setAiPrefs } from '@/features/ai/prefs';
import { nowContext, parseHHMM, parseIsoDate } from '@/features/ai/time';
import {
  allDayKinds,
  dayKindLabel,
  dayKindOn,
  type DayTypeState,
  habitDaysLabel,
  habitDaysList,
  isDayKind,
  normalizeHabitDays,
  normalizeWeekdays,
  weekdayKind,
} from '@/features/dayType/model';
import { dayTypes, setDayKind, setWeekdayKind } from '@/features/dayType/store';
import { appGuide, screenTitle } from '@/features/ai/appGuide';
import { assistantSource } from '@/features/ai/assistantSource';
import { type Workspace, workspacePrompt } from '@/features/ai/workspaceCommands';
import { applyReadingSelection } from '@/features/reading/assistantApply';
import { readingSaved } from '@/features/reading/copy';
import { saveNewTaskDate, useSession } from '@/data/session';
import { attachments, loadAttachment } from '@/features/ai/attachments';
import { createClaims, stillTaken } from '@/features/ai/preparing';
import { applyWorkoutEdit } from '@/features/ai/workoutWriting';
import { restoreRotationGroup, undoRotationChange } from '@/features/routineRun/rotationsModel';
import { createDirectoryReader } from '@/features/ai/workspaceCommands';
import { itemOrder } from '@/features/ai/itemCommands';
import { itemCopy } from '@/features/ai/itemCopy';
import { useChecklistTemplates } from '@/features/tasks/templates';
import { PLAIN_SETTINGS } from '../../../../../packages/shared/accountSettings';
import { dayKeys } from '../../../../../packages/shared/dayChanges';
import type { NewTaskDate } from '../../../../../packages/shared/types';
import { applyPlanningSetting, canFinishPlanning, describePlanning } from '@/features/planning/assistant';
import { planningEvidence } from '@/features/planning/coordination';
import * as planningCopy from '@/features/planning/copy';
import { buildDayUndo, buildPlanningAssist, useAssistantPlanning } from '@/features/planning/assistantApply';
import { isPlanningOperation } from '@/features/ai/planningCommands';
import { accessPlanning, accessWorkoutPair, accessWorkouts, accessSteps, programProtection, recoveryRow } from '@/features/sync/storage';
import { programAi } from '@/features/workout/program/copy';
import { saveDays, saveMemo } from '@/features/sync/assistantSave';
import { applyWorkspaceOperation } from '@/features/ai/workspaceRuntime';
import { focusRecords, sameFocus } from '@/features/ai/recordCommands';
import { isRecordKind, recordCopy } from '@/features/ai/recordCopy';
import { applyRecordEdits, isRecordEdit, restoreRoutines } from '@/features/ai/recordRuntime';
import { isWritingKind, isWritingOperation } from '@/features/ai/writingCommands';
import { undoFailed } from '@/features/ai/writingCopy';
import { AppliedRow } from '@/features/ai/AppliedRow';
import type { AppliedItem } from '@/features/ai/laterUndo';
import { takeBackIn, takeBackOrder, takeBackWeek } from '@/features/ai/takeBack';
import { useLaterUndo } from '@/features/ai/useLaterUndo';
import { applyWriting } from '@/features/ai/writingRuntime';
import { useTaskRun } from '@/features/taskRun/controller';
import { useFocusStatus } from '@/features/focus/runtime';
import { getSavedFilters } from '@/features/tasks/savedFilters';
import { getTabBarConfig } from '@/features/settings/tabBarStore';
import { diaryWritesFit } from '@/features/diary/model';
import { getDiaryMap, getMistakeStore, loadDiaryStores, weeklyMemos, writeDiary } from '@/features/diary/store';
import type { FocusMode } from '@/features/focus/model';
import { FOCUS_LIMITS, loadFocusPrefs, setFocusPrefs } from '@/features/focus/prefs';
import { canFollow, WAKE } from '@/features/habits/chain';
import { sharedNameIds, startDateLabel } from '@/features/habits/display';
import { changeHabitGoal, clampTargetForCadence } from '@/features/habits/habitGoalChange';
import {
  deleteHabitMeta,
  getHabitMetaMap,
  type HabitMeta,
  type HabitTimeOfDay,
  relinkUnarchivedHabit,
  setHabitMeta,
  useHabitMetaMap,
  useHabitMetaHydrated,
} from '@/features/habits/habitMeta';
import { habitOrder } from '@/features/habits/habitOrder';
import { habitPriority } from '@/features/habits/priority';
import { habitTimeGroup } from '@/features/habits/layout';
import { weekdayOrder, weekdayShortName, weekdaysLabel } from '@/features/habits/schedule';
import { activeResolution, assistantInsights } from '@/features/insights/model';
import { addNote } from '@/features/notes/useNotes';
import { Changed } from '@/features/growth/state';
import { insights, keepInsight, removeInsight, resolutionSelection } from '@/features/insights/store';
import { KEY_PRIORITY, matchesCombo, useKeyHandler, useScreenFocused } from '@/features/keyboard';
import { VoiceButton, VoiceStrip } from '@/features/voice/VoiceInput';
import { stillListening, useVoice, useVoiceBusy, voice } from '@/features/voice/useVoice';
import { hourLabel, leadLabel } from '@/features/reminders/lead';
import { requestReminderPermission } from '@/features/reminders/notify';
import { loadReminderOverrides, type ReminderOverrides, setTaskReminder } from '@/features/reminders/overrides';
import type { ReminderSettings } from '@/features/reminders/plan';
import { saveHabitReminder } from '@/features/reminders/ReminderChips';
import { loadReminderSettings, setReminderSettings } from '@/features/reminders/settings';
import { pomodoroLabel, type PomodoroStep, type PomodoroSubject } from '@/features/routineRun/durations';
import {
  addRotationGroup,
  pomodoroRotations,
  type PomodoroRotationGroup,
  removeRotationGroup,
  rotationSummaryLabel,
  updateRotationGroup,
} from '@/features/routineRun/rotations';
import { routineDurations } from '@/features/routineRun/store';
import { keepSubjectLinks, nextPomodoro, withAskedApp } from '@/features/routineRun/subjectApps';
import { getPreference, writePreference } from '@/features/settings/accountPreferences';
import {
  DAY_START_OPTIONS,
  DONE_WINDOW_LABELS,
  DENSITY_LABELS,
  FOCUS_QUIET_OPTIONS,
  FOCUS_SOUND_OPTIONS,
  labelOf,
  LIST_SORT_LABELS,
  START_OF_WEEK_LABELS,
  STARTUP_LABELS,
  SWIPE_BUTTON_1_OPTIONS,
  SWIPE_BUTTON_2_OPTIONS,
  SWIPE_RIGHT_OPTIONS,
  TIME_FORMAT_LABELS,
  TODAY_BADGE_OPTIONS,
  TODAY_GROUP_LABELS,
  TODAY_HABITS_OPTIONS,
  TODAY_SORT_LABELS,
  TODAY_VIEW_LABELS,
} from '@/features/settings/labels';
import { type AccentId, accentPalette, MODE_LABELS, type ThemeMode } from '@/features/settings/palettes';
import type {
  Density,
  FocusQuiet,
  FocusSound,
  PersonalPrefs,
  StartOfWeek,
  StartupTab,
  SwipeAction,
  SwipeRightSecondary,
  TimeFormat,
  TodayBadgeMode,
  TodayHabitsPosition,
} from '@/features/settings/prefs';
import { getPersonalPrefs, setPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { completionPlan } from '../../../../../packages/shared/completionPlan';
import { listColorEntry } from '@/features/tasks/listColors';
import { getDailyFocus, toggleEveningTask, toggleMitTask } from '@/features/tasks/mitStore';
import { deferDelete } from '@/features/tasks/pendingDeletes';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import { PriorityPicker } from '@/features/tasks/PriorityPicker';
import {
  deleteProjectMeta,
  listChecks,
  patchProjectMeta,
  PROJECT_COLORS,
  type ProjectMeta,
  setProjectMeta,
  getProjectMeta,
  undoProjectMeta,
  useProjectMetaMap,
} from '@/features/tasks/projectMeta';
import { scheduleEdit } from '@/features/tasks/scheduleUndo';
import { promotedSubtaskInput, rootSiblingsIn } from '@/features/tasks/subtaskPromotion';
import { canFollowTask, type TaskLink } from '@/features/tasks/taskChain';
import { setTaskLink, taskLinks } from '@/features/tasks/taskLinks';
import { parseTimeInput, timeInputText } from '@/features/tasks/timeInput';
import { habitKey, isHabitKey, syncHabitsInTodayOrder } from '@/features/tasks/todayOrder';
import { todayOrder } from '@/features/tasks/todayOrderStore';
import { duplicateTask, localTimeString, schedulePatch, useTaskFlow } from '@/features/tasks/useTaskFlow';
import { redrawWidgets } from '@/features/widget/render';
import { useLogicalTodayKey } from '@/lib/clock';
import {
  describeRecurrence,
  deviceTimeZone,
  dueBucket,
  dueDate,
  dueMinutes,
  formatDate,
  formatDurationMinutes,
  formatTime,
  instantFor,
  logicalDateForInstant,
  logicalToday,
  sameInstant,
  Temporal,
} from '@/lib/dates';
import { COMPLETION_LABELS } from '@/features/settings/prefs';
import { haptic, setHapticsEnabled } from '@/lib/haptics';
import { registerAccountStoreReset } from '@/lib/localStore';
import { say, sayDone } from '@/lib/say';
import {
  type FocusSession,
  type Habit,
  type HabitLog,
  type HabitLogStatus,
  nextOccurrence,
  occurrenceFloor,
  type Project,
  type Section,
  type SectionInput,
  type Tag,
  type Task,
  type TaskPatch,
  type TaskTag,
  type User,
} from '@/lib/shared';
import { saveFailed, showToast } from '@/lib/toast';
import { fontFamily, radius, space, type, useTheme } from '@/theme';

import guard from '../../../modules/focus-app-guard';
import widgetQuickAdd from '../../../modules/widget-quick-add';

const MAX_CONTEXT_TASKS = 80;
const MAX_CONTEXT_COMPLETED = 30;
const MAX_CONTEXT_APPS = 80;
const INSTALLED_APPS_TTL_MS = 10 * 60 * 1000;
const DIARY_KEPT = "원래 있던 글은 '이 날짜의 다른 기록'에 그대로 남겨 두었어요.";
const MIT_FULL = '오늘의 핵심은 최대 3개까지 지정할 수 있어요.';
const HAPTICS_PREF_KEY = 'dayframe-haptics-enabled';
const EMPTY_OVERRIDES: ReminderOverrides = { tasks: {}, habits: {} };

const consumedRouteSubmits = new Set<string>();
let installedAppsCache: { apps: CommandInstalledApp[]; fetchedAt: number } | null = null;

registerAccountStoreReset(() => {
  consumedRouteSubmits.clear();
  installedAppsCache = null;
});

function getCachedInstalledApps(): CommandInstalledApp[] {
  if (installedAppsCache && Date.now() - installedAppsCache.fetchedAt < INSTALLED_APPS_TTL_MS) {
    return installedAppsCache.apps;
  }
  try {
    const apps = (guard?.listApps?.() ?? []).map((app) => ({
      package: app.package,
      label: app.label,
    }));
    installedAppsCache = { apps, fetchedAt: Date.now() };
    return apps;
  } catch {
    return installedAppsCache?.apps ?? [];
  }
}

// Merge apps already linked on existing habits so AI can always copy them even if guard.listApps() wasn't queried or omits them.
function mergeAvailableApps(
  deviceApps: readonly CommandInstalledApp[],
  habitMetaMap: Record<string, HabitMeta>,
): CommandInstalledApp[] {
  const byPkg = new Map<string, CommandInstalledApp>();
  for (const app of deviceApps) {
    if (app.package) byPkg.set(app.package, app);
  }
  for (const meta of Object.values(habitMetaMap)) {
    if (meta?.app && !byPkg.has(meta.app)) {
      byPkg.set(meta.app, { package: meta.app, label: meta.appLabel?.trim() || meta.app });
    }
  }
  return [...byPkg.values()];
}

const EXAMPLES: readonly { label: string; prompt: string }[] = [
  { label: '이 화면 사용법', prompt: '방금 보던 화면의 주요 기능과 버튼 위치를 알려 줘' },
  { label: '집중 탭 앞으로', prompt: '할 일 바로 옆으로 집중 탭을 옮겨 줘' },
  { label: '25분 집중', prompt: '지금부터 25분 집중 타이머 시작해 줘' },
  { label: '오늘 루틴 최적화 + 집중 설정', prompt: '오늘 일정이랑 습관 보고 루틴 순서 최적화해주고 집중 잘 되게 설정도 맞춰줘' },
  { label: '번갈아 집중 만들기', prompt: '일본어 공부 25분, 독서 25분 번갈아 집중 만들어줘' },
  { label: '아침 뽀모도로 루틴 연결', prompt: '아침에 발성연습 뽀모도로 25/5 2세트 추가하고 다음 루틴으로 독서 20분 연결해줘' },
  { label: '내일 3시 치과 · 30분 전 알림', prompt: '내일 오후 3시에 치과 예약 추가하고 30분 전 알림 맞춰줘' },
];

const TIME_GROUP_LABEL: Record<HabitTimeOfDay, string> = {
  morning: '아침',
  afternoon: '오후',
  evening: '저녁',
  anytime: '언제든',
};

function formatHabitDaysLabel(days: CommandHabitDays, dt: DayTypeState = dayTypes.get()): string {
  if (days === 'all') return '모든 날';
  return habitDaysLabel(days, dt.custom, dt.hiddenBuiltins);
}

const HABIT_LOG_LABEL: Record<'completed' | 'skipped' | 'frozen' | 'clear', string> = {
  completed: '완료',
  skipped: '건너뜀',
  frozen: '쉬어감',
  clear: '기록 취소',
};

const MESSAGE_STATUS_LABEL: Record<ChatMessageStatus, string> = {
  applied: '적용됨',
  pending: '확인 대기',
  undone: '취소됨',
};

const SETTING_LABEL: Record<AiSettingKey, string> = {
  ...meditationLabels,
  planning_enabled: planningCopy.planningEnabled,
  planning_open_on_boot: planningCopy.planningBoot,
  planning_quiet_until_done: planningCopy.planningQuiet,
  planning_cutoff_minutes: planningCopy.planningCutoff,
  theme_mode: '화면 테마',
  accent: '강조색',
  density: '화면 간격',
  completion_effect: '완료 효과',
  day_start_hour: '하루 시작 시간',
  start_of_week: '주 시작 요일',
  time_format: '시간 표시',
  today_habits_position: '할 일 화면 습관 표시',
  today_badge_mode: '할 일 탭 알림 표시',
  startup_tab: '시작 화면',
  quick_add_keep_open: '할 일 연속 추가',
  quick_add_default_project: '빠른 추가 기본 목록',
  focus_minutes: '뽀모도로 집중 시간',
  short_break_minutes: '짧은 휴식',
  long_break_minutes: '긴 휴식',
  rounds_before_long_break: '긴 휴식 주기',
  timer_minutes: '타이머 기본 시간',
  auto_next_focus: '휴식 후 자동 집중',
  focus_daily_goal_minutes: '하루 집중 목표',
  focus_keep_awake: '집중 중 화면 켜짐 유지',
  focus_quiet: '집중 · 루틴 중 알림',
  focus_quiet_breaks: '휴식 · 일시정지 중 알림 숨기기',
  focus_quiet_until_routines_done: '오늘 루틴 완료까지 알림 숨기기 유지',
  focus_block_until_routines_done: '오늘 루틴 완료까지 앱 차단',
  focus_sound: '집중 끝날 때 소리',
  focus_overlay: '화면 위 타이머',
  reminders_enabled: '할 일 알림',
  reminders_lead_minutes: '기본 알림 시점',
  reminders_all_day_hour: '종일 할 일 알림 시간',
  reminders_briefing_hour: '오늘 요약 알림 시간',
  haptics_enabled: '터치 진동',
  swipe_left: '오른쪽으로 밀기',
  swipe_right_primary: '왼쪽으로 밀기 첫 번째 버튼',
  swipe_right_secondary: '왼쪽으로 밀기 두 번째 버튼',
  ai_auto_reset_days: 'AI 자동 새 대화 전환',
  today_view: '할 일 화면 보기 방식',
  today_sort: '할 일 화면 정렬',
  today_group: '오늘 화면 그룹 기준',
  today_done: '오늘 화면 완료한 일',
  list_sort: '목록 탭 정렬',
  list_done_window: '목록 탭 완료한 일 기간',
  upcoming_view: '예정 탭 보기',
  matrix_scope: '우선순위표 표시 범위',
  new_task_date: '새 할 일 기본 날짜',
  quick_add_presets: '빠른 추가 버튼',
  single_key_shortcuts: '한 글자 단축키',
  focus_mode: '집중 기본 모드',
  plan_day_window: 'AI 하루 계획 활동 시간',
};

const VIEW_VALUE_LABELS: Record<ViewSettingKey, Record<string, string>> = {
  today_view: TODAY_VIEW_LABELS,
  today_sort: TODAY_SORT_LABELS,
  today_group: TODAY_GROUP_LABELS,
  today_done: { open: '펼침', closed: '접힘' },
  list_sort: LIST_SORT_LABELS,
  list_done_window: DONE_WINDOW_LABELS,
  upcoming_view: { week: '주간', month: '월간', year: '연간' },
  matrix_scope: { near: '이번 주', all: '전체' },
};

function formatSettingValue(key: AiSettingKey, value: string, timeFormat: TimeFormat): string {
  if (isViewSetting(key)) return VIEW_VALUE_LABELS[key][value] ?? value;
  switch (key) {
    case 'new_task_date':
      return value === 'today' ? '오늘' : '없음';
    case 'quick_add_presets':
      return presetsOf(value).join(', ') || '없음';
    case 'focus_mode':
      return value === 'pomodoro' ? '뽀모도로' : value === 'timer' ? '타이머' : '스톱워치';
    case 'plan_day_window': {
      const window = windowOf(value);
      return window ? `${timeInputText(window.dayStart, timeFormat)} ~ ${window.dayEnd === 24 * 60 ? '자정' : timeInputText(window.dayEnd, timeFormat)}` : value;
    }
    case 'theme_mode':
      return MODE_LABELS[value as ThemeMode] ?? value;
    case 'accent':
      return accentPalette(value as AccentId).label;
    case 'completion_effect':
      return COMPLETION_LABELS[value as PersonalPrefs['completionEffect']] ?? value;
    case 'density':
      return DENSITY_LABELS[value as Density] ?? value;
    case 'day_start_hour':
      return labelOf(DAY_START_OPTIONS, Number(value)) || `${value}시`;
    case 'start_of_week':
      return START_OF_WEEK_LABELS[value as StartOfWeek] ?? value;
    case 'time_format':
      return TIME_FORMAT_LABELS[value as TimeFormat] ?? value;
    case 'today_habits_position':
      return labelOf(TODAY_HABITS_OPTIONS, value as TodayHabitsPosition) || value;
    case 'today_badge_mode':
      return labelOf(TODAY_BADGE_OPTIONS, value as TodayBadgeMode) || value;
    case 'startup_tab':
      return STARTUP_LABELS[value as StartupTab] ?? value;
    case 'planning_cutoff_minutes':
      return timeInputText(Number(value), timeFormat);
    case 'planning_open_on_boot':
    case 'planning_quiet_until_done':
    case 'planning_enabled':
    case 'quick_add_keep_open':
    case 'auto_next_focus':
    case 'focus_keep_awake':
    case 'focus_quiet_breaks':
    case 'focus_quiet_until_routines_done':
    case 'focus_block_until_routines_done':
    case 'focus_overlay':
    case 'reminders_enabled':
    case 'haptics_enabled':
    case 'single_key_shortcuts':
      return value === 'true' ? '켜짐' : '꺼짐';
    case 'quick_add_default_project':
      return value === 'clear' ? '미분류' : `#${value}`;
    case 'focus_minutes':
    case 'short_break_minutes':
    case 'long_break_minutes':
    case 'timer_minutes':
      return formatDurationMinutes(Number(value));
    case 'rounds_before_long_break':
      return `${value}세트`;
    case 'focus_daily_goal_minutes':
      return Number(value) === 0 ? '꺼짐' : formatDurationMinutes(Number(value));
    case 'focus_quiet':
      return labelOf(FOCUS_QUIET_OPTIONS, value as FocusQuiet) || value;
    case 'focus_sound':
      return labelOf(FOCUS_SOUND_OPTIONS, value as FocusSound) || value;
    case 'reminders_lead_minutes':
      return Number(value) === 0 ? '정시' : leadLabel(Number(value));
    case 'reminders_all_day_hour':
    case 'reminders_briefing_hour':
      return value === 'clear' ? '꺼짐' : hourLabel(Number(value), timeFormat);
    case 'swipe_left':
      return labelOf(SWIPE_RIGHT_OPTIONS, value as SwipeAction) || value;
    case 'swipe_right_primary':
      return labelOf(SWIPE_BUTTON_1_OPTIONS, value as SwipeAction) || value;
    case 'swipe_right_secondary':
      return labelOf(SWIPE_BUTTON_2_OPTIONS, value as SwipeRightSecondary) || value;
    case 'ai_auto_reset_days': {
      const days = Number(value);
      return AUTO_RESET_OPTIONS.find((opt) => opt.days === days)?.label ?? `${days}일`;
    }
    default:
      return value;
  }
}

interface ActionSummary {
  title: string;
  detail: string | null;
  priority: 1 | 2 | 3 | 4 | null;
  subtasks: string[];
  danger: boolean;
}

function normalizeNameKey(name: string): string {
  return name.replace(/\s+/g, ' ').trim().toLowerCase();
}

function formatClock(hhmm: string, timeFormat: TimeFormat): string {
  const minutes = parseHHMM(hhmm);
  return minutes !== null ? formatTime(minutes, timeFormat) : hhmm;
}

function formatPomodoroCompact(pomodoro: PomodoroStep): string {
  const base = pomodoro.rounds ? `${pomodoro.focus}/${pomodoro.rest}/${pomodoro.rounds}` : `${pomodoro.focus}/${pomodoro.rest}`;
  if (pomodoro.subjects && pomodoro.subjects.length >= 2) {
    const subs = pomodoro.subjects
      .map((sub) => (typeof sub.minutes === 'number' ? `${sub.name}|${sub.minutes}` : sub.name))
      .join(', ');
    return `${base} [${subs}]`;
  }
  return base;
}

function formatPomodoroDisplay(pomodoro: PomodoroStep): string {
  if (pomodoro.subjects && pomodoro.subjects.length >= 2) return pomodoroLabel(pomodoro);
  return pomodoro.rounds ? `뽀모도로 ${pomodoro.focus}/${pomodoro.rest} ${pomodoro.rounds}회` : pomodoroLabel(pomodoro);
}

function enrichPomodoroSubjects(
  subjects: readonly PomodoroSubject[],
  habits: Iterable<Habit>,
  habitMetaMap: Record<string, HabitMeta>,
  previous?: readonly PomodoroSubject[],
): PomodoroSubject[] {
  const activeByName = new Map<string, Habit>();
  const active = new Set<string>();
  for (const habit of habits) {
    if (habit.archived_at) continue;
    active.add(habit.id);
    const key = normalizeNameKey(habit.name);
    if (!activeByName.has(key)) activeByName.set(key, habit);
  }
  return keepSubjectLinks(subjects.map((subject) => {
    const matched = activeByName.get(normalizeNameKey(subject.name));
    if (!matched) return { ...subject };
    const meta = habitMetaMap[matched.id];
    return {
      ...subject,
      habitId: matched.id,
      ...(meta?.app ? { app: meta.app } : {}),
      ...(meta?.appLabel ? { appLabel: meta.appLabel } : {}),
    };
  }), previous, (id) => active.has(id)).map((subject, index) => withAskedApp(subject, subjects[index]));
}

function formatOrderedPreview(names: readonly string[]): string {
  if (names.length <= 4) return names.join(' → ');
  return `${names.slice(0, 4).join(' → ')} 외 ${names.length - 4}개`;
}

function formatHabitWeekdaysForPrompt(weekdays: readonly number[] | undefined, startOfWeek: StartOfWeek): string | null {
  const normalized = normalizeWeekdays(weekdays);
  if (!normalized) return null;
  const short = weekdaysLabel(normalized, startOfWeek);
  if (normalized.length <= 3 || short === '평일' || short === '주말') return short;
  return weekdayOrder(startOfWeek).filter((day) => normalized.includes(day)).map(weekdayShortName).join('·');
}

function formatWeekdayNames(weekdays: readonly number[], startOfWeek: StartOfWeek): string {
  const sorted = [...new Set(weekdays)].sort((a, b) => a - b);
  if (sorted.length === 7) return '매일';
  if (sorted.join(',') === '1,2,3,4,5') return '평일';
  if (sorted.join(',') === '6,7') return '주말';
  if (sorted.length === 1) return `${weekdayShortName(sorted[0])}요일`;
  return weekdayOrder(startOfWeek).filter((day) => sorted.includes(day)).map(weekdayShortName).join('·');
}

function formatDateTime(dateIso: string | null, minutes: number | null, now: Temporal.PlainDate, timeFormat: TimeFormat): string | null {
  const date = parseIsoDate(dateIso);
  if (!date) return minutes !== null ? formatTime(minutes, timeFormat) : null;
  return formatDate(date, now) + (minutes !== null ? ' ' + formatTime(minutes, timeFormat) : '');
}

function describeScheduleDiff(
  action: CommandAction,
  existing: Task | undefined,
  now: Temporal.PlainDate,
  timeFormat: TimeFormat,
): string | null {
  if (action.date === 'clear') return '일정 지우기';
  if (action.date === null && action.minutes === null) return null;

  const oldDate = existing ? dueDate(existing) : null;
  const oldMinutes = existing ? dueMinutes(existing) : null;
  const nextDate = action.date ? parseIsoDate(action.date) : (oldDate ?? now);
  const nextMinutes = action.minutes === 'clear' ? null : action.minutes !== null ? action.minutes : oldMinutes;

  if (action.minutes === 'clear' && (!action.date || (oldDate && nextDate && oldDate.equals(nextDate)))) {
    return '시간 지우기 (종일)';
  }

  const sameDay = !!(oldDate && nextDate && oldDate.equals(nextDate));
  if (sameDay && oldMinutes !== null && nextMinutes !== null && oldMinutes !== nextMinutes) {
    return `${formatTime(oldMinutes, timeFormat)} → ${formatTime(nextMinutes, timeFormat)}`;
  }

  const nextLabel = nextDate
    ? formatDate(nextDate, now) + (nextMinutes !== null ? ' ' + formatTime(nextMinutes, timeFormat) : '')
    : null;
  if (!nextLabel) return null;

  const oldLabel = oldDate
    ? formatDate(oldDate, now) + (oldMinutes !== null ? ' ' + formatTime(oldMinutes, timeFormat) : '')
    : null;
  return oldLabel && oldLabel !== nextLabel ? `${oldLabel} → ${nextLabel}` : nextLabel;
}

interface DescribeContext {
  taskById: Map<string, Task>;
  completedTaskById: Map<string, Task>;
  allTasks: readonly Task[];
  projectById: Map<string, string>;
  sectionById: Map<string, Section>;
  tagById: Map<string, Tag>;
  habitById: Map<string, Habit>;
  habitMeta: Record<string, HabitMeta>;
  rotationById: Map<string, PomodoroRotationGroup>;
  duplicateHabitIds: ReadonlySet<string>;
  overrides: ReminderOverrides;
  dayTypeState: DayTypeState;
  overdueCount: number;
  now: Temporal.PlainDate;
  timeFormat: TimeFormat;
  startOfWeek: StartOfWeek;
}

function describeHabitAfter(after: string | 'none' | null, habitById: Map<string, Habit>): string | null {
  if (!after || after === 'none') return null;
  if (after === WAKE) return '↳ 기상 후';
  if (after.startsWith('new:')) return `↳ ${after.slice(4)} 완료 후`;
  return `↳ ${habitById.get(after)?.name ?? '다른 습관'} 완료 후`;
}

function describeTaskAfter(
  after: CommandAction['taskAfter'],
  taskById: Map<string, Task>,
  habitById: Map<string, Habit>,
): string | null {
  if (!after) return null;
  if (after === 'none') return '먼저 끝낼 일 해제';
  const target = after.kind === 'task'
    ? taskById.get(after.id)?.title ?? '다른 할 일'
    : habitById.get(after.id)?.name ?? '습관';
  return `↳ ${target} 완료 후`;
}

function actionHistory(action: CommandAction, summary: ActionSummary): string {
  // Local previews can show record text. Never copy those excerpts to a future request.
  if (action.kind === 'set_schedule_feedback') return COMMAND_KIND_LABEL[action.kind] + ' · ' + summary.title;
  if (action.kind === 'add_free_note') return COMMAND_KIND_LABEL[action.kind];
  if (action.kind === 'set_weekly_memo' || action.kind === 'set_workout_memo' || action.kind === 'set_workout_tip') return summary.title;
  if (isRecordKind(action.kind)) return COMMAND_KIND_LABEL[action.kind];
  if (isWritingKind(action.kind)) return COMMAND_KIND_LABEL[action.kind];
  if (action.kind.includes('mistake') || action.kind.includes('diary') || action.kind.includes('insight')) {
    return [COMMAND_KIND_LABEL[action.kind], action.diaryDate].filter(Boolean).join(' · ');
  }
  return [COMMAND_KIND_LABEL[action.kind], summary.title, summary.detail].filter(Boolean).join(' · ');
}

/** `proposal`: every change offered with it, also those not selected, so the card and the history say the same. */
function describeAction(action: CommandAction, context: DescribeContext, proposal: readonly CommandAction[]): ActionSummary {
  if (action.stepProposal) {
    const { title, detail } = action.stepProposal;
    return { title, detail, priority: null, subtasks: [], danger: isDeleteAction(action) };
  }
  if (action.operation) {
    return { title: action.operation.title, detail: action.operation.detail, priority: null, subtasks: [], danger: isDeleteAction(action) };
  }
  const {
    taskById,
    completedTaskById,
    allTasks,
    projectById,
    sectionById,
    tagById,
    habitById,
    habitMeta,
    rotationById,
    duplicateHabitIds,
    overrides,
    dayTypeState,
    overdueCount,
    now,
    timeFormat,
    startOfWeek,
  } = context;

  if (action.kind === 'add_task') {
    const listId = action.projectId ?? (action.sectionId && action.sectionId !== 'clear'
      ? sectionById.get(action.sectionId)?.project_id
      : [...projectById].find(([, name]) => name.toLowerCase() === action.list?.toLowerCase())?.[0]);
    const kind = inferTaskKind({
      override: action.taskKind, timed: typeof action.minutes === 'number',
      durationMinutes: typeof action.durationMinutes === 'number' ? action.durationMinutes : null,
      listDefault: !action.parentTaskId && listChecks(listId),
    });
    const parentTitle = action.parentTaskId ? taskById.get(action.parentTaskId)?.title : null;
    const listLabel = action.list && action.list !== 'inbox'
      ? `#${action.list}`
      : action.projectId && projectById.has(action.projectId)
        ? `#${projectById.get(action.projectId)}`
        : null;
    const sectionLabel = action.sectionId && action.sectionId !== 'clear'
      ? sectionById.get(action.sectionId)?.name ?? null
      : null;
    const repeatLabel = action.recurrenceRule && action.recurrenceRule !== 'clear'
      ? describeRecurrence(action.recurrenceRule, action.recurrenceMode ?? 'schedule')
      : null;
    const parts = [
      parentTitle ? `↳ ${parentTitle}의 하위 작업` : null,
      formatDateTime(action.date !== 'clear' ? action.date : null, typeof action.minutes === 'number' ? action.minutes : null, now, timeFormat),
      repeatLabel,
      askedReminder(action, proposal),
      typeof action.durationMinutes === 'number' ? formatDurationMinutes(action.durationMinutes) : null,
      listLabel,
      sectionLabel ? `섹션 ${sectionLabel}` : null,
      kindCopy[kind],
      ...describeApp(action.taskApp),
      action.addTags.length ? action.addTags.map((t) => `@${t}`).join(' ') : null,
      action.isMit ? '오늘의 핵심' : null,
      action.isEvening ? '오늘 저녁' : null,
      describeTaskAfter(action.taskAfter, taskById, habitById),
    ].filter(Boolean);
    return {
      title: action.title ?? '새 할 일',
      detail: parts.length ? parts.join(' · ') : null,
      priority: action.priority && action.priority < 4 ? action.priority : null,
      subtasks: action.subtasks,
      danger: false,
    };
  }

  if (action.kind === 'update_task') {
    const existing = action.taskId ? taskById.get(action.taskId) : undefined;
    const parts: string[] = [];
    if (action.title && existing && action.title !== existing.title) parts.push(`제목 → ${action.title}`);
    const schedule = describeScheduleDiff(action, existing, now, timeFormat);
    if (schedule) parts.push(schedule);
    if (action.recurrenceRule === 'clear') parts.push('반복 해제');
    else if (action.recurrenceRule) parts.push(describeRecurrence(action.recurrenceRule, action.recurrenceMode ?? existing?.recurrence_mode ?? 'schedule') ?? '반복 설정');
    else if (action.recurrenceMode) parts.push(action.recurrenceMode === 'completion' ? '완료 기준 반복' : '일정 기준 반복');
    const reminder = askedReminder(action, proposal, existing && { due_at: existing.due_at, minutes: dueMinutes(existing) });
    if (reminder) parts.push(reminder);
    if (action.durationMinutes === 'clear') parts.push('소요 시간 지우기');
    else if (typeof action.durationMinutes === 'number') parts.push(`소요 ${formatDurationMinutes(action.durationMinutes)}`);
    if (action.priority !== null) parts.push(PRIORITY_LABEL[action.priority]);
    if (action.list === 'inbox') parts.push('미분류');
    else if (action.list) parts.push(`#${action.list}`);
    else if (action.projectId && projectById.has(action.projectId)) parts.push(`#${projectById.get(action.projectId)}`);
    if (action.sectionId === 'clear') parts.push('섹션 해제');
    else if (action.sectionId && sectionById.has(action.sectionId)) parts.push(`섹션 ${sectionById.get(action.sectionId)!.name}`);
    if (action.taskKind) parts.push(kindCopy[action.taskKind]);
    parts.push(...describeApp(action.taskApp));
    if (action.addTags.length) parts.push(action.addTags.map((t) => `+@${t}`).join(' '));
    if (action.removeTags.length) parts.push(action.removeTags.map((t) => `-@${t}`).join(' '));
    if (action.isMit === true) parts.push('오늘의 핵심 지정');
    else if (action.isMit === false) parts.push('오늘의 핵심 해제');
    if (action.isEvening === true) parts.push('오늘 저녁 지정');
    else if (action.isEvening === false) parts.push('오늘 저녁 해제');
    const afterLabel = describeTaskAfter(action.taskAfter, taskById, habitById);
    if (afterLabel) parts.push(afterLabel);
    if (action.notes === 'clear') parts.push('메모 지우기');
    else if (action.notes !== null) parts.push('메모 수정');
    if (action.subtasks.length > 0) parts.push(`하위 작업 ${action.subtasks.length}개 추가`);
    return {
      title: existing?.title ?? action.title ?? '할 일',
      detail: parts.length ? parts.join(' · ') : null,
      priority: null,
      subtasks: action.subtasks,
      danger: false,
    };
  }

  if (action.kind === 'complete_task') {
    const existing = action.taskId ? taskById.get(action.taskId) : undefined;
    return { title: existing?.title ?? '할 일', detail: null, priority: null, subtasks: [], danger: false };
  }

  if (action.kind === 'reopen_task') {
    const existing = action.taskId ? completedTaskById.get(action.taskId) : undefined;
    return { title: existing?.title ?? '완료한 할 일', detail: null, priority: null, subtasks: [], danger: false };
  }

  if (action.kind === 'skip_task_occurrence') {
    const existing = action.taskId ? taskById.get(action.taskId) : undefined;
    return { title: existing?.title ?? '반복 할 일', detail: '이번 반복만 건너뛰고 다음 일정으로 이동', priority: null, subtasks: [], danger: false };
  }

  if (action.kind === 'promote_subtask') {
    const existing = action.taskId ? taskById.get(action.taskId) : undefined;
    return { title: existing?.title ?? '하위 작업', detail: null, priority: null, subtasks: [], danger: false };
  }

  if (action.kind === 'reschedule_overdue') {
    return {
      title: '지난 할 일 오늘로 옮기기',
      detail: overdueCount > 0 ? `지난 할 일 ${overdueCount}개를 오늘로 옮겨요.` : '지난 할 일이 없어요.',
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'delete_task') {
    const existing = action.taskId ? (taskById.get(action.taskId) ?? completedTaskById.get(action.taskId)) : undefined;
    const subCount = existing ? Math.max(0, withDescendants([...allTasks], existing.id).size - 1) : 0;
    const detail = [
      subCount > 0 ? `하위 작업 ${subCount}개 함께 삭제` : null,
      existing?.completed_at ? '완료 기록 삭제 · 되돌릴 수 없음' : '목록에서 삭제',
    ].filter(Boolean).join(' · ');
    return { title: existing?.title ?? '할 일', detail, priority: null, subtasks: [], danger: true };
  }

  if (action.kind === 'add_list') {
    const colorEntry = action.listColor ? listColorEntry(action.listColor) : null;
    const parts = [
      colorEntry ? `색상 ${colorEntry.label}` : null,
      action.listIcon ? `아이콘 ${action.listIcon}` : null,
      action.listCheckOnlyDefault ? kindCopy.listDefault : null,
      action.listChecklistMode ? '체크리스트 모드' : null,
      action.listPinned ? '맨 위에 고정' : null,
      action.listShowProgress ? '진행률 표시' : null,
    ].filter(Boolean);
    return {
      title: `#${action.title ?? '새 목록'}`,
      detail: parts.length ? parts.join(' · ') : '새 목록 만들기',
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'update_list') {
    const currentName = action.projectId ? projectById.get(action.projectId) : undefined;
    const colorEntry = action.listColor ? listColorEntry(action.listColor) : null;
    const parts = [
      action.title && action.title !== currentName ? `이름 → #${action.title}` : null,
      colorEntry ? `색상 ${colorEntry.label}` : null,
      action.listIcon ? `아이콘 ${action.listIcon}` : null,
      action.listCheckOnlyDefault === undefined ? null : action.listCheckOnlyDefault ? kindCopy.listDefault : kindCopy.clearDefault,
      action.listChecklistMode !== null ? (action.listChecklistMode ? '체크리스트 켜기' : '체크리스트 끄기') : null,
      action.listPinned !== null ? (action.listPinned ? '맨 위에 고정' : '고정 해제') : null,
      action.listShowProgress !== null ? (action.listShowProgress ? '진행률 표시' : '진행률 숨김') : null,
    ].filter(Boolean);
    return {
      title: `#${currentName ?? action.title ?? '목록'}`,
      detail: parts.length ? parts.join(' · ') : null,
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'delete_list') {
    const name = action.projectId ? projectById.get(action.projectId) : undefined;
    const taskCount = action.projectId ? allTasks.filter((t) => !t.completed_at && t.project_id === action.projectId).length : 0;
    const sectionCount = action.projectId ? [...sectionById.values()].filter((s) => s.project_id === action.projectId).length : 0;
    const impact = [
      taskCount > 0 ? `할 일 ${taskCount}개 함께 삭제` : null,
      sectionCount > 0 ? `섹션 ${sectionCount}개 함께 삭제` : null,
      '되돌릴 수 없음',
    ].filter(Boolean).join(' · ');
    return { title: `#${name ?? '목록'}`, detail: impact, priority: null, subtasks: [], danger: true };
  }

  if (action.kind === 'add_section') {
    const listName = action.list && action.list !== 'inbox'
      ? action.list
      : action.projectId ? projectById.get(action.projectId) : null;
    return {
      title: action.title ?? '새 섹션',
      detail: listName ? `#${listName} 목록에 추가` : '새 섹션 추가',
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'update_section') {
    const existing = action.sectionId && action.sectionId !== 'clear' ? sectionById.get(action.sectionId) : undefined;
    return {
      title: existing?.name ?? '섹션',
      detail: action.title ? `이름 → ${action.title}` : null,
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'delete_section') {
    const existing = action.sectionId && action.sectionId !== 'clear' ? sectionById.get(action.sectionId) : undefined;
    return {
      title: existing?.name ?? '섹션',
      detail: '할 일은 목록에 남음 · 되돌릴 수 없음',
      priority: null,
      subtasks: [],
      danger: true,
    };
  }

  if (action.kind === 'add_tag') {
    return { title: `@${action.title ?? '새 태그'}`, detail: '새 태그 만들기', priority: null, subtasks: [], danger: false };
  }

  if (action.kind === 'update_tag') {
    const existing = action.tagId ? tagById.get(action.tagId) : undefined;
    return {
      title: `@${existing?.name ?? '태그'}`,
      detail: action.title ? `이름 → @${action.title}` : null,
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'delete_tag') {
    const existing = action.tagId ? tagById.get(action.tagId) : undefined;
    return {
      title: `@${existing?.name ?? '태그'}`,
      detail: '모든 할 일에서 제거 · 되돌릴 수 없음',
      priority: null,
      subtasks: [],
      danger: true,
    };
  }

  if (action.kind === 'add_habit') {
    const cadence = action.habitCadence === 'weekly' ? `주 ${action.habitTarget ?? 1}회` : `매일 ${action.habitTarget ?? 1}회`;
    const afterLabel = describeHabitAfter(action.habitAfter, habitById);
    const timeLabel = !afterLabel && action.habitTimeOfDay ? TIME_GROUP_LABEL[action.habitTimeOfDay] : null;
    const daysLabel = action.habitDays && action.habitDays !== 'all' ? formatHabitDaysLabel(action.habitDays, dayTypeState) : null;
    const weekdaysText = Array.isArray(action.habitWeekdays) ? weekdaysLabel(action.habitWeekdays, startOfWeek) || null : null;
    const pomodoroText = action.habitPomodoro && action.habitPomodoro !== 'clear'
      ? formatPomodoroDisplay(action.habitPomodoro)
      : null;
    const minutesText = !pomodoroText && typeof action.habitMinutes === 'number'
      ? formatDurationMinutes(action.habitMinutes)
      : null;
    const appText = action.habitApp && action.habitApp !== 'clear' ? describeApp(action.habitApp)[0] : null;
    const quoteText = action.habitQuote && action.habitQuote !== 'clear' ? `“${action.habitQuote}”` : null;
    const reminder = action.habitReminderTime && action.habitReminderTime !== 'off'
      ? `${formatClock(action.habitReminderTime, timeFormat)} 알림`
      : null;
    const titleKey = action.title ? normalizeNameKey(action.title) : '';
    const taken = !!titleKey && [...habitById.values()].some((habit) => !habit.archived_at && normalizeNameKey(habit.name) === titleKey);
    const emoji = action.habitEmoji && action.habitEmoji !== 'clear' ? action.habitEmoji : null;
    const displayTitle = emoji ? `${emoji} ${action.title ?? '새 습관'}` : (action.title ?? '새 습관');
    return {
      title: displayTitle,
      detail: [
        cadence, afterLabel, timeLabel, daysLabel, weekdaysText, pomodoroText,
        ...describeSubjectApps(action.habitPomodoroSubjects === 'clear' ? null : action.habitPomodoroSubjects), minutesText, appText, quoteText, reminder,
        taken ? '같은 이름의 습관 있음' : null,
      ].filter(Boolean).join(' · '),
      priority: action.priority,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'update_habit') {
    const existing = action.habitId ? habitById.get(action.habitId) : undefined;
    const parts: string[] = [];
    if (existing && duplicateHabitIds.has(existing.id)) parts.push(startDateLabel(existing.start_date, now.year));
    if (action.title && (!existing || action.title !== existing.name)) parts.push(`이름 → ${action.title}`);
    if (action.habitCadence !== null || action.habitTarget !== null) {
      const nextCadence = action.habitCadence ?? existing?.cadence ?? 'daily';
      const nextTarget = clampTargetForCadence(nextCadence, action.habitTarget ?? existing?.target_count ?? 1);
      parts.push(`목표 → ${nextCadence === 'weekly' ? `주 ${nextTarget}회` : `매일 ${nextTarget}회`}`);
    }
    if (action.habitAfter === 'none') {
      parts.push('시작 조건 해제');
    } else if (action.habitAfter) {
      const label = describeHabitAfter(action.habitAfter, habitById);
      if (label) parts.push(label);
    }
    if (action.habitTimeOfDay && (!action.habitAfter || action.habitAfter === 'none')) {
      parts.push(TIME_GROUP_LABEL[action.habitTimeOfDay]);
    }
    if (action.habitDays) parts.push(formatHabitDaysLabel(action.habitDays, dayTypeState));
    if (action.habitWeekdays === 'clear') {
      parts.push('모든 요일');
    } else if (Array.isArray(action.habitWeekdays)) {
      const label = weekdaysLabel(action.habitWeekdays, startOfWeek);
      if (label) parts.push(label);
    }
    if (action.habitPomodoro === 'clear') parts.push('뽀모도로 해제');
    else {
      const stored = existing ? habitMeta[existing.id]?.pomodoro : undefined;
      if (action.habitPomodoro || Array.isArray(action.habitPomodoroSubjects)) {
        parts.push(formatPomodoroDisplay(nextPomodoro(stored, action.habitPomodoro, action.habitPomodoroSubjects)));
      }
      if (action.habitPomodoroSubjects === 'clear') parts.push('번갈아 집중 해제');
    }
    if (action.habitMinutes === 'clear') parts.push('소요 시간 지우기');
    else if (typeof action.habitMinutes === 'number') parts.push(formatDurationMinutes(action.habitMinutes));
    if (action.habitPomodoroSubjects !== 'clear') parts.push(...describeSubjectApps(action.habitPomodoroSubjects));
    parts.push(...describeApp(action.habitApp ?? undefined));
    if (action.habitEmoji === 'clear') parts.push('아이콘 지우기');
    else if (action.habitEmoji) parts.push(`아이콘 ${action.habitEmoji}`);
    if (action.habitQuote === 'clear') parts.push('응원 문구 지우기');
    else if (action.habitQuote) parts.push(`“${action.habitQuote}”`);
    if (action.habitReminderTime === 'off') parts.push('알림 꺼짐');
    else if (action.habitReminderTime) parts.push(`${formatClock(action.habitReminderTime, timeFormat)} 알림`);
    return {
      title: existing?.name ?? action.title ?? '습관',
      detail: parts.length ? parts.join(' · ') : null,
      priority: action.priority,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'log_habit') {
    const existing = action.habitId ? habitById.get(action.habitId) : undefined;
    const dateObj = action.date && action.date !== 'clear' ? parseIsoDate(action.date) : null;
    const dateLabel = dateObj ? formatDate(dateObj, now) : '오늘';
    const statusText = action.habitLogStatus ? HABIT_LOG_LABEL[action.habitLogStatus] : '기록';
    const countText = action.habitLogStatus === 'completed' && action.habitLogCount && action.habitLogCount > 1
      ? ` (${action.habitLogCount}회)`
      : '';
    return {
      title: existing?.name ?? '습관',
      detail: `${dateLabel} · ${statusText}${countText}`,
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'archive_habit') {
    const existing = action.habitId ? habitById.get(action.habitId) : undefined;
    const started = existing && duplicateHabitIds.has(existing.id) ? startDateLabel(existing.start_date, now.year) : null;
    return {
      title: existing?.name ?? '습관',
      detail: [started, '보관함으로 옮기기 · 기록 유지'].filter(Boolean).join(' · '),
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'unarchive_habit') {
    const existing = action.habitId ? habitById.get(action.habitId) : undefined;
    const started = existing && duplicateHabitIds.has(existing.id) ? startDateLabel(existing.start_date, now.year) : null;
    return {
      title: existing?.name ?? '습관',
      detail: [started, '보관 해제 · 다시 켜기'].filter(Boolean).join(' · '),
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'delete_habit') {
    const existing = action.habitId ? habitById.get(action.habitId) : undefined;
    const cadence = existing
      ? (existing.cadence === 'weekly' ? `주 ${existing.target_count}회` : `매일 ${existing.target_count}회`)
      : null;
    const started = existing && duplicateHabitIds.has(existing.id) ? startDateLabel(existing.start_date, now.year) : null;
    const followerCount = existing
      ? [...habitById.keys()].filter((id) => id !== existing.id && habitMeta[id]?.after === existing.id).length
      : 0;
    const followers = followerCount > 0 ? `연결된 습관 ${followerCount}개는 앞 순서로 이어짐` : null;
    return {
      title: existing?.name ?? '습관',
      detail: [existing && (existing.archived_at ? habitState.archived : habitState.active), cadence, started, followers, '기록 모두 삭제 · 되돌릴 수 없음'].filter(Boolean).join(' · '),
      priority: null,
      subtasks: [],
      danger: true,
    };
  }

  if (action.kind === 'set_day_kind') {
    const dateObj = action.date && action.date !== 'clear' ? parseIsoDate(action.date) : null;
    const dateLabel = dateObj ? formatDate(dateObj, now) : '오늘';
    const kindText = action.dayKind && action.dayKind !== 'default'
      ? dayKindLabel(action.dayKind, dayTypeState.custom, dayTypeState.hiddenBuiltins)
      : '요일별 하루 유형으로 복원';
    return {
      title: `${dateLabel} 하루 유형`,
      detail: kindText,
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'set_weekday_kind') {
    const daysLabel = action.dayWeekdays?.length ? formatWeekdayNames(action.dayWeekdays, startOfWeek) : '요일별';
    const kindText = action.dayKind && action.dayKind !== 'default'
      ? dayKindLabel(action.dayKind, dayTypeState.custom, dayTypeState.hiddenBuiltins)
      : '';
    return {
      title: `${daysLabel} 하루 유형`,
      detail: kindText || null,
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'update_setting') {
    const label = action.settingKey ? SETTING_LABEL[action.settingKey] : '설정';
    const val = action.settingKey && action.settingValue !== null
      ? formatSettingValue(action.settingKey, action.settingValue, timeFormat)
      : null;
    const deviceHint = action.settingValue === 'true' &&
      (action.settingKey === 'planning_open_on_boot' || action.settingKey === 'planning_quiet_until_done');
    return {
      title: label,
      detail: val ? `→ ${val}` + (deviceHint ? ' · ' + planningCopy.planningAiDevice : '') : null,
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'add_rotation') {
    const summary = action.rotationSubjects && action.rotationSubjects.length >= 2
      ? rotationSummaryLabel({
        id: 'preview',
        name: action.rotationName ?? '번갈아 집중',
        items: action.rotationSubjects,
        focus: action.rotationFocus ?? 25,
        rest: action.rotationRest ?? 5,
        repeatMode: action.rotationRepeatMode ?? 'loop',
        cycles: action.rotationCycles ?? undefined,
      })
      : null;
    return {
      title: action.rotationName ?? '새 번갈아 집중',
      detail: [summary, ...describeSubjectApps(action.rotationSubjects)].filter(Boolean).join(' · '),
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'update_rotation') {
    const existing = action.rotationId ? rotationById.get(action.rotationId) : undefined;
    const parts: string[] = [];
    if (action.rotationName && (!existing || action.rotationName !== existing.name)) {
      parts.push(`이름 → ${action.rotationName}`);
    }
    if (action.rotationSubjects?.length) {
      parts.push(keepSubjectLinks(action.rotationSubjects, existing?.items).map((sub) => (sub.minutes ? `${sub.name}(${sub.minutes}분)` : sub.name)).join(' ↔ '), ...describeSubjectApps(action.rotationSubjects));
    }
    if (action.rotationFocus !== null) parts.push(`집중 ${formatDurationMinutes(action.rotationFocus)}`);
    if (action.rotationRest !== null) parts.push(`휴식 ${formatDurationMinutes(action.rotationRest)}`);
    if (action.rotationRepeatMode === 'loop') parts.push('계속 반복');
    else if (action.rotationRepeatMode === 'cycles' || action.rotationCycles !== null) {
      parts.push(`${action.rotationCycles ?? existing?.cycles ?? 1}바퀴`);
    }
    return {
      title: existing?.name ?? action.rotationName ?? '번갈아 집중',
      detail: parts.length ? parts.join(' · ') : null,
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'delete_rotation') {
    const existing = action.rotationId ? rotationById.get(action.rotationId) : undefined;
    return {
      title: existing?.name ?? '번갈아 집중',
      detail: '번갈아 집중 삭제 · 직후 실행 취소 가능',
      priority: null,
      subtasks: [],
      danger: true,
    };
  }

  if (action.kind === 'reorder_habits') {
    const names = action.orderedIds.map((id) => habitById.get(id)?.name ?? '습관');
    return {
      title: '습관 순서 바꾸기',
      detail: names.length ? formatOrderedPreview(names) : null,
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'reorder_today') {
    const names = action.orderedIds.map((key) => (
      isHabitKey(key)
        ? (habitById.get(key.slice(6))?.name ?? '습관')
        : (taskById.get(key)?.title ?? '할 일')
    ));
    return {
      title: '오늘 목록 순서 바꾸기',
      detail: names.length ? formatOrderedPreview(names) : null,
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'add_diary') {
    const dateObj = action.diaryDate ? parseIsoDate(action.diaryDate) : null;
    const dateLabel = dateObj ? formatDate(dateObj, now) : '오늘';
    const modeLabel = action.diaryMode === 'replace' ? '덮어쓰기' : '이어 쓰기';
    return {
      title: `${dateLabel} 관찰일기`,
      detail: [modeLabel, action.diaryContent].filter(Boolean).join(' · '),
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'add_insight') {
    const label = action.insightKind === 'commitment' ? '다짐 기록' : '깨달음 기록';
    return {
      title: label,
      detail: action.insightText,
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  if (action.kind === 'add_free_note') {
    return {
      title: action.noteTitle ?? COMMAND_KIND_LABEL.add_free_note,
      detail: action.noteText,
      priority: null,
      subtasks: [],
      danger: false,
    };
  }

  // set_habit_reminder
  const existing = action.habitId ? habitById.get(action.habitId) : undefined;
  const previous = existing ? overrides.habits[existing.id] : undefined;
  const started = existing && duplicateHabitIds.has(existing.id) ? startDateLabel(existing.start_date, now.year) : null;
  let reminderDetail: string | null = null;
  if (action.habitReminderTime === 'off') {
    reminderDetail = '알림 꺼짐';
  } else if (action.habitReminderTime) {
    const nextLabel = formatClock(action.habitReminderTime, timeFormat);
    reminderDetail = previous && previous !== action.habitReminderTime
      ? `${formatClock(previous, timeFormat)} → ${nextLabel}`
      : `${nextLabel} 알림`;
  }
  const detail = [started, reminderDetail].filter(Boolean).join(' · ') || null;
  return { title: existing?.name ?? '습관', detail, priority: null, subtasks: [], danger: false };
}

const MESSAGE_TIME_CACHE_LIMIT = 400;
const messageTimeCache = new Map<string, string>();

function formatMessageTime(
  at: number,
  zone: string,
  now: Temporal.PlainDate,
  todayIso: string,
  timeFormat: TimeFormat,
  dayStartHour: number,
): string {
  if (!Number.isFinite(at) || at <= 0) return '';
  const minuteBucket = Math.floor(at / 60_000);
  const cacheKey = `${minuteBucket}\x1f${todayIso}\x1f${timeFormat}\x1f${dayStartHour}\x1f${zone}`;
  const cached = messageTimeCache.get(cacheKey);
  if (cached !== undefined) return cached;
  try {
    const instant = Temporal.Instant.fromEpochMilliseconds(Math.round(at));
    const zoned = instant.toZonedDateTimeISO(zone);
    const logical = dayStartHour > 0 && zoned.hour < dayStartHour
      ? zoned.toPlainDate().subtract({ days: 1 })
      : zoned.toPlainDate();
    const clock = formatTime(zoned.hour * 60 + zoned.minute, timeFormat);
    const formatted = logical.equals(now) ? clock : `${formatDate(logical, now)} ${clock}`;
    if (messageTimeCache.size >= MESSAGE_TIME_CACHE_LIMIT) {
      messageTimeCache.clear();
    }
    messageTimeCache.set(cacheKey, formatted);
    return formatted;
  } catch {
    return '';
  }
}

function InlineAddTaskEditor({
  action,
  now,
  listNames,
  onChange,
  onDone,
}: {
  action: CommandAction;
  now: Temporal.PlainDate;
  listNames: string[];
  onChange: (next: CommandAction) => void;
  onDone: () => void;
}) {
  const { colors } = useTheme();
  const [timeText, setTimeText] = useState(typeof action.minutes === 'number' ? timeInputText(action.minutes) : '');
  const titleText = action.title ?? '';
  const titleEmpty = !titleText.trim();
  const parsedTime = timeText.trim() ? parseTimeInput(timeText) : null;
  const timeBad = !!timeText.trim() && parsedTime === null;

  const currentDate = action.date && action.date !== 'clear' ? action.date : null;
  const quickDays = [0, 1, 2].map((offset) => now.add({ days: offset }));
  const customDate = currentDate && !quickDays.some((day) => day.toString() === currentDate) ? parseIsoDate(currentDate) : null;
  const currentList = action.list && action.list !== 'inbox' ? action.list : null;

  const handleTimeChange = (value: string) => {
    setTimeText(value);
    const trimmed = value.trim();
    if (!trimmed) {
      onChange({ ...action, minutes: null });
      return;
    }
    const parsed = parseTimeInput(trimmed);
    if (parsed !== null) {
      onChange({
        ...action,
        minutes: parsed,
        date: currentDate ?? now.toString(),
      });
    }
  };

  const updateSubtask = (index: number, value: string) => {
    const next = action.subtasks.slice();
    next[index] = value;
    onChange({ ...action, subtasks: next });
  };

  const removeSubtask = (index: number) => {
    onChange({ ...action, subtasks: action.subtasks.filter((_, idx) => idx !== index) });
  };

  const addSubtask = () => {
    onChange({ ...action, subtasks: [...action.subtasks, ''] });
  };

  return (
    <View style={[styles.inlineEditor, { backgroundColor: colors.surfaceMuted, borderColor: colors.border }]}>
      <View style={styles.inlineField}>
        <Txt variant="caption" tone="muted">제목</Txt>
        <TextInput
          value={titleText}
          onChangeText={(value) => onChange({ ...action, title: value })}
          accessibilityLabel="할 일 제목"
          placeholder="할 일 제목"
          placeholderTextColor={colors.textFaint}
          style={[
            styles.inlineInput,
            { backgroundColor: colors.surface, color: colors.text, borderColor: titleEmpty ? colors.danger : colors.border, fontFamily },
          ]} />
        {titleEmpty ? <Txt variant="caption" tone="danger">제목을 입력해 주세요.</Txt> : null}
      </View>

      <View style={styles.inlineField}>
        <Txt variant="caption" tone="muted">날짜</Txt>
        <View style={styles.inlineChips}>
          <Chip
            label="날짜 없음"
            selected={!currentDate}
            onPress={() => {
              setTimeText('');
              onChange({ ...action, date: null, minutes: null });
            }} />
          {customDate ? <Chip label={formatDate(customDate, now)} selected onPress={() => {}} /> : null}
          {quickDays.map((day) => (
            <Chip
              key={day.toString()}
              label={formatDate(day, now)}
              selected={currentDate === day.toString()}
              onPress={() => onChange({ ...action, date: day.toString() })} />
          ))}
        </View>
      </View>

      <View style={styles.inlineField}>
        <Txt variant="caption" tone="muted">시간</Txt>
        <TextInput
          value={timeText}
          onChangeText={handleTimeChange}
          accessibilityLabel="할 일 시간"
          placeholder="예: 19:00, 오후 7시 (비워 두면 종일)"
          placeholderTextColor={colors.textFaint}
          keyboardType="numbers-and-punctuation"
          style={[
            styles.inlineInput,
            { backgroundColor: colors.surface, color: colors.text, borderColor: timeBad ? colors.danger : colors.border, fontFamily },
          ]} />
        {timeBad ? <Txt variant="caption" tone="danger">시간 형식이 올바르지 않아요. 19:00처럼 입력해 주세요.</Txt> : null}
      </View>

      <View style={styles.inlineField}>
        <Txt variant="caption" tone="muted">우선순위</Txt>
        <PriorityPicker
          value={action.priority ?? 4}
          onChange={(next) => {
            haptic.tap();
            onChange({ ...action, priority: next });
          }} />
      </View>

      {listNames.length > 0 ? (
        <View style={styles.inlineField}>
          <Txt variant="caption" tone="muted">목록</Txt>
          <View style={styles.inlineChips}>
            <Chip label="미분류" selected={!currentList} onPress={() => onChange({ ...action, list: null, projectId: null })} />
            {listNames.map((name) => (
              <Chip
                key={name}
                label={name}
                selected={currentList === name}
                onPress={() => onChange({ ...action, list: name, projectId: null })} />
            ))}
          </View>
        </View>
      ) : null}

      <View style={styles.inlineField}>
        <View style={styles.inlineSubHeader}>
          <Txt variant="caption" tone="muted">하위 작업</Txt>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="하위 작업 추가"
            hitSlop={6}
            onPress={addSubtask}
            style={({ pressed }) => [styles.inlineAddSub, pressed && { opacity: 0.7 }]}>
            <Icon name="plus" size={13} color={colors.accentText} />
            <Txt variant="caption" tone="accent">추가</Txt>
          </Pressable>
        </View>
        {action.subtasks.map((sub, idx) => (
          <View key={idx} style={styles.inlineSubRow}>
            <TextInput
              value={sub}
              onChangeText={(value) => updateSubtask(idx, value)}
              accessibilityLabel={`하위 작업 ${idx + 1}`}
              placeholder="하위 작업 제목"
              placeholderTextColor={colors.textFaint}
              style={[
                styles.inlineInput,
                styles.inlineSubInput,
                { backgroundColor: colors.surface, color: colors.text, borderColor: colors.border, fontFamily },
              ]} />
            <IconButton name="x" size={16} label={`하위 작업 ${idx + 1} 삭제`} color={colors.textFaint} onPress={() => removeSubtask(idx)} />
          </View>
        ))}
      </View>

      <View style={styles.inlineFooter}>
        <Button label="수정 닫기" kind="ghost" onPress={onDone} />
      </View>
    </View>
  );
}

const ActionPreviewRow = memo(function ActionPreviewRow({
  draft,
  summary,
  now,
  listNames,
  onToggleKey,
  onChangeKeyAction,
}: {
  draft: AskDraftAction;
  summary: ActionSummary;
  now: Temporal.PlainDate;
  listNames: string[];
  onToggleKey: (key: number) => void;
  onChangeKeyAction?: (key: number, next: CommandAction) => void;
}) {
  const { colors } = useTheme();
  const [editing, setEditing] = useState(false);
  const dangerAction = summary.danger || isDeleteAction(draft.action);
  const tagTextColor = dangerAction ? colors.danger : colors.textMuted;
  const tagBgColor = dangerAction ? colors.dangerSoft : colors.surfaceMuted;
  const editable = draft.action.kind === 'add_task' && !!onChangeKeyAction;
  const kindLabel = COMMAND_KIND_LABEL[draft.action.kind];

  const handleToggle = useCallback(() => {
    onToggleKey(draft.key);
  }, [draft.key, onToggleKey]);

  const handleChange = useCallback((next: CommandAction) => {
    onChangeKeyAction?.(draft.key, next);
  }, [draft.key, onChangeKeyAction]);

  return (
    <View style={[styles.rowWrap, { borderBottomColor: colors.border, opacity: draft.include ? 1 : 0.55 }]}>
      <View style={styles.row}>
        <Toggle on={draft.include} onPress={handleToggle} label={`${summary.title} 선택`} />
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: draft.include }}
          accessibilityLabel={[`${kindLabel} ${summary.title}`, summary.detail].filter(Boolean).join(', ')}
          onPress={handleToggle}
          style={{ flex: 1, gap: 4 }}>
          <View style={styles.rowTitleLine}>
            <View style={[styles.tag, { backgroundColor: tagBgColor }]}>
              <Txt variant="caption" style={{ color: tagTextColor, fontWeight: '600' }}>
                {kindLabel}
              </Txt>
            </View>
            <Txt variant="bodyStrong" style={{ flex: 1 }}>
              {summary.title}
            </Txt>
          </View>
          {summary.priority || summary.detail ? (
            <View style={styles.metaLine}>
              {summary.priority ? (
                <View style={styles.priorityMeta}>
                  <PriorityMark priority={summary.priority} trailingSpace={false} style={type.caption} />
                  <Txt variant="caption" tone="muted">{PRIORITY_LABEL[summary.priority]}</Txt>
                </View>
              ) : null}
              {summary.detail ? (
                <Txt variant="caption" tone={dangerAction ? 'danger' : 'muted'} style={{ flexShrink: 1 }}>
                  {summary.detail}
                </Txt>
              ) : null}
            </View>
          ) : null}
          {!editing ? summary.subtasks.filter((sub) => sub.trim()).map((sub, idx) => (
            <View key={`${sub}-${idx}`} style={styles.sub}>
              <View style={[styles.subDot, { borderColor: colors.textFaint }]} />
              <Txt variant="small" tone="muted" style={{ flex: 1 }}>{sub}</Txt>
            </View>
          )) : null}
        </Pressable>
        {editable ? (
          <IconButton
            name={editing ? 'chevron-up' : 'edit-2'}
            size={16}
            label={editing ? `${summary.title} 수정 닫기` : `${summary.title} 수정`}
            color={editing ? colors.accentText : colors.textFaint}
            onPress={() => {
              haptic.tap();
              setEditing((open) => !open);
            }} />
        ) : null}
      </View>
      {editing && editable ? (
        <InlineAddTaskEditor
          action={draft.action}
          now={now}
          listNames={listNames}
          onChange={handleChange}
          onDone={() => setEditing(false)} />
      ) : null}
    </View>
  );
});

const ChatBubble = memo(function ChatBubble({
  message,
  stamp,
  activeDraft,
  onCopy,
}: {
  activeDraft: boolean;
  message: ChatMessage;
  stamp: string;
  onCopy: (text: string) => void;
}) {
  const { colors } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const summary = message.status === 'pending' ? message.text.split('\n적용 전 제안\n')[0] : message.text;
  const canExpand = !activeDraft && summary !== message.text;
  const displayed = canExpand && expanded ? message.text : summary;
  const statusLabel = message.role === 'assistant' && message.status
    ? message.status === 'pending' && !activeDraft ? '이전 제안' : MESSAGE_STATUS_LABEL[message.status]
    : null;

  return (
    <View
      style={[
        styles.bubble,
        message.role === 'user'
          ? { alignSelf: 'flex-end', backgroundColor: colors.accentSoft }
          : { alignSelf: 'flex-start', backgroundColor: colors.surfaceMuted },
      ]}>
      <View style={styles.bubbleHeader}>
        <View style={styles.bubbleMeta}>
          <Txt variant="caption" tone="muted">{message.role === 'user' ? '나' : '에일리'}</Txt>
          {statusLabel ? (
            <View
              style={[
                styles.statusPill,
                message.status === 'applied'
                  ? { backgroundColor: colors.accentSoft }
                  : { backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
              ]}>
              <Txt
                variant="caption"
                tone={message.status === 'applied' ? 'accent' : message.status === 'undone' ? 'faint' : 'muted'}>
                {statusLabel}
              </Txt>
            </View>
          ) : null}
          {stamp ? <Txt variant="caption" tone="faint" tabular>{stamp}</Txt> : null}
        </View>
        {message.role === 'assistant' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="AI 답변 복사"
            hitSlop={8}
            onPress={() => onCopy(displayed)}
            style={({ pressed }) => [styles.copyBtn, pressed && { opacity: 0.6 }]}>
            <Icon name="copy" size={14} color={colors.textFaint} />
          </Pressable>
        ) : null}
      </View>
      <Txt selectable variant="body">{displayed}</Txt>
      {canExpand ? (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)}
          style={{ minHeight: 34, flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
          <Txt variant="smallStrong" tone="accent">{expanded ? '제안 접기' : '제안 내용 보기'}</Txt>
          <Icon name={expanded ? 'chevron-up' : 'chevron-down'} color={colors.accentText} size={14} />
        </Pressable>
      ) : null}
    </View>
  );
});

interface AskComposerHandle {
  getText: () => string;
  submit: () => void;
  /** The text goes with the room. Spoken words in it that were not sent are offered for copying. */
  leave: () => void;
  setText: (value: string) => void;
  clear: () => void;
}

/** Isolated composer so keystrokes never re-render the chat list, drafts, or sheets. */
const AskComposer = memo(forwardRef<AskComposerHandle, {
  roomId: string;
  initialText: string;
  loading: boolean;
  hasMessages: boolean;
  showDrafts: boolean;
  /** A send is still reading what goes with it: what is said now would be cleared with the text it sends. */
  sending: boolean;
  onSubmit: (text: string) => void;
}>(function AskComposer({ roomId, initialText, loading, hasMessages, showDrafts, sending, onSubmit }, ref) {
  const { colors } = useTheme();
  const [text, setText] = useState(initialText);
  const textRef = useRef(text);
  const input = useRef<TextInputInstance>(null);
  const speech = useVoice(input, { of: roomId, unsent: () => textRef.current });
  const speaking = useVoiceBusy(speech);

  const handlePress = useCallback(() => {
    const trimmed = textRef.current.trim();
    if (!trimmed || loading) return;
    onSubmit(trimmed);
  }, [loading, onSubmit]);

  useImperativeHandle(ref, () => ({
    getText: () => textRef.current,
    submit: handlePress,
    leave: () => voice?.leave(speech, true),
    setText: (value: string) => {
      textRef.current = value;
      setText(value);
    },
    clear: () => {
      voice?.drop(speech);
      textRef.current = '';
      setText('');
    },
  }), [handlePress, speech]);

  const handleChange = useCallback((value: string) => {
    if (voice?.typed(speech, value)) return;
    textRef.current = value;
    setText(value);
  }, [speech]);

  return (
    <>
      <VoiceStrip target={speech} />
      <View style={styles.composer}>
        <TextInput
          ref={input}
          value={text}
          onChangeText={handleChange}
          editable={!loading}
          multiline
          accessibilityLabel="자유 대화 메시지"
          placeholder={hasMessages ? '답장하거나 새로 부탁하기' : '화면 찾기, 할 일 수정, 집중 시작…'}
          placeholderTextColor={colors.textFaint}
          style={[styles.textInput, { color: colors.text, backgroundColor: colors.surfaceMuted, fontFamily }]} />
        <VoiceButton target={speech} disabled={loading || sending} />
        <Button
          label="보내기"
          kind={showDrafts ? 'secondary' : 'primary'}
          disabled={loading || sending || speaking || !text.trim()}
          onPress={handlePress} />
      </View>
    </>
  );
}));

const chatMessageKey = (item: ChatMessage) => item.id;

export default function AskAssistant() {
  const { colors, mode: themeMode, setMode: setThemeMode, accent: themeAccent, setAccent: setThemeAccent } = useTheme();
  const isFocused = useScreenFocused();
  const zone = deviceTimeZone();
  const personalPrefs = usePersonalPrefs();
  const { timeFormat, startOfWeek, dayStartHour } = personalPrefs;
  const todayIso = useLogicalTodayKey(dayStartHour, zone);
  const now = useMemo(() => Temporal.PlainDate.from(todayIso), [todayIso]);

  const { data: projects, isPending: projectsPending } = useProjects();
  const { data: sections, isPending: sectionsPending } = useSections();
  const { data: tags, isPending: tagsPending } = useTags();
  const { data: openTasks, isPending: tasksPending } = useTasks();
  const { data: allHabits, isPending: habitsPending } = useHabits();
  const habitList = useMemo(() => allHabits ?? [], [allHabits]);
  const habitMeta = useHabitMetaMap();
  const projectMeta = useProjectMetaMap();
  const templates = useChecklistTemplates();
  const dayTypeState = dayTypes.useValue();
  const memoReady = weeklyMemos.useHydrated();
  const typesReady = dayTypes.useHydrated();
  const metaReady = useHabitMetaHydrated();
  const { account } = useSession();

  const taskActions = useTaskActions();
  const taskFlow = useTaskFlow();
  const habitActions = useHabitActions();
  const applyPlanning = useAssistantPlanning();
  const projectActions = useProjectActions();
  const sectionActions = useSectionActions();
  const tagActions = useTagActions();
  const { ready: keyReady, hasKey } = useAiKeyStatus();
  const later = useLaterUndo(account?.id);
  const taskRun = useTaskRun();
  const runRef = useRef(taskRun);
  useEffect(() => { runRef.current = taskRun; }, [taskRun]);
  const focus = useFocusStatus();
  const deleteFocus = useDeleteFocus();
  const focusRef = useRef(focus);
  useEffect(() => { focusRef.current = focus; }, [focus]);
  const [origin] = useState(assistantSource);
  const [choice, setChoice] = useState(NO_CHOICE);
  const { attachment, shareWriting: attachWriting } = choice;
  const choiceRef = useRef(choice);
  const choose = useCallback((next: Partial<AskChoice>) => {
    choiceRef.current = { ...choiceRef.current, ...next };
    setChoice(choiceRef.current);
  }, []);
  const [picking, setPicking] = useState(false);
  const [claim] = useState(createClaims);
  /** The room whose message is being prepared. */
  const [sending, setSending] = useState('');
  const [originLabel] = useState(() => screenTitle(origin.screen, appGuide(getTabBarConfig(), Platform.OS === 'android')));
  const selectionCount = (origin.taskIds?.length ?? 0) + (origin.habitIds?.length ?? 0);

  const chatState = askChat.useValue();
  const activeRoom = getActiveRoom(chatState);
  const roomId = activeRoom.id;
  const runtime = useAskRoomRuntime(roomId);
  const messages = useMemo(() => {
    const turn = runtime.privateTurn;
    if (!turn) return activeRoom.messages;
    return [...activeRoom.messages,
      { role: 'user' as const, id: 'private-request', localOnly: true as const, at: turn.at, text: turn.request },
      { role: 'assistant' as const, id: 'private-reply', localOnly: true as const, at: turn.at, text: turn.reply },
    ];
  }, [activeRoom.messages, runtime.privateTurn]);
  const globalAsk = useAskGlobalSummary();

  const params = useLocalSearchParams<{
    q?: string;
    prompt?: string;
    submit?: string;
    text?: string;
    roomId?: string;
    req?: string;
    manage?: string;
  }>();
  const paramRoomId = typeof params.roomId === 'string' && params.roomId.trim() ? params.roomId.trim() : '';
  const paramPrompt = typeof params.prompt === 'string' ? params.prompt : '';
  const paramSubmit = params.submit === '1';
  const paramQ = typeof params.q === 'string' && params.q.trim() ? params.q.trim() : '';
  const paramReq = typeof params.req === 'string' ? params.req : '';
  const autoSubmitQuery = (paramPrompt.trim() && paramSubmit) ? paramPrompt.trim() : paramQ;
  const carriedText = typeof params.text === 'string'
    ? params.text
    : (!paramSubmit && paramPrompt ? paramPrompt : '');
  const [initialCarried] = useState(carriedText);

  const [visibleCount, setVisibleCount] = useState(40);
  const [manageOpen, setManageOpen] = useState(params.manage === '1');
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmDeleteRoom, setConfirmDeleteRoom] = useState<ChatRoom | null>(null);
  const [pendingDeleteActions, setPendingDeleteActions] = useState<CommandAction[] | null>(null);
  const [draftOverrides, setDraftOverrides] = useState<ReminderOverrides>(EMPTY_OVERRIDES);

  const composerRef = useRef<AskComposerHandle>(null);
  const listRef = useRef<FlatList<ChatMessage>>(null);
  const followEnd = useRef(true);
  const applyingRef = useRef(false);
  const appliedActions = useRef(new WeakSet<CommandAction>());
  const activeRoomIdRef = useRef(roomId);
  const overridesRef = useRef<ReminderOverrides>(EMPTY_OVERRIDES);
  const projectMetaRef = useRef(projectMeta);
  const themeModeRef = useRef(themeMode);
  const themeAccentRef = useRef(themeAccent);
  const autoResetCheckedRef = useRef(false);
  const lastSwitchedParamRoomRef = useRef('');
  const lastSubmittedKeyRef = useRef('');
  const lastCarriedRef = useRef(carriedText);

  useEffect(() => {
    activeRoomIdRef.current = roomId;
  }, [roomId]);

  useEffect(() => {
    projectMetaRef.current = projectMeta;
  }, [projectMeta]);

  useEffect(() => {
    themeModeRef.current = themeMode;
  }, [themeMode]);

  useEffect(() => {
    themeAccentRef.current = themeAccent;
  }, [themeAccent]);

  const readDirectory = useMemo(() => createDirectoryReader(), []);
  const requestScope = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!isFocused) return;
    const scope = new AbortController();
    requestScope.current = scope;
    const leave = registerAskScreenMount();
    return () => {
      requestScope.current = null;
      scope.abort();
      leave();
    };
  }, [isFocused]);

  // Switch to an explicit route `roomId` once per param value.
  useEffect(() => {
    if (!paramRoomId || paramRoomId === lastSwitchedParamRoomRef.current) return;
    lastSwitchedParamRoomRef.current = paramRoomId;
    switchChatRoom(paramRoomId);
  }, [paramRoomId]);

  // Apply periodic auto-reset when entering/focusing the screen (safely guarded against active runs).
  useEffect(() => {
    if (!isFocused) {
      autoResetCheckedRef.current = false;
      return;
    }
    if (autoResetCheckedRef.current || paramRoomId) return;
    autoResetCheckedRef.current = true;
    if (checkAndApplyAutoReset()) {
      showToast('정한 기간 동안 대화가 없어 새 대화를 시작했어요.', { why: 'background' });
    }
  }, [isFocused, paramRoomId]);

  const sortedProjects = useMemo(
    () => (projects ?? []).slice().sort((a, b) => a.position - b.position),
    [projects],
  );
  const listNames = useMemo(() => sortedProjects.map((project) => project.name), [sortedProjects]);
  const projectById = useMemo(() => new Map(sortedProjects.map((project) => [project.id, project.name])), [sortedProjects]);

  const sortedSections = useMemo(
    () => (sections ?? []).slice().sort((a, b) => a.position - b.position),
    [sections],
  );
  const sectionById = useMemo(() => new Map(sortedSections.map((section) => [section.id, section])), [sortedSections]);

  const sortedTags = useMemo(
    () => (tags ?? []).slice().sort((a, b) => a.name.localeCompare(b.name, 'ko')),
    [tags],
  );
  const tagById = useMemo(() => new Map(sortedTags.map((tag) => [tag.id, tag])), [sortedTags]);

  const activeTasks = useMemo(() => (openTasks ?? []).filter((task) => !task.completed_at), [openTasks]);
  const taskById = useMemo(() => new Map(activeTasks.map((task) => [task.id, task])), [activeTasks]);
  const habitById = useMemo(() => new Map(habitList.map((habit) => [habit.id, habit])), [habitList]);

  const drafts = runtime.drafts;
  const chosen = useMemo(() => drafts?.filter((draft) => draft.include) ?? [], [drafts]);
  const proposal = useMemo(() => drafts?.map((draft) => draft.action) ?? [], [drafts]);
  const loading = runtime.status === 'loading';
  const showDrafts = !loading && !!drafts?.length;

  useEffect(() => {
    if (!showDrafts) return;
    let active = true;
    void loadReminderOverrides().then((loaded) => {
      overridesRef.current = loaded;
      if (active) setDraftOverrides(loaded);
    });
    return () => {
      active = false;
    };
  }, [showDrafts]);

  const editableListNames = useMemo(() => {
    const names = [...listNames];
    for (const draft of drafts ?? []) {
      if (draft.action.kind === 'add_list' && draft.action.title) {
        if (!names.some((existing) => normalizeNameKey(existing) === normalizeNameKey(draft.action.title!))) {
          names.push(draft.action.title);
        }
      }
    }
    return names;
  }, [listNames, drafts]);

  const hasDuplicateAddHabit = (actions: readonly CommandAction[], currentHabits: readonly Habit[]): boolean => {
    const activeNames = new Set(
      currentHabits.filter((habit) => !habit.archived_at).map((habit) => normalizeNameKey(habit.name)),
    );
    const addingNames = new Set<string>();
    for (const action of actions) {
      if (action.kind !== 'add_habit' || !action.title) continue;
      const key = normalizeNameKey(action.title);
      if (activeNames.has(key) || addingNames.has(key)) return true;
      addingNames.add(key);
    }
    return false;
  };

  const buildLiveDescribeContext = (
    referenceNow: Temporal.PlainDate,
    liveOverrides: ReminderOverrides = overridesRef.current,
  ): DescribeContext => {
    const liveProjects = (queryClient.getQueryData<Project[]>(keys.projects) ?? sortedProjects)
      .slice()
      .sort((a, b) => a.position - b.position);
    const liveSections = queryClient.getQueryData<Section[]>(keys.sections) ?? sortedSections;
    const liveTags = visibleTags(queryClient.getQueryData<Tag[]>(keys.tags) ?? sortedTags);
    const liveOpen = (queryClient.getQueryData<Task[]>(keys.tasks) ?? activeTasks).filter((task) => !task.completed_at);
    const liveCompleted = queryClient.getQueryData<Task[]>(keys.completedTasks) ?? [];
    const liveHabits = queryClient.getQueryData<Habit[]>(keys.habits) ?? habitList;
    const liveRotations = pomodoroRotations.get();
    const liveDayStart = getPersonalPrefs().dayStartHour;
    return {
      taskById: new Map(liveOpen.map((task) => [task.id, task])),
      completedTaskById: new Map(liveCompleted.map((task) => [task.id, task])),
      allTasks: [...liveOpen, ...liveCompleted],
      projectById: new Map(liveProjects.map((project) => [project.id, project.name])),
      sectionById: new Map(liveSections.map((section) => [section.id, section])),
      tagById: new Map(liveTags.map((tag) => [tag.id, tag])),
      habitById: new Map(liveHabits.map((habit) => [habit.id, habit])),
      habitMeta: getHabitMetaMap(),
      rotationById: new Map(liveRotations.map((group) => [group.id, group])),
      duplicateHabitIds: sharedNameIds(liveHabits),
      overrides: liveOverrides,
      dayTypeState: dayTypes.get(),
      overdueCount: liveOpen.filter((task) => dueBucket(task, liveDayStart) === 'overdue').length,
      now: referenceNow,
      timeFormat,
      startOfWeek,
    };
  };

  const applyActions = async (
    actions: CommandAction[],
    options: { roomId: string; autoChat?: { userText: string; assistantReply: string } },
  ): Promise<{ appliedCount: number; showedToast: boolean }> => {
    const { roomId: targetRoomId, autoChat } = options;
    if (!actions.length) {
      setAskRoomDrafts(targetRoomId, null);
      if (autoChat) {
        appendChatToRoom(
          targetRoomId,
          { role: 'user', text: autoChat.userText },
          { role: 'assistant', text: autoChat.assistantReply },
        );
      }
      return { appliedCount: 0, showedToast: false };
    }
    if (applyingRef.current) return { appliedCount: 0, showedToast: false };
    applyingRef.current = true;
    const tell = (text: string, status: 'applied' | 'undone' = 'applied') => appendChatToRoom(targetRoomId, outcomeMessage(actions, text, status));

    try {
      const owner = claimedAccountId();
      const [liveOverrides, loadedFocusPrefs, loadedReminderSettings] = await Promise.all([
        loadReminderOverrides(),
        loadFocusPrefs(),
        loadReminderSettings(),
      ]);
      // Signed out while the settings loaded.
      if (claimedAccountId() !== owner) return { appliedCount: 0, showedToast: false };
      overridesRef.current = liveOverrides;

      const livePrefs = getPersonalPrefs();
      const todayNow = logicalToday(zone, livePrefs.dayStartHour);
      const liveTodayIso = todayNow.toString();

      const liveProjects = (queryClient.getQueryData<Project[]>(keys.projects) ?? sortedProjects)
        .slice()
        .sort((a, b) => a.position - b.position);
      const liveProjectByName = new Map(liveProjects.map((project) => [normalizeNameKey(project.name), project.id]));
      const liveProjectById = new Map(liveProjects.map((project) => [project.id, project]));
      const liveSections = queryClient.getQueryData<Section[]>(keys.sections) ?? sortedSections;
      const liveSectionById = new Map(liveSections.map((section) => [section.id, section]));
      const liveTags = visibleTags(queryClient.getQueryData<Tag[]>(keys.tags) ?? sortedTags);
      const liveTagByName = new Map(liveTags.map((tag) => [normalizeNameKey(tag.name), tag]));
      const liveTagById = new Map(liveTags.map((tag) => [tag.id, tag]));
      const liveTaskTags = queryClient.getQueryData<TaskTag[]>(keys.taskTags) ?? [];
      const liveTagNamesByTaskId = new Map<string, string[]>();
      for (const link of liveTaskTags) {
        const name = liveTagById.get(link.tag_id)?.name;
        if (!name) continue;
        const list = liveTagNamesByTaskId.get(link.task_id);
        if (list) list.push(name);
        else liveTagNamesByTaskId.set(link.task_id, [name]);
      }
      const liveOpen = (queryClient.getQueryData<Task[]>(keys.tasks) ?? activeTasks).filter((task) => !task.completed_at);
      const liveTaskById = new Map(liveOpen.map((task) => [task.id, task]));
      const liveCompleted = queryClient.getQueryData<Task[]>(keys.completedTasks) ?? [];
      const liveCompletedById = new Map(liveCompleted.map((task) => [task.id, task]));
      const liveHabits = queryClient.getQueryData<Habit[]>(keys.habits) ?? habitList;
      const liveHabitById = new Map(liveHabits.map((habit) => [habit.id, habit]));
      const batchKnownHabitIds = new Set(liveHabits.map((habit) => habit.id));

      const eligible = actions.filter((action) => !appliedActions.current.has(action));
      // Execute `add_list` and `add_tag` first so same-batch tasks/sections resolve newly created server IDs cleanly.
      const ordered = [
        ...eligible.filter((action) => action.kind === 'add_list' || action.kind === 'add_tag'),
        ...eligible.filter((action) => action.kind !== 'add_list' && action.kind !== 'add_tag'),
      ];

      if (ordered.some(a => a.operation && 'reading' in a.operation)) {
        if (autoChat || !await applyReadingSelection(ordered, account?.id, liveTodayIso)) {
          return { appliedCount: 0, showedToast: true };
        }
        for (const action of ordered) appliedActions.current.add(action);
        setAskRoomDrafts(targetRoomId, null);
        appendChatToRoom(targetRoomId, { role: 'assistant', status: 'applied', localOnly: true, text: readingSaved });
        return { appliedCount: ordered.length, showedToast: true };
      }
      if (!diaryWritesFit(getDiaryMap(), ordered, liveTodayIso)) {
        // Saving would cut the end off. Nothing is applied and the proposal stays.
        showToast('일기가 너무 길어 이번 제안은 아무것도 반영하지 않았어요. 에일리 제안은 대화에 남아 있어요.', { why: 'blocked' });
        return { appliedCount: 0, showedToast: true };
      }
      const program = ordered.find(a => a.kind === 'set_workout_program')?.operation;
      if (program?.kind === 'set_workout_program') {
        try {
          if (!account || ordered.length !== 1 || claimedAccountId() !== account.id) throw new Error();
          await accessWorkoutPair(account.id, pair => {
            if (programProtection(account.id)?.size || claimedAccountId() !== account.id) throw new Error();
            return program.apply(pair, account.id, logicalToday(zone, getPersonalPrefs().dayStartHour).toString());
          });
          appliedActions.current.add(ordered[0]);
          setAskRoomDrafts(targetRoomId, null);
          showToast(program.saved, { why: 'unseen' });
          return { appliedCount: 1, showedToast: true };
        } catch {
          showToast(programAi.stale, { tone: 'error' });
          return { appliedCount: 0, showedToast: true };
        }
      }
      const writing = ordered.find(a => a.kind === 'set_workout_memo' || a.kind === 'set_workout_tip')?.operation;
      if (writing?.kind === 'set_workout_memo' || writing?.kind === 'set_workout_tip') {
        if (!account || ordered.length !== 1 || claimedAccountId() !== account.id) {
          showToast('운동 메모나 팁 하나만 선택해 주세요.', { why: 'blocked' });
          return { appliedCount: 0, showedToast: true };
        }
        try {
          await accessWorkouts(account.id, book => applyWorkoutEdit(book, account.id, writing));
          appliedActions.current.add(ordered[0]);
          setAskRoomDrafts(targetRoomId, null);
          appendChatToRoom(targetRoomId, { role: 'assistant', status: 'applied', localOnly: true, text: writing.title + ' 저장 완료' });
          say(writing.kind === 'set_workout_tip' ? '운동 팁을 저장했어요.' : '운동 기록에 저장했어요.');
          return { appliedCount: 1, showedToast: true };
        } catch {
          showToast('최신 운동 기록을 다시 확인해 주세요.', { tone: 'error' });
          return { appliedCount: 0, showedToast: true };
        }
      }
      const memo = ordered.find(a => a.kind === 'set_weekly_memo')?.operation;
      if (memo?.kind === 'set_weekly_memo') {
        if (!account || ordered.length !== 1 || weeklyMemos.get()[memo.key.split('/')[1]] !== memo.prior) {
          showToast('최신 주간 메모만 따로 선택해 주세요.', { why: 'blocked' });
          return { appliedCount: 0, showedToast: true };
        }
        try {
          const pulled = await saveMemo(account.id, memo);
          setAskRoomDrafts(targetRoomId, null);
          tell(memo.title + '를 저장했어요.');
          if (pulled) sayDone('주간 메모를 저장했어요.');
          else showToast('저장했어요. 동기화를 기다리고 있어요.', { why: 'background' });
          return { appliedCount: 1, showedToast: true };
        } catch {
          showToast('동기화 후 주간 메모를 다시 확인해 주세요.', { tone: 'error' });
          return { appliedCount: 0, showedToast: true };
        }
      }
      const dayOps = ordered.flatMap(({ operation: op }) => op && 'change' in op ? [op] : []);
      if (dayOps.length) {
        if (dayOps.length !== ordered.length || !account) {
          showToast('하루 유형 바꾸기만 따로 선택해 주세요.', { why: 'blocked' });
          return { appliedCount: 0, showedToast: true };
        }
        try {
          const pulled = await saveDays(account.id, liveHabits.map(h => ({ id: h.id, name: h.name, archived: !!h.archived_at })), {
            changes: dayOps.map(op => op.change), preview: dayOps[0].preview, revisions: dayOps[0].revisions, results: dayOps.map(op => op.result),
          });
          ordered.forEach(action => appliedActions.current.add(action));
          setAskRoomDrafts(targetRoomId, null);
          tell('적용했어요.\n' + dayOps.map(op => op.title + ' · ' + op.detail).join('\n') + '\n습관 → 하루 유형 관리에서 되돌릴 수 있어요.');
          if (pulled) sayDone('하루 유형을 바꿨어요.');
          else showToast('저장했어요. 동기화를 기다리고 있어요.', { why: 'background' });
          return { appliedCount: ordered.length, showedToast: true };
        } catch {
          showToast('동기화 후 하루 유형과 연결을 다시 확인해 주세요.', { tone: 'error' });
          return { appliedCount: 0, showedToast: true };
        }
      }

      const restore = ordered.find(a => a.kind === 'restore_workout_routines')?.operation;
      if (restore?.kind === 'restore_workout_routines') {
        if (ordered.length > 1) {
          showToast(recordCopy.restoreAlone, { why: 'blocked' });
          return { appliedCount: 0, showedToast: true };
        }
        const outcome = account && restore.routineOwner === account.id
          ? await restoreRoutines(account.id, restore.previous).catch(() => 'unknown' as const) : 'stale';
        // Done, out of date or unclear: none of them may be sent a second time.
        appliedActions.current.add(ordered[0]);
        setAskRoomDrafts(targetRoomId, null);
        if (outcome !== 'saved') {
          showToast(outcome === 'stale' ? recordCopy.staleWorkout : recordCopy.restoreUnknown, { tone: 'error' });
          return { appliedCount: 0, showedToast: true };
        }
        appendChatToRoom(targetRoomId, { role: 'assistant', status: 'applied', localOnly: true, text: recordCopy.restoreDone });
        sayDone(recordCopy.restoreDone);
        return { appliedCount: 1, showedToast: true };
      }
      // Their cards promise an undo, and one permanent change in the batch would take it away.
      if (ordered.some(a => a.kind === 'delete_workout_record' || a.kind === 'delete_workout_routine') && ordered.some(a => blocksBatchUndo(a, id => liveCompletedById.has(id)))) {
        showToast(recordCopy.undoSplit, { why: 'blocked' });
        return { appliedCount: 0, showedToast: true };
      }
      const records = await applyRecordEdits(ordered, autoChat ? undefined : account?.id);

      const singleFlowAction = ordered.length === 1
        && (ordered[0].kind === 'complete_task' || ordered[0].kind === 'delete_task');

      const applied: string[] = [];
      const appliedItems: Omit<AppliedItem, 'line'>[] = [];
      const madeIds = new Map<CommandAction, string>();
      const appliedCommands: CommandAction[] = [];
      const placed = new Map<string, number>();
      const createdListsByName = new Map<string, string>();
      const createdTagsByName = new Map<string, Tag>();
      const createdHabitsByTitle = new Map<string, string>();
      const migratedHabitIds = new Map<string, string>();
      const stepBatch: StepBatch = new Map();
      const undoSteps: (() => unknown)[] = [...records.undo];
      const dismissSteps: (() => void)[] = [];
      const completedInBatch = new Set<string>();
      const deletedInBatch = new Set<string>();
      let appliedCount = 0;
      let allUndoable = true;
      let releasePending = false;
      let hadPermanentDelete = false;
      let flowHandledToast = false;
      let navigate: (() => void) | undefined;
      let staleCount = 0;
      let diaryKept = false;
      const mitRefused = new Set<CommandAction>();
      let goalFailure: string | undefined;
      const unwritten: CommandAction[] = [];
      let diskFailed = false;
      /** Not on the disk: the proposal keeps its words. */
      const notKept = (action: CommandAction) => {
        unwritten.push(action);
        diskFailed = true;
        staleCount += 1;
      };

      let currentThemeMode: ThemeMode = themeModeRef.current;
      let currentThemeAccent: AccentId = themeAccentRef.current;
      let currentFocusPrefs = { ...loadedFocusPrefs };
      let currentReminderSettings = { ...loadedReminderSettings };
      let currentHaptics = getPreference(HAPTICS_PREF_KEY) !== '0';
      const availableAppByPkg = new Map(
        mergeAvailableApps(installedAppsCache?.apps ?? [], getHabitMetaMap()).map((app) => [app.package, app]),
      );

      const resolveActiveHabitId = (id: string): string => {
        let cursor = id;
        const visited = new Set<string>();
        while (migratedHabitIds.has(cursor) && !visited.has(cursor)) {
          visited.add(cursor);
          cursor = migratedHabitIds.get(cursor)!;
        }
        return cursor;
      };

      const resolveHabitApp = (habitApp: { app: string; appLabel: string }): { app: string; appLabel: string } => {
        const matched = availableAppByPkg.get(habitApp.app);
        const label = habitApp.appLabel?.trim() || matched?.label?.trim() || habitApp.app;
        return { app: habitApp.app, appLabel: label };
      };

      const applyAccentWithWidget = (id: AccentId) => {
        setThemeAccent(id);
        const chosenPalette = accentPalette(id);
        try {
          widgetQuickAdd?.setAccentColor(chosenPalette.light.accent, chosenPalette.dark.accent);
        } catch {
          // Safe no-op on web or builds without the native overlay module.
        }
        setTimeout(() => {
          void redrawWidgets();
        }, 80);
      };

      const resolveProjectForAction = (listName: string | 'inbox' | null, explicitProjectId: string | null): string | null => {
        if (listName === 'inbox') return null;
        if (explicitProjectId && liveProjectById.has(explicitProjectId)) return explicitProjectId;
        if (listName) {
          const norm = normalizeNameKey(listName);
          return createdListsByName.get(norm) ?? liveProjectByName.get(norm) ?? null;
        }
        return null;
      };

      const ensureTagForUpdate = async (name: string): Promise<Tag | null> => {
        const key = normalizeNameKey(name);
        const cached = createdTagsByName.get(key) ?? liveTagByName.get(key);
        if (cached) return cached;
        try {
          const mutation = queryClient.getMutationCache().build<Tag, Error, string, unknown>(queryClient, {
            mutationKey: writes.createTag,
          });
          const created = await mutation.execute(name);
          createdTagsByName.set(key, created);
          liveTagByName.set(key, created);
          liveTagById.set(created.id, created);
          return created;
        } catch {
          return null;
        }
      };

      const describeCtx = buildLiveDescribeContext(todayNow, liveOverrides);
      const proposal = [...new Set([...getAskRoomRuntime(targetRoomId).drafts?.map((draft) => draft.action) ?? [], ...actions])];

      for (const action of ordered) {
        const countBefore = appliedCount, stepsBefore = undoSteps.length;
        describeCtx.habitMeta = getHabitMetaMap();
        describeCtx.rotationById = new Map(pomodoroRotations.get().map((group) => [group.id, group]));
        const summary = describeAction(action, describeCtx, proposal);

        if (action.operation && 'meditation' in action.operation) {
          if (ordered.length !== 1 || !await applyMeditation(action.operation).catch(() => false)) { staleCount++; continue; }
          allUndoable = false;
          appliedCount++;
        } else if (action.stepProposal) {
          const { habit, change } = action.stepProposal;
          if (!account || claimedAccountId() !== account.id || !change || autoChat) {
            staleCount++;
            continue;
          }
          try {
            const target = activeStepHabit(await accessSteps(account.id), resolveActiveHabitId(habit), liveHabitById);
            if (!target || target.archived_at) throw new Error(stepCopy.missing);
            undoSteps.push(await applyStepProposal(account.id, target, action.stepProposal, stepBatch));
            appliedCount++;
          } catch {
            staleCount++;
            continue;
          }
        } else if (action.operation && isPlanningOperation(action.operation)) {
          const op = action.operation;
          const hour = getPersonalPrefs().dayStartHour;
          try {
            if (!account || claimedAccountId() !== account.id) { staleCount += 1; continue; }
            // The morning planning day without a live habit keeps the 3.6.0 check: enabled and still pending.
            if (op.kind !== 'set_schedule_feedback') {
              const book = await accessPlanning(account.id);
              const now = logicalToday(zone, hour).toString();
              if ((op.kind === 'complete_planning' || op.kind === 'skip_planning') && op.role === 'morning'
                && !op.habitId && !canFinishPlanning(describePlanning(book, now, hour, planningEvidence(account.id, now)).planning, op.date)) {
                staleCount += 1;
                continue;
              }
            }
            // E: habit logs go through the persisted habit queue; drafts, bindings and day types through their books.
            const result = await applyPlanning(op, {
              habits: liveHabits, schedules: getHabitMetaMap(), tasks: liveOpen,
              kinds: allDayKinds(dayTypes.get().custom, dayTypes.get().hiddenBuiltins),
            });
            if (result === 'stale' || result === 'failed') {
              staleCount += 1;
              continue;
            }
            if (result === 'pending') releasePending = true;
            allUndoable = false;
            appliedCount += 1;
          } catch {
            staleCount += 1;
            continue;
          }
        } else if (action.operation && isRecordEdit(action.operation)) {
          if (!records.saved.has(action)) {
            staleCount += 1;
            continue;
          }
          appliedCount += 1;
        } else if (action.operation && isWritingOperation(action.operation)) {
          let undo: Awaited<ReturnType<typeof applyWriting>> = null;
          try {
            if (account && !autoChat) undo = await applyWriting(account.id, action.operation, logicalToday(zone, getPersonalPrefs().dayStartHour).toString());
          } catch (error) {
            if (!(error instanceof Changed)) {
              notKept(action);
              continue;
            }
          }
          if (!undo) {
            staleCount += 1;
            continue;
          }
          if (undo === 'permanent') {
            allUndoable = false;
            hadPermanentDelete = true;
          } else undoSteps.push(undo);
          appliedCount += 1;
        } else if (action.operation) {
          const outcome = await applyWorkspaceOperation(action.operation, focusRef.current, {
            run: runRef.current, tasks: liveTaskById, lists: liveProjectById, habits: liveHabitById,
            order: () => itemOrder((queryClient.getQueryData<Task[]>(keys.tasks) ?? liveOpen).filter((task) => !task.completed_at),
              queryClient.getQueryData<Project[]>(keys.projects) ?? liveProjects, queryClient.getQueryData<Section[]>(keys.sections) ?? liveSections,
              (id) => !!projectMetaRef.current[id]?.pinned),
            duplicate: async (id) => {
              // An earlier change in this batch reaches the cache a moment after it is made.
              await new Promise((done) => setTimeout(done, 0));
              const completed = queryClient.getQueryData<Task[]>(keys.completedTasks) ?? await api.completedTasks().catch(() => null);
              if (!completed) return null;
              const rows = [...queryClient.getQueryData<Task[]>(keys.tasks) ?? liveOpen, ...completed]
                .filter((item) => !deletedInBatch.has(item.id) && !isTaskHidden(item.id));
              const task = rows.find((item) => item.id === id && !item.completed_at);
              const copy = task && duplicateTask(taskActions.create, task,
                rows.filter((item) => item.parent_task_id === id).sort((a, b) => Number(!!a.completed_at) - Number(!!b.completed_at) || a.position - b.position),
                liveTagNamesByTaskId.get(id));
              return copy ? () => taskActions.remove(copy) : null;
            },
            reorderTasks: taskActions.reorder,
            deleteFocus: (record) => {
              if (!sameFocus(record, queryClient.getQueryData<FocusSession[]>(keys.focus) ?? [])) return false;
              deleteFocus.mutate(record.id);
              return true;
            },
          }).catch(() => undefined);
          if (outcome === undefined) {
            notKept(action);
            continue;
          }
          if (!outcome) {
            staleCount += 1;
            continue;
          }
          if (outcome.saved && !await outcome.saved) {
            showToast(itemCopy.orderFailed, { tone: 'error' });
            continue;
          }
          if (outcome.undo) undoSteps.push(outcome.undo);
          if (outcome.navigate) navigate = outcome.navigate;
          if (outcome.timer || outcome.permanent) allUndoable = false;
          if (outcome.permanent) hadPermanentDelete = true;
          appliedCount += 1;
        } else if (action.kind === 'add_list' && action.title) {
          const cleanName = action.title.trim();
          if (!cleanName) continue;
          const norm = normalizeNameKey(cleanName);
          const existingId = createdListsByName.get(norm) ?? liveProjectByName.get(norm);
          let targetProjectId: string | null = existingId ?? null;
          let newlyCreated = false;
          if (!targetProjectId) {
            try {
              const mutation = queryClient.getMutationCache().build<Project, Error, string, unknown>(queryClient, {
                mutationKey: writes.createProject,
              });
              const created = await mutation.execute(cleanName);
              targetProjectId = created.id;
              liveProjectById.set(created.id, created);
              liveProjectByName.set(norm, created.id);
              createdListsByName.set(norm, created.id);
              newlyCreated = true;
            } catch {
              showToast(`#${cleanName} 목록을 만들지 못했어요.`, { tone: 'error' });
              continue;
            }
          }
          const colorStored = action.listColor ? (listColorEntry(action.listColor)?.stored ?? PROJECT_COLORS[0]) : PROJECT_COLORS[0];
          const hasMeta = action.listColor !== null || action.listIcon !== null || action.listChecklistMode !== null
            || action.listPinned !== null || action.listShowProgress !== null || action.listCheckOnlyDefault !== undefined;
          if (hasMeta && targetProjectId) {
            const prevMeta = getProjectMeta(targetProjectId);
            const nextMeta: ProjectMeta = {
              ...prevMeta,
              ...(action.listCheckOnlyDefault !== undefined ? { checkOnlyDefault: action.listCheckOnlyDefault } : {}),
              color: action.listColor ? colorStored : (prevMeta?.color ?? PROJECT_COLORS[0]),
              icon: action.listIcon ?? prevMeta?.icon ?? 'hash',
              ...(action.listChecklistMode !== null ? { checklistMode: action.listChecklistMode } : prevMeta?.checklistMode !== undefined ? { checklistMode: prevMeta.checklistMode } : {}),
              ...(action.listPinned !== null ? { pinned: action.listPinned } : prevMeta?.pinned !== undefined ? { pinned: prevMeta.pinned } : {}),
              ...(action.listShowProgress !== null ? { showProgress: action.listShowProgress } : prevMeta?.showProgress !== undefined ? { showProgress: prevMeta.showProgress } : {}),
            };
            setProjectMeta(targetProjectId, nextMeta);
            if (!newlyCreated) {
              const id = targetProjectId;
              undoSteps.push(() => undoProjectMeta(id, prevMeta, nextMeta));
            }
          }
          if (newlyCreated && targetProjectId) {
            const id = targetProjectId;
            undoSteps.push(() => {
              projectActions.remove(id);
              deleteProjectMeta(id);
            });
          }
          appliedCount += 1;
        } else if (action.kind === 'update_list' && action.projectId) {
          const existing = liveProjectById.get(action.projectId);
          if (!existing) continue;
          const localUndo: (() => unknown)[] = [];
          if (action.title && action.title !== existing.name) {
            const prevName = existing.name, nextName = action.title;
            projectActions.rename(existing.id, nextName);
            localUndo.push(() => {
              if (queryClient.getQueryData<Project[]>(keys.projects)?.find((list) => list.id === existing.id)?.name.trim() !== nextName.trim()) return false;
              return projectActions.rename(existing.id, prevName);
            });
          }
          const metaPatch: Partial<ProjectMeta> = {};
          if (action.listColor !== null) {
            const stored = listColorEntry(action.listColor)?.stored;
            if (stored) metaPatch.color = stored;
          }
          if (action.listIcon !== null) metaPatch.icon = action.listIcon;
          if (action.listChecklistMode !== null) metaPatch.checklistMode = action.listChecklistMode;
          if (action.listPinned !== null) metaPatch.pinned = action.listPinned;
          if (action.listCheckOnlyDefault !== undefined) metaPatch.checkOnlyDefault = action.listCheckOnlyDefault;
          if (action.listShowProgress !== null) metaPatch.showProgress = action.listShowProgress;
          if (Object.keys(metaPatch).length > 0) {
            const prevMeta = getProjectMeta(existing.id);
            const nextMeta: ProjectMeta = { ...(prevMeta ?? { color: PROJECT_COLORS[0], icon: 'hash' }), ...metaPatch };
            patchProjectMeta(existing.id, metaPatch);
            localUndo.push(() => undoProjectMeta(existing.id, prevMeta, nextMeta));
          }
          if (localUndo.length > 0) {
            undoSteps.push(() => undoBatch(localUndo));
            appliedCount += 1;
          }
        } else if (action.kind === 'delete_list' && action.projectId) {
          const existing = liveProjectById.get(action.projectId);
          if (!existing) continue;
          const pool = [...liveOpen, ...liveCompleted];
          const droppedTaskIds = new Set<string>();
          for (const item of pool) {
            if (item.project_id === existing.id) {
              for (const desc of withDescendants(pool, item.id)) droppedTaskIds.add(desc);
            }
          }
          projectActions.remove(existing.id);
          deleteProjectMeta(existing.id);
          if (droppedTaskIds.size > 0) {
            taskLinks.set((previous) => {
              let changed = false;
              const next: Record<string, TaskLink> = {};
              for (const [ownerId, link] of Object.entries(previous)) {
                if (droppedTaskIds.has(ownerId) || (link.kind === 'task' && droppedTaskIds.has(link.id))) {
                  changed = true;
                  continue;
                }
                next[ownerId] = link;
              }
              return changed ? next : previous;
            });
            for (const id of droppedTaskIds) setTaskReminder(id, null);
          }
          allUndoable = false;
          hadPermanentDelete = true;
          appliedCount += 1;
        } else if (action.kind === 'add_section' && action.title) {
          const cleanName = action.title.trim();
          const targetProjectId = resolveProjectForAction(action.list, action.projectId);
          if (!cleanName || !targetProjectId) continue;
          const existingInProject = liveSections.filter((section) => section.project_id === targetProjectId);
          const nextPos = existingInProject.reduce((max, sec) => Math.max(max, sec.position), -1) + 1;
          try {
            const mutation = queryClient.getMutationCache().build<Section, Error, SectionInput, unknown>(queryClient, {
              mutationKey: writes.createSection,
            });
            const created = await mutation.execute({ project_id: targetProjectId, name: cleanName, position: nextPos });
            liveSectionById.set(created.id, created);
            undoSteps.push(() => sectionActions.remove(created.id));
            appliedCount += 1;
          } catch {
            showToast(`‘${cleanName}’ 섹션을 만들지 못했어요.`, { tone: 'error' });
          }
        } else if (action.kind === 'update_section' && action.sectionId && action.sectionId !== 'clear' && action.title) {
          const existing = liveSectionById.get(action.sectionId);
          if (!existing || existing.name === action.title) continue;
          const prevName = existing.name;
          sectionActions.rename(existing.id, action.title);
          undoSteps.push(() => sectionActions.rename(existing.id, prevName));
          appliedCount += 1;
        } else if (action.kind === 'delete_section' && action.sectionId && action.sectionId !== 'clear') {
          const existing = liveSectionById.get(action.sectionId);
          if (!existing) continue;
          sectionActions.remove(existing.id);
          allUndoable = false;
          hadPermanentDelete = true;
          appliedCount += 1;
        } else if (action.kind === 'add_tag' && action.title) {
          const cleanName = action.title.trim();
          if (!cleanName) continue;
          const key = normalizeNameKey(cleanName);
          if (liveTagByName.has(key) || createdTagsByName.has(key)) {
            appliedCount += 1;
          } else {
            const created = await ensureTagForUpdate(cleanName);
            if (created) {
              undoSteps.push(() => tagActions.remove(created.id));
              appliedCount += 1;
            }
          }
        } else if (action.kind === 'update_tag' && action.tagId && action.title) {
          const existing = liveTagById.get(action.tagId);
          if (!existing || existing.name === action.title) continue;
          const prevName = existing.name;
          tagActions.rename(existing.id, action.title);
          undoSteps.push(() => tagActions.rename(existing.id, prevName));
          appliedCount += 1;
        } else if (action.kind === 'delete_tag' && action.tagId) {
          const existing = liveTagById.get(action.tagId);
          if (!existing) continue;
          tagActions.remove(existing.id);
          allUndoable = false;
          hadPermanentDelete = true;
          appliedCount += 1;
        } else if (action.kind === 'add_task') {
          const cleanTitle = action.title?.trim();
          if (!cleanTitle) continue;
          const cleanSubtasks = action.subtasks.map((sub) => sub.trim()).filter(Boolean);
          const isSubtask = !!action.parentTaskId;
          // Its parent was finished or deleted since. Alone in a list it would not be what was approved.
          if (action.parentTaskId && !liveTaskById.has(action.parentTaskId)) {
            staleCount += 1;
            continue;
          }
          let sectionId: string | null = !isSubtask && action.sectionId && action.sectionId !== 'clear'
            ? (liveSectionById.has(action.sectionId) ? action.sectionId : null)
            : null;
          let projectId: string | null = isSubtask ? null : resolveProjectForAction(action.list, action.projectId);
          if (sectionId) {
            const sec = liveSectionById.get(sectionId);
            if (!projectId && sec) projectId = sec.project_id;
            else if (sec && projectId && sec.project_id !== projectId) sectionId = null;
          }
          const slot = isSubtask ? `parent:${action.parentTaskId}` : `project:${projectId ?? ''}`;
          const base = placed.get(slot)
            ?? nextPosition(
              isSubtask
                ? liveOpen.filter((task) => task.parent_task_id === action.parentTaskId)
                : liveOpen.filter((task) => !task.parent_task_id && (task.project_id ?? '') === (projectId ?? '')),
            );
          placed.set(slot, base + 1024);

          const date = action.date && action.date !== 'clear' ? parseIsoDate(action.date) : null;
          const minutes = typeof action.minutes === 'number' ? action.minutes : null;
          const recurrenceRule = action.recurrenceRule && action.recurrenceRule !== 'clear' ? action.recurrenceRule : null;
          const recurrenceMode = recurrenceRule ? (action.recurrenceMode ?? 'schedule') : undefined;
          const recurrenceLocalTime = recurrenceRule && minutes !== null ? localTimeString(minutes) : null;
          const effectiveDate = date ?? (recurrenceRule ? todayNow : null);

          const createdId = taskActions.create({
            taskKind: action.taskKind,
            input: {
              title: cleanTitle,
              priority: action.priority ?? 4,
              timezone: zone,
              position: base,
              ...(isSubtask && action.parentTaskId ? { parent_task_id: action.parentTaskId } : {}),
              ...(!isSubtask && projectId ? { project_id: projectId } : {}),
              ...(!isSubtask && sectionId ? { section_id: sectionId } : {}),
              ...(effectiveDate ? { due_at: instantFor(effectiveDate, minutes, zone), all_day: minutes === null } : {}),
              ...(recurrenceRule ? { recurrence_rule: recurrenceRule, recurrence_mode: recurrenceMode, recurrence_local_time: recurrenceLocalTime } : {}),
              ...(typeof action.durationMinutes === 'number' ? { duration_minutes: action.durationMinutes } : {}),
              ...(action.notes && action.notes !== 'clear' ? { notes: action.notes } : {}),
            },
            ...(!isSubtask && !projectId && action.list && action.list !== 'inbox' ? { projectName: action.list } : {}),
            ...(action.addTags.length ? { tagNames: action.addTags } : {}),
          });

          madeIds.set(action, createdId);
          if (!isSubtask) {
            cleanSubtasks.forEach((subTitle, index) => {
              taskActions.create({
                input: { title: subTitle, priority: 4, timezone: zone, position: (index + 1) * 1024, parent_task_id: createdId },
              });
            });
          }

          const localUndo: (() => void)[] = [
            () => {
              taskActions.remove(createdId);
              setTaskReminder(createdId, null);
            },
          ];

          if (action.reminderMinutes !== null) setTaskReminder(createdId, action.reminderMinutes);
          applyTaskApp(createdId, action.taskApp);

          if (action.isMit === true && !getDailyFocus(liveTodayIso).mitIds.includes(createdId)) {
            const mitResult = toggleMitTask(liveTodayIso, createdId);
            if (mitResult.full) mitRefused.add(action);
            else {
              localUndo.push(() => {
                if (getDailyFocus(liveTodayIso).mitIds.includes(createdId)) toggleMitTask(liveTodayIso, createdId);
              });
            }
          }
          if (action.isEvening === true && !getDailyFocus(liveTodayIso).eveningIds.includes(createdId)) {
            toggleEveningTask(liveTodayIso, createdId);
            localUndo.push(() => {
              if (getDailyFocus(liveTodayIso).eveningIds.includes(createdId)) toggleEveningTask(liveTodayIso, createdId);
            });
          }
          if (action.taskAfter && action.taskAfter !== 'none') {
            const resolvedTaskAfter: TaskLink = action.taskAfter.kind === 'habit'
              ? { kind: 'habit', id: resolveActiveHabitId(action.taskAfter.id) }
              : action.taskAfter;
            setTaskLink(createdId, resolvedTaskAfter);
            localUndo.push(() => setTaskLink(createdId, undefined));
          }

          undoSteps.push(() => localUndo.forEach((step) => step()));
          appliedCount += 1;
        } else if (action.kind === 'update_task' && action.taskId) {
          const kindOf = action.taskKind ? kindReader([{ id: action.taskId }]) : null;
          if (action.taskKind && !kindOf) continue;
          const existing = liveTaskById.get(action.taskId);
          if (!existing) continue;
          if (notesMoved(action, existing.notes)) {
            staleCount += 1;
            continue;
          }

          // A section of another list than the one named: the server refuses such a row, title and all.
          const section = action.sectionId && action.sectionId !== 'clear' ? liveSectionById.get(action.sectionId) : undefined;
          const list = resolveProjectForAction(action.list, action.projectId);
          if (!existing.parent_task_id && section && (action.list === 'inbox' || (list && list !== section.project_id))) {
            staleCount += 1;
            continue;
          }

          const patch: TaskPatch = {};
          const revert: TaskPatch = {};
          let reschedules = false;

          if (action.title !== null) {
            patch.title = action.title;
            revert.title = existing.title;
          }
          if (action.date === 'clear') {
            Object.assign(patch, schedulePatch(existing, null));
            reschedules = true;
          } else if (action.date !== null || action.minutes !== null) {
            const targetDate = action.date ? parseIsoDate(action.date) : (dueDate(existing) ?? todayNow);
            const targetMinutes = action.minutes === 'clear'
              ? null
              : action.minutes !== null ? action.minutes : dueMinutes(existing);
            if (targetDate) {
              Object.assign(patch, schedulePatch(existing, targetDate, targetMinutes));
              reschedules = true;
            }
          }
          if (action.date !== 'clear') {
            if (action.recurrenceRule === 'clear') {
              patch.recurrence_rule = null;
              patch.recurrence_mode = 'schedule';
              patch.recurrence_local_time = null;
              reschedules = true;
            } else if (action.recurrenceRule !== null) {
              patch.recurrence_rule = action.recurrenceRule;
              patch.recurrence_mode = action.recurrenceMode ?? existing.recurrence_mode ?? 'schedule';
              const hasDueAfter = ('due_at' in patch && patch.due_at !== null) || (!('due_at' in patch) && existing.due_at !== null);
              if (!hasDueAfter) {
                const m = typeof action.minutes === 'number' ? action.minutes : null;
                patch.due_at = instantFor(todayNow, m, existing.timezone);
                patch.all_day = m === null;
              }
              const effectiveMinutes = action.minutes === 'clear'
                ? null
                : typeof action.minutes === 'number' ? action.minutes : dueMinutes(existing);
              patch.recurrence_local_time = effectiveMinutes !== null ? localTimeString(effectiveMinutes) : null;
              reschedules = true;
            } else if (action.recurrenceMode !== null && existing.recurrence_rule) {
              patch.recurrence_mode = action.recurrenceMode;
              reschedules = true;
            }
          }
          if (action.durationMinutes === 'clear') {
            patch.duration_minutes = null;
            revert.duration_minutes = existing.duration_minutes;
          } else if (typeof action.durationMinutes === 'number') {
            patch.duration_minutes = action.durationMinutes;
            revert.duration_minutes = existing.duration_minutes;
          }
          if (action.priority !== null) {
            patch.priority = action.priority;
            revert.priority = existing.priority;
          }
          if (!existing.parent_task_id) {
            if (action.list === 'inbox') {
              patch.project_id = null;
              patch.section_id = null;
              revert.project_id = existing.project_id;
              revert.section_id = existing.section_id;
            } else if (action.list !== null || action.projectId !== null) {
              const pid = resolveProjectForAction(action.list, action.projectId);
              if (pid !== null) {
                patch.project_id = pid;
                if (pid !== existing.project_id) patch.section_id = null;
                revert.project_id = existing.project_id;
                revert.section_id = existing.section_id;
              }
            }
            if (action.sectionId === 'clear') {
              patch.section_id = null;
              revert.section_id = existing.section_id;
            } else if (action.sectionId !== null) {
              const sec = liveSectionById.get(action.sectionId);
              if (sec) {
                patch.section_id = sec.id;
                revert.section_id = existing.section_id;
                if (!('project_id' in patch) && existing.project_id !== sec.project_id) {
                  patch.project_id = sec.project_id;
                  revert.project_id = existing.project_id;
                }
              }
            }
          }
          if (action.notes === 'clear') {
            patch.notes = null;
            revert.notes = existing.notes;
          } else if (action.notes !== null) {
            patch.notes = action.notes;
            revert.notes = existing.notes;
          }

          const localUndo: (() => void)[] = [];
          if (Object.keys(patch).length > 0) {
            const { patches, back } = reschedules ? scheduleEdit(existing, patch, revert) : { patches: [patch], back: [revert] };
            for (const step of patches) taskActions.update(existing.id, step, existing.notes ?? '');
            localUndo.push(() => { for (const step of back) taskActions.update(existing.id, step, patch.notes ?? ''); });
          }
          if (action.taskKind && kindOf) {
            const previous = kindOf(existing.id);
            setTaskKind(existing.id, action.taskKind);
            localUndo.push(() => setTaskKind(existing.id, previous));
          }
          localUndo.push(...applyTaskApp(existing.id, action.taskApp));
          if (action.subtasks.length > 0) {
            const base = nextPosition(liveOpen.filter((task) => task.parent_task_id === existing.id));
            action.subtasks.forEach((subTitle, index) => {
              const subId = taskActions.create({
                input: {
                  title: subTitle,
                  priority: 4,
                  timezone: zone,
                  position: base + index * 1024,
                  parent_task_id: existing.id,
                },
              });
              localUndo.push(() => taskActions.remove(subId));
            });
          }
          if (action.addTags.length > 0 || action.removeTags.length > 0) {
            const currentAttached = new Set(
              liveTaskTags.filter((link) => link.task_id === existing.id).map((link) => link.tag_id),
            );
            const attachIds: string[] = [];
            const detachIds: string[] = [];
            for (const name of action.removeTags) {
              const tag = liveTagByName.get(normalizeNameKey(name));
              if (tag && currentAttached.has(tag.id) && !detachIds.includes(tag.id)) detachIds.push(tag.id);
            }
            for (const name of action.addTags) {
              const tag = await ensureTagForUpdate(name);
              if (tag && !currentAttached.has(tag.id) && !attachIds.includes(tag.id)) attachIds.push(tag.id);
            }
            if (attachIds.length > 0 || detachIds.length > 0) {
              taskActions.setTags({ taskId: existing.id, attach: attachIds, detach: detachIds });
              localUndo.push(() => taskActions.setTags({ taskId: existing.id, attach: detachIds, detach: attachIds }));
            }
          }
          if (action.isMit !== null) {
            const currentlyMit = getDailyFocus(liveTodayIso).mitIds.includes(existing.id);
            if (action.isMit && !currentlyMit) {
              const res = toggleMitTask(liveTodayIso, existing.id);
              if (res.full) mitRefused.add(action);
              else {
                localUndo.push(() => {
                  if (getDailyFocus(liveTodayIso).mitIds.includes(existing.id)) toggleMitTask(liveTodayIso, existing.id);
                });
              }
            } else if (!action.isMit && currentlyMit) {
              toggleMitTask(liveTodayIso, existing.id);
              localUndo.push(() => {
                if (!getDailyFocus(liveTodayIso).mitIds.includes(existing.id)) toggleMitTask(liveTodayIso, existing.id);
              });
            }
          }
          if (action.isEvening !== null) {
            const currentlyEvening = getDailyFocus(liveTodayIso).eveningIds.includes(existing.id);
            if (action.isEvening !== currentlyEvening) {
              toggleEveningTask(liveTodayIso, existing.id);
              localUndo.push(() => {
                if (getDailyFocus(liveTodayIso).eveningIds.includes(existing.id) !== currentlyEvening) {
                  toggleEveningTask(liveTodayIso, existing.id);
                }
              });
            }
          }
          if (action.taskAfter !== null) {
            const prevLink = taskLinks.get()[existing.id];
            if (action.taskAfter === 'none') {
              if (prevLink) {
                setTaskLink(existing.id, undefined);
                localUndo.push(() => setTaskLink(existing.id, prevLink));
              }
            } else {
              const resolvedTaskAfter: TaskLink = action.taskAfter.kind === 'habit'
                ? { kind: 'habit', id: resolveActiveHabitId(action.taskAfter.id) }
                : action.taskAfter;
              if (resolvedTaskAfter.kind !== 'task' || canFollowTask(existing.id, resolvedTaskAfter.id, taskLinks.get())) {
                setTaskLink(existing.id, resolvedTaskAfter);
                localUndo.push(() => setTaskLink(existing.id, prevLink));
              }
            }
          }
          if (action.reminderMinutes !== null) {
            const prevReminder = overridesRef.current.tasks[existing.id] ?? null;
            setTaskReminder(existing.id, action.reminderMinutes);
            localUndo.push(() => setTaskReminder(existing.id, prevReminder));
          }
          if (localUndo.length > 0) {
            undoSteps.push(() => localUndo.forEach((step) => step()));
            appliedCount += 1;
          }
        } else if (action.kind === 'complete_task' && action.taskId) {
          const existing = liveTaskById.get(action.taskId);
          if (!existing || completedInBatch.has(existing.id)) continue;
          if (singleFlowAction) {
            const appliedLine = [COMMAND_KIND_LABEL[action.kind], summary.title, summary.detail].filter(Boolean).join(' · ');
            taskFlow.complete(existing, {
              onUndo: () => tell('실행을 취소했어요.\n' + appliedLine, 'undone'),
            });
            completedInBatch.add(existing.id);
            flowHandledToast = true;
            appliedCount += 1;
          } else {
            const openSnapshot = queryClient.getQueryData<Task[]>(keys.tasks) ?? liveOpen;
            const completedSnapshot = queryClient.getQueryData<Task[]>(keys.completedTasks) ?? liveCompleted;
            const plan = completionPlan([existing], openSnapshot, completedSnapshot);
            const toComplete = plan.complete.filter((item) => !completedInBatch.has(item.id));
            if (!toComplete.length) continue;
            const nextById = new Map(toComplete.map((item) => [item.id, nextDueAfterComplete(item)]));
            for (const item of toComplete) {
              completedInBatch.add(item.id);
              taskActions.complete(item);
            }
            for (const child of plan.reopen) taskActions.reopen(child);
            undoSteps.push(() => {
              for (const item of toComplete) taskFlow.uncomplete(item, item.due_at, nextById.get(item.id));
              for (const child of plan.reopen) taskActions.complete(child);
            });
            appliedCount += 1;
          }
        } else if (action.kind === 'reopen_task' && action.taskId) {
          const existing = liveCompletedById.get(action.taskId);
          if (!existing) continue;
          taskActions.reopen(existing);
          undoSteps.push(() => taskActions.complete({ ...existing, completed_at: null }, existing.completed_at));
          appliedCount += 1;
        } else if (action.kind === 'skip_task_occurrence' && action.taskId) {
          const existing = liveTaskById.get(action.taskId);
          if (!existing || !existing.recurrence_rule || !existing.due_at) continue;
          let nextDueAt: string;
          try {
            const anchorAt = existing.recurrence_anchor_at ?? existing.due_at;
            const mode = existing.recurrence_mode ?? 'schedule';
            const floor = occurrenceFloor(existing, Temporal.Now.instant());
            nextDueAt = nextOccurrence(
              existing.recurrence_rule,
              existing.timezone,
              anchorAt,
              floor,
              existing.all_day,
              existing.recurrence_local_time,
              mode,
            );
          } catch {
            continue;
          }
          const prevDueAt = existing.due_at;
          taskActions.update(existing.id, {
            due_at: nextDueAt,
            expected_due_at: prevDueAt,
            preserve_recurrence: true,
          });
          undoSteps.push(() => {
            const current = queryClient.getQueryData<Task[]>(keys.tasks)?.find((item) => item.id === existing.id);
            taskActions.update(existing.id, {
              due_at: prevDueAt,
              expected_due_at: current?.due_at ?? nextDueAt,
              preserve_recurrence: true,
            });
          });
          appliedCount += 1;
        } else if (action.kind === 'promote_subtask' && action.taskId) {
          // What this answer changed before reaches the lists a tick later, and the copies carry it on.
          await new Promise((done) => setTimeout(done, 0));
          const existing = queryClient.getQueryData<Task[]>(keys.tasks)?.find((item) => item.id === action.taskId && !item.completed_at);
          if (!existing || !existing.parent_task_id || deletedInBatch.has(existing.id)) continue;
          const openSnapshot = copySources() ?? [];
          const completedSnapshot = queryClient.getQueryData<Task[]>(keys.completedTasks) ?? liveCompleted;
          const tagNow = new Map(visibleTags(queryClient.getQueryData<Tag[]>(keys.tags) ?? []).map((tag) => [tag.id, tag.name]));
          const tagLinks = queryClient.getQueryData<TaskTag[]>(keys.taskTags) ?? [];
          const tagsOf = (id: string) => tagLinks.flatMap((link) => (link.task_id === id ? tagNow.get(link.tag_id) ?? [] : []));
          const { tasks: remindersNow } = await loadReminderOverrides();
          const owner = openSnapshot.find((item) => item.id === existing.parent_task_id)
            ?? completedSnapshot.find((item) => item.id === existing.parent_task_id);
          const input = promotedSubtaskInput(existing, owner, rootSiblingsIn(openSnapshot, owner?.project_id ?? null));
          const kindOf = kindReader([existing], 'open');
          if (!kindOf) continue;
          const copyId = taskActions.create({
            input, taskKind: kindOf(existing.id), tagNames: tagsOf(existing.id), copyOf: existing.id, notesOf: existing.id,
          });

          const idMap = new Map<string, string>([[existing.id, copyId]]);
          const cloneDescendants = (oldParentId: string, newParentId: string) => {
            const directChildren = openSnapshot
              .filter((item) => item.parent_task_id === oldParentId)
              .sort((a, b) => a.position - b.position);
            for (const child of directChildren) {
              const clonedChildId = taskActions.create({
                input: {
                  title: child.title,
                  notes: child.notes,
                  priority: child.priority,
                  timezone: child.timezone,
                  position: child.position,
                  parent_task_id: newParentId,
                  ...(child.due_at ? { due_at: child.due_at, all_day: child.all_day } : {}),
                  ...(child.recurrence_rule ? { recurrence_rule: child.recurrence_rule, recurrence_mode: child.recurrence_mode } : {}),
                  ...(child.recurrence_local_time ? { recurrence_local_time: child.recurrence_local_time } : {}),
                  ...(child.duration_minutes ? { duration_minutes: child.duration_minutes } : {}),
                },
                taskKind: kindOf(child.id), tagNames: tagsOf(child.id), copyOf: existing.id, notesOf: child.id,
              });
              idMap.set(child.id, clonedChildId);
              cloneDescendants(child.id, clonedChildId);
            }
          };
          cloneDescendants(existing.id, copyId);
          copyTaskApps(idMap);

          const copiedReminders: string[] = [];
          for (const [oldId, newId] of idMap.entries()) {
            const ownReminder = remindersNow[oldId];
            if (ownReminder !== undefined) {
              setTaskReminder(newId, ownReminder);
              copiedReminders.push(newId);
            }
          }

          const prevLinksSnapshot = taskLinks.get();
          const migratedIncomingOwners: { ownerId: string; prev: TaskLink }[] = [];
          const migratedOutgoingNewIds: string[] = [];
          taskLinks.set((previous) => {
            let changed = false;
            const next: Record<string, TaskLink> = { ...previous };
            for (const [oldId, newId] of idMap.entries()) {
              const outgoing = previous[oldId];
              if (outgoing) {
                next[newId] = outgoing.kind === 'task' && idMap.has(outgoing.id)
                  ? { kind: 'task', id: idMap.get(outgoing.id)! }
                  : outgoing;
                migratedOutgoingNewIds.push(newId);
                changed = true;
              }
            }
            for (const [ownerId, link] of Object.entries(previous)) {
              if (idMap.has(ownerId)) continue;
              if (link.kind === 'task' && idMap.has(link.id)) {
                migratedIncomingOwners.push({ ownerId, prev: link });
                next[ownerId] = { kind: 'task', id: idMap.get(link.id)! };
                changed = true;
              }
            }
            return changed ? next : previous;
          });

          const hidden = [...openFamily(existing.id)];
          hidden.forEach((id) => deletedInBatch.add(id));
          hideTasks(hidden);
          const pendingDelete = deferDelete([existing.id], taskActions.remove);

          undoSteps.push(() => {
            pendingDelete.undo();
            unhideTasks(hidden);
            taskActions.remove(copyId);
            for (const newId of copiedReminders) setTaskReminder(newId, null);
            if (migratedOutgoingNewIds.length > 0 || migratedIncomingOwners.length > 0) {
              taskLinks.set((current) => {
                const restored = { ...current };
                for (const newId of migratedOutgoingNewIds) delete restored[newId];
                for (const { ownerId, prev } of migratedIncomingOwners) restored[ownerId] = prev;
                for (const oldId of idMap.keys()) {
                  if (prevLinksSnapshot[oldId]) restored[oldId] = prevLinksSnapshot[oldId];
                }
                return restored;
              });
            }
          });
          dismissSteps.push(() => {
            pendingDelete.commit();
          });
          appliedCount += 1;
        } else if (action.kind === 'reschedule_overdue') {
          const overdue = liveOpen.filter((task) => dueBucket(task, livePrefs.dayStartHour) === 'overdue');
          if (!overdue.length) continue;
          const undoMove = taskFlow.moveOverdueToday(overdue);
          undoSteps.push(undoMove);
          appliedCount += 1;
        } else if (action.kind === 'delete_task' && action.taskId) {
          const openTarget = liveTaskById.get(action.taskId);
          const completedTarget = !openTarget ? liveCompletedById.get(action.taskId) : undefined;
          if (!openTarget && !completedTarget) continue;
          if (completedTarget) {
            if (deletedInBatch.has(completedTarget.id)) continue;
            deletedInBatch.add(completedTarget.id);
            taskActions.remove(completedTarget.id);
            allUndoable = false;
            hadPermanentDelete = true;
            appliedCount += 1;
          } else if (openTarget) {
            if (deletedInBatch.has(openTarget.id)) continue;
            if (singleFlowAction) {
              taskFlow.remove(openTarget);
              deletedInBatch.add(openTarget.id);
              flowHandledToast = true;
              appliedCount += 1;
            } else {
              const ids = [...openFamily(openTarget.id)].filter((id) => !deletedInBatch.has(id));
              if (!ids.length) continue;
              ids.forEach((id) => deletedInBatch.add(id));
              const deletedSet = new Set(ids);
              hideTasks(ids);
              const pendingDelete = deferDelete([openTarget.id], taskActions.remove);
              undoSteps.push(() => {
                pendingDelete.undo();
                unhideTasks(ids);
              });
              dismissSteps.push(() => {
                pendingDelete.commit();
                taskLinks.set((previous) => {
                  let changed = false;
                  const next: Record<string, TaskLink> = {};
                  for (const [ownerId, link] of Object.entries(previous)) {
                    if (deletedSet.has(ownerId) || (link.kind === 'task' && deletedSet.has(link.id))) {
                      changed = true;
                      continue;
                    }
                    next[ownerId] = link;
                  }
                  return changed ? next : previous;
                });
                for (const id of ids) setTaskReminder(id, null);
              });
              appliedCount += 1;
            }
          }
        } else if (action.kind === 'add_habit' && action.title) {
          const cadence = action.habitCadence ?? 'daily';
          const maxTarget = cadence === 'weekly' ? 7 : 20;
          const target = Math.max(1, Math.min(maxTarget, action.habitTarget ?? 1));
          const habitId = habitActions.create({
            name: action.title,
            cadence,
            target_count: target,
            timezone: zone,
          });
          madeIds.set(action, habitId);
          createdHabitsByTitle.set(normalizeNameKey(action.title), habitId);
          batchKnownHabitIds.add(habitId);
          liveHabitById.set(habitId, {
            id: habitId,
            user_id: '',
            created_at: new Date().toISOString(),
            name: action.title,
            cadence,
            target_count: target,
            timezone: zone,
            start_date: liveTodayIso,
            archived_at: null,
          });

          const liveMeta = getHabitMetaMap();
          const metaPatch: Partial<HabitMeta> = {};
          if (action.habitAfter === WAKE) {
            metaPatch.after = WAKE;
            metaPatch.timeOfDay = 'morning';
          } else if (action.habitAfter?.startsWith('new:')) {
            const targetTitle = action.habitAfter.slice(4);
            const chainedId = createdHabitsByTitle.get(normalizeNameKey(targetTitle));
            if (chainedId && chainedId !== habitId) {
              metaPatch.after = chainedId;
              metaPatch.timeOfDay = habitTimeGroup(chainedId, (id) => getHabitMetaMap()[id], batchKnownHabitIds);
            }
          } else if (action.habitAfter && action.habitAfter !== 'none') {
            const resolvedAfter = resolveActiveHabitId(action.habitAfter);
            if (batchKnownHabitIds.has(resolvedAfter)) {
              metaPatch.after = resolvedAfter;
              metaPatch.timeOfDay = habitTimeGroup(resolvedAfter, (id) => liveMeta[id], batchKnownHabitIds);
            }
          } else if (action.habitTimeOfDay) {
            metaPatch.timeOfDay = action.habitTimeOfDay;
          }
          if (action.habitDays && action.habitDays !== 'all') {
            const dt = dayTypes.get();
            const activeIds = allDayKinds(dt.custom, dt.hiddenBuiltins).map((item) => item.id);
            const normalizedDays = normalizeHabitDays(action.habitDays, activeIds);
            if (normalizedDays) metaPatch.days = normalizedDays;
          }
          if (action.priority !== null) metaPatch.priority = action.priority;
          if (Array.isArray(action.habitWeekdays)) {
            const normalized = normalizeWeekdays(action.habitWeekdays);
            if (normalized) metaPatch.weekdays = normalized;
          }
          if (action.habitPomodoro && action.habitPomodoro !== 'clear') {
            metaPatch.pomodoro = action.habitPomodoro.subjects && action.habitPomodoro.subjects.length >= 2
              ? {
                ...action.habitPomodoro,
                subjects: enrichPomodoroSubjects(action.habitPomodoro.subjects, liveHabitById.values(), liveMeta),
              }
              : action.habitPomodoro;
          } else if (typeof action.habitMinutes === 'number') {
            metaPatch.minutes = action.habitMinutes;
          }
          if (action.habitApp && action.habitApp !== 'clear') {
            const resolvedApp = resolveHabitApp(action.habitApp);
            metaPatch.app = resolvedApp.app;
            metaPatch.appLabel = resolvedApp.appLabel;
          }
          if (action.habitEmoji && action.habitEmoji !== 'clear') metaPatch.emoji = action.habitEmoji;
          if (action.habitQuote && action.habitQuote !== 'clear') metaPatch.quote = action.habitQuote;
          if (Object.keys(metaPatch).length > 0) setHabitMeta(habitId, metaPatch);
          if (action.habitReminderTime && action.habitReminderTime !== 'off') {
            saveHabitReminder(habitId, action.habitReminderTime);
          }
          undoSteps.push(() => {
            habitActions.remove(habitId);
            deleteHabitMeta(habitId);
            saveHabitReminder(habitId, null);
          });
          appliedCount += 1;
        } else if (action.kind === 'update_habit' && action.habitId) {
          const initialHabitId = resolveActiveHabitId(action.habitId);
          const existing = liveHabitById.get(initialHabitId);
          if (!existing) continue;

          let targetId = existing.id;
          let didMigrateGoal = false;
          if (action.habitCadence !== null || action.habitTarget !== null) {
            const nextCadence = action.habitCadence ?? existing.cadence;
            const nextTarget = clampTargetForCadence(nextCadence, action.habitTarget ?? existing.target_count);
            if (nextCadence !== existing.cadence || nextTarget !== existing.target_count) {
              try {
                const migration = await changeHabitGoal(existing, { cadence: nextCadence, target_count: nextTarget });
                if (migration.migrated) {
                  didMigrateGoal = true;
                  targetId = migration.id;
                  migratedHabitIds.set(existing.id, migration.id);
                  liveHabitById.delete(existing.id);
                  liveHabitById.set(migration.id, {
                    ...existing,
                    id: migration.id,
                    cadence: nextCadence,
                    target_count: nextTarget,
                  });
                  batchKnownHabitIds.delete(existing.id);
                  batchKnownHabitIds.add(migration.id);
                  allUndoable = false;
                }
              } catch {
                // Nothing of it is applied, so the rest of this change cannot pass for the whole. It stays in the proposal.
                goalFailure = `‘${existing.name}’ 목표를 바꾸지 못했어요.`;
                unwritten.push(action);
                staleCount += 1;
                continue;
              }
            }
          }

          const liveMeta = getHabitMetaMap();
          const prevName = existing.name;
          const prevRawMeta = liveMeta[targetId];
          const prevMeta: HabitMeta | undefined = prevRawMeta
            ? { ...prevRawMeta, ...(Array.isArray(prevRawMeta.days) ? { days: [...prevRawMeta.days] } : {}) }
            : undefined;
          const prevReminder = overridesRef.current.habits[targetId] ?? overridesRef.current.habits[existing.id] ?? null;
          const localUndo: (() => void)[] = [];

          if (action.title !== null && action.title !== existing.name) {
            habitActions.rename(targetId, action.title);
            const current = liveHabitById.get(targetId);
            if (current) liveHabitById.set(targetId, { ...current, name: action.title });
            localUndo.push(() => habitActions.rename(targetId, prevName));
          }

          const metaPatch: Partial<HabitMeta> = {};
          let hasMetaChange = false;
          if (action.habitAfter === 'none') {
            metaPatch.after = undefined;
            if (action.habitTimeOfDay) metaPatch.timeOfDay = action.habitTimeOfDay;
            hasMetaChange = true;
          } else if (action.habitAfter === WAKE) {
            metaPatch.after = WAKE;
            metaPatch.timeOfDay = 'morning';
            hasMetaChange = true;
          } else if (action.habitAfter?.startsWith('new:')) {
            const chainedId = createdHabitsByTitle.get(normalizeNameKey(action.habitAfter.slice(4)));
            if (chainedId && canFollow(targetId, chainedId, getHabitMetaMap())) {
              metaPatch.after = chainedId;
              metaPatch.timeOfDay = habitTimeGroup(chainedId, (id) => getHabitMetaMap()[id], batchKnownHabitIds);
              hasMetaChange = true;
            }
          } else if (action.habitAfter !== null) {
            const resolvedAfter = resolveActiveHabitId(action.habitAfter);
            if (batchKnownHabitIds.has(resolvedAfter) && canFollow(targetId, resolvedAfter, liveMeta)) {
              metaPatch.after = resolvedAfter;
              metaPatch.timeOfDay = habitTimeGroup(resolvedAfter, (id) => liveMeta[id], batchKnownHabitIds);
              hasMetaChange = true;
            }
          } else if (action.habitTimeOfDay !== null) {
            metaPatch.timeOfDay = action.habitTimeOfDay;
            if (prevMeta?.after) metaPatch.after = undefined;
            hasMetaChange = true;
          }

          if (action.habitDays === 'all') {
            metaPatch.days = undefined;
            hasMetaChange = true;
          } else if (action.habitDays) {
            const dt = dayTypes.get();
            const activeIds = allDayKinds(dt.custom, dt.hiddenBuiltins).map((item) => item.id);
            const validDays = habitDaysList(action.habitDays).filter((id) => activeIds.includes(id));
            if (validDays.length > 0) {
              metaPatch.days = normalizeHabitDays(validDays, activeIds);
              hasMetaChange = true;
            }
          }

          if (action.priority !== null) {
            metaPatch.priority = action.priority;
            hasMetaChange = true;
          }
          if (action.habitWeekdays === 'clear') {
            metaPatch.weekdays = undefined;
            hasMetaChange = true;
          } else if (Array.isArray(action.habitWeekdays)) {
            metaPatch.weekdays = normalizeWeekdays(action.habitWeekdays);
            hasMetaChange = true;
          }

          if (action.habitPomodoro === 'clear') {
            metaPatch.pomodoro = undefined;
            hasMetaChange = true;
          } else if (action.habitPomodoro || Array.isArray(action.habitPomodoroSubjects)
            || (action.habitPomodoroSubjects === 'clear' && prevMeta?.pomodoro?.subjects)) {
            metaPatch.pomodoro = nextPomodoro(prevMeta?.pomodoro, action.habitPomodoro, Array.isArray(action.habitPomodoroSubjects)
              ? enrichPomodoroSubjects(action.habitPomodoroSubjects, liveHabitById.values(), liveMeta, prevMeta?.pomodoro?.subjects)
              : action.habitPomodoroSubjects);
            metaPatch.minutes = undefined;
            hasMetaChange = true;
          }

          if (action.habitMinutes === 'clear') {
            metaPatch.minutes = undefined;
            hasMetaChange = true;
          } else if (typeof action.habitMinutes === 'number') {
            metaPatch.minutes = action.habitMinutes;
            if (action.habitPomodoro === null && !Array.isArray(action.habitPomodoroSubjects)) metaPatch.pomodoro = undefined;
            hasMetaChange = true;
          }

          if (action.habitApp === 'clear') {
            metaPatch.app = undefined;
            metaPatch.appLabel = undefined;
            hasMetaChange = true;
          } else if (action.habitApp !== null) {
            const resolvedApp = resolveHabitApp(action.habitApp);
            metaPatch.app = resolvedApp.app;
            metaPatch.appLabel = resolvedApp.appLabel;
            hasMetaChange = true;
          }

          if (action.habitEmoji === 'clear') {
            metaPatch.emoji = undefined;
            hasMetaChange = true;
          } else if (action.habitEmoji !== null) {
            metaPatch.emoji = action.habitEmoji;
            hasMetaChange = true;
          }

          if (action.habitQuote === 'clear') {
            metaPatch.quote = undefined;
            hasMetaChange = true;
          } else if (action.habitQuote !== null) {
            metaPatch.quote = action.habitQuote;
            hasMetaChange = true;
          }

          if (hasMetaChange) {
            const revertPatch: Partial<HabitMeta> = {};
            for (const key of Object.keys(metaPatch) as (keyof HabitMeta)[]) {
              (revertPatch as Record<string, unknown>)[key] = prevMeta?.[key];
            }
            setHabitMeta(targetId, metaPatch);
            localUndo.push(() => {
              if (prevMeta) setHabitMeta(targetId, revertPatch);
              else deleteHabitMeta(targetId);
            });
          }

          if (action.habitReminderTime !== null) {
            saveHabitReminder(targetId, action.habitReminderTime === 'off' ? null : action.habitReminderTime);
            localUndo.push(() => saveHabitReminder(targetId, prevReminder));
          }

          if (didMigrateGoal || localUndo.length > 0) {
            if (!didMigrateGoal && localUndo.length > 0) {
              undoSteps.push(() => localUndo.forEach((step) => step()));
            }
            appliedCount += 1;
          }
        } else if (action.kind === 'log_habit' && action.habitId && action.habitLogStatus) {
          const existing = liveHabitById.get(resolveActiveHabitId(action.habitId));
          if (!existing) continue;
          const logDate = action.date && action.date !== 'clear' ? action.date : liveTodayIso;
          const history = requireHabitHistory(existing.id, logDate);
          if (!history) continue;
          const prevLog = history.find(log => log.log_date === logDate);
          let nextStatus: HabitLogStatus | null = null;
          let nextCount = 0;
          if (action.habitLogStatus === 'completed') {
            nextStatus = 'completed';
            nextCount = action.habitLogCount ?? (existing.cadence === 'daily' ? existing.target_count : 1);
          } else if (action.habitLogStatus === 'skipped' || action.habitLogStatus === 'frozen') {
            nextStatus = action.habitLogStatus;
            nextCount = 0;
          }
          habitActions.setLog({ habitId: existing.id, date: logDate, status: nextStatus, count: nextCount }, false);
          undoSteps.push(() => {
            habitActions.setLog({
              habitId: existing.id,
              date: logDate,
              status: prevLog?.status ?? null,
              count: prevLog?.count ?? 0,
            }, false);
          });
          appliedCount += 1;
        } else if (action.kind === 'archive_habit' && action.habitId) {
          const existing = liveHabitById.get(resolveActiveHabitId(action.habitId));
          if (!existing || existing.archived_at) continue;
          const unarchive = habitActions.archive(existing.id);
          undoSteps.push(() => {
            const currentHabits = queryClient.getQueryData<Habit[]>(keys.habits) ?? liveHabits;
            const liveIds = new Set(currentHabits.filter((h) => !h.archived_at).map((h) => h.id));
            relinkUnarchivedHabit(existing.id, liveIds);
            unarchive();
          });
          appliedCount += 1;
        } else if (action.kind === 'unarchive_habit' && action.habitId) {
          const existing = liveHabitById.get(resolveActiveHabitId(action.habitId));
          if (!existing || !existing.archived_at) continue;
          const liveIds = new Set(liveHabits.filter((h) => !h.archived_at).map((h) => h.id));
          relinkUnarchivedHabit(existing.id, liveIds);
          habitActions.unarchive(existing.id);
          undoSteps.push(() => habitActions.archive(existing.id));
          appliedCount += 1;
        } else if (action.kind === 'delete_habit' && action.habitId) {
          // Read again: earlier steps of this run may have waited for the server. Only the very habit that was agreed to,
          // never one that has taken its place.
          const existing = queryClient.getQueryData<Habit[]>(keys.habits)?.find((habit) => habit.id === action.habitId);
          // Gone, or restored or archived since it was proposed: no longer what was agreed to.
          if (!existing || (action.habitArchivedAt !== undefined && !sameInstant(action.habitArchivedAt, existing.archived_at))) {
            staleCount += 1;
            continue;
          }
          habitActions.remove(existing.id);
          allUndoable = false;
          hadPermanentDelete = true;
          appliedCount += 1;
        } else if (action.kind === 'set_habit_reminder' && action.habitId && action.habitReminderTime) {
          const existing = liveHabitById.get(resolveActiveHabitId(action.habitId));
          if (!existing) continue;
          const prevTime = overridesRef.current.habits[existing.id] ?? null;
          saveHabitReminder(existing.id, action.habitReminderTime === 'off' ? null : action.habitReminderTime);
          undoSteps.push(() => saveHabitReminder(existing.id, prevTime));
          appliedCount += 1;
        } else if (action.kind === 'set_day_kind' && action.dayKind) {
          const dt = dayTypes.get();
          if (action.dayKind !== 'default' && !isDayKind(action.dayKind, dt.custom, dt.hiddenBuiltins)) continue;
          const targetDate = action.date && action.date !== 'clear' ? action.date : liveTodayIso;
          const prevOverride = dt.kinds[targetDate] ?? null;
          setDayKind(targetDate, action.dayKind === 'default' ? null : action.dayKind);
          undoSteps.push(() => setDayKind(targetDate, prevOverride));
          appliedCount += 1;
        } else if (
          action.kind === 'set_weekday_kind'
          && action.dayKind
          && action.dayKind !== 'default'
          && isDayKind(action.dayKind, dayTypes.get().custom, dayTypes.get().hiddenBuiltins)
          && action.dayWeekdays?.length
        ) {
          const prevState = dayTypes.get();
          for (const wd of action.dayWeekdays) setWeekdayKind(wd, action.dayKind);
          const nextState = dayTypes.get();
          undoSteps.push(() => takeBackIn(dayTypes, (now) => takeBackWeek(now, prevState, nextState)));
          appliedCount += 1;
        } else if (action.kind === 'update_setting' && action.settingKey && action.settingValue !== null) {
          const key = action.settingKey;
          const val = action.settingValue;
          const applyPersonalField = <K extends keyof PersonalPrefs>(field: K, nextValue: PersonalPrefs[K]) => {
            const prevPersonal = getPersonalPrefs();
            const prevValue = prevPersonal[field];
            setPersonalPrefs({ [field]: nextValue } as Partial<PersonalPrefs>);
            undoSteps.push(() => setPersonalPrefs({ [field]: prevValue } as Partial<PersonalPrefs>));
          };

          let settingApplied = true;
          if (isViewSetting(key)) {
            const [preference] = PLAIN_SETTINGS[key];
            const prevVal = viewSettings(getPreference)[key];
            void writePreference(preference, val).catch(() => {});
            undoSteps.push(() => { void writePreference(preference, prevVal).catch(() => {}); });
          } else switch (key) {
            case 'new_task_date': {
              const prevVal = queryClient.getQueryData<User>(keys.me)?.new_task_date === 'none' ? 'none' : 'today';
              try {
                await saveNewTaskDate(val as NewTaskDate);
                undoSteps.push(() => saveNewTaskDate(prevVal));
              } catch {
                settingApplied = false;
                unwritten.push(action);
                staleCount += 1;
              }
              break;
            }
            case 'quick_add_presets':
              applyPersonalField('quickAddPresets', presetsOf(val));
              break;
            case 'single_key_shortcuts':
              applyPersonalField('singleKeyShortcuts', val === 'true');
              break;
            case 'focus_mode': {
              const prevVal = currentFocusPrefs.mode;
              const nextVal = val as FocusMode;
              setFocusPrefs({ mode: nextVal });
              currentFocusPrefs = { ...currentFocusPrefs, mode: nextVal };
              undoSteps.push(() => setFocusPrefs({ mode: prevVal }));
              break;
            }
            case 'plan_day_window': {
              const nextWindow = windowOf(val);
              const { dayStart, dayEnd } = await readAiPrefs();
              if (nextWindow) {
                setAiPrefs(nextWindow);
                undoSteps.push(() => setAiPrefs({ dayStart, dayEnd }));
              } else {
                settingApplied = false;
              }
              break;
            }
            case 'planning_enabled':
            case 'planning_open_on_boot':
            case 'planning_quiet_until_done':
            case 'planning_cutoff_minutes': {
              if (account && claimedAccountId() === account.id) {
                try {
                  await accessPlanning(account.id, book => applyPlanningSetting(book, key, val, getPersonalPrefs().dayStartHour));
                  allUndoable = false;
                  break;
                } catch { /* Keep the preview stale if the account or logical day changed. */ }
              }
              settingApplied = false;
              staleCount += 1;
              break;
            }
            case 'theme_mode': {
              const prevMode = currentThemeMode;
              const nextMode = val as ThemeMode;
              setThemeMode(nextMode);
              currentThemeMode = nextMode;
              undoSteps.push(() => setThemeMode(prevMode));
              break;
            }
            case 'accent': {
              const prevAccent = currentThemeAccent;
              const nextAccent = val as AccentId;
              applyAccentWithWidget(nextAccent);
              currentThemeAccent = nextAccent;
              undoSteps.push(() => applyAccentWithWidget(prevAccent));
              break;
            }
            case 'completion_effect':
              applyPersonalField('completionEffect', val as PersonalPrefs['completionEffect']);
              break;
            case 'density':
              applyPersonalField('density', val as Density);
              break;
            case 'day_start_hour':
              applyPersonalField('dayStartHour', Number(val));
              break;
            case 'start_of_week':
              applyPersonalField('startOfWeek', val as StartOfWeek);
              break;
            case 'time_format':
              applyPersonalField('timeFormat', val as TimeFormat);
              break;
            case 'today_habits_position':
              applyPersonalField('todayHabitsPosition', val as TodayHabitsPosition);
              break;
            case 'today_badge_mode':
              applyPersonalField('todayBadgeMode', val as TodayBadgeMode);
              break;
            case 'startup_tab':
              applyPersonalField('startupTab', val as StartupTab);
              break;
            case 'quick_add_keep_open':
              applyPersonalField('quickAddKeepOpen', val === 'true');
              break;
            case 'quick_add_default_project': {
              const nextProjectId = val === 'clear' ? null : resolveProjectForAction(val, null);
              if (val !== 'clear' && !nextProjectId) {
                settingApplied = false;
              } else {
                applyPersonalField('quickAddDefaultProjectId', nextProjectId);
              }
              break;
            }
            case 'focus_minutes': {
              const prevVal = currentFocusPrefs.focusMinutes;
              const nextVal = Math.max(FOCUS_LIMITS.focus.min, Math.min(FOCUS_LIMITS.focus.max, Number(val)));
              setFocusPrefs({ focusMinutes: nextVal });
              currentFocusPrefs = { ...currentFocusPrefs, focusMinutes: nextVal };
              undoSteps.push(() => setFocusPrefs({ focusMinutes: prevVal }));
              break;
            }
            case 'short_break_minutes': {
              const prevVal = currentFocusPrefs.shortBreakMinutes;
              const nextVal = Math.max(FOCUS_LIMITS.shortBreak.min, Math.min(FOCUS_LIMITS.shortBreak.max, Number(val)));
              setFocusPrefs({ shortBreakMinutes: nextVal });
              currentFocusPrefs = { ...currentFocusPrefs, shortBreakMinutes: nextVal };
              undoSteps.push(() => setFocusPrefs({ shortBreakMinutes: prevVal }));
              break;
            }
            case 'long_break_minutes': {
              const prevVal = currentFocusPrefs.longBreakMinutes;
              const nextVal = Math.max(FOCUS_LIMITS.longBreak.min, Math.min(FOCUS_LIMITS.longBreak.max, Number(val)));
              setFocusPrefs({ longBreakMinutes: nextVal });
              currentFocusPrefs = { ...currentFocusPrefs, longBreakMinutes: nextVal };
              undoSteps.push(() => setFocusPrefs({ longBreakMinutes: prevVal }));
              break;
            }
            case 'rounds_before_long_break': {
              const prevVal = currentFocusPrefs.roundsBeforeLongBreak;
              const nextVal = Math.max(FOCUS_LIMITS.rounds.min, Math.min(FOCUS_LIMITS.rounds.max, Number(val)));
              setFocusPrefs({ roundsBeforeLongBreak: nextVal });
              currentFocusPrefs = { ...currentFocusPrefs, roundsBeforeLongBreak: nextVal };
              undoSteps.push(() => setFocusPrefs({ roundsBeforeLongBreak: prevVal }));
              break;
            }
            case 'timer_minutes': {
              const prevVal = currentFocusPrefs.timerMinutes;
              const nextVal = Math.max(FOCUS_LIMITS.focus.min, Math.min(FOCUS_LIMITS.focus.max, Number(val)));
              setFocusPrefs({ timerMinutes: nextVal });
              currentFocusPrefs = { ...currentFocusPrefs, timerMinutes: nextVal };
              undoSteps.push(() => setFocusPrefs({ timerMinutes: prevVal }));
              break;
            }
            case 'auto_next_focus': {
              const prevVal = currentFocusPrefs.autoNextFocus;
              const nextVal = val === 'true';
              setFocusPrefs({ autoNextFocus: nextVal });
              currentFocusPrefs = { ...currentFocusPrefs, autoNextFocus: nextVal };
              undoSteps.push(() => setFocusPrefs({ autoNextFocus: prevVal }));
              break;
            }
            case 'focus_daily_goal_minutes':
              applyPersonalField('focusDailyGoalMinutes', Number(val));
              break;
            case 'focus_keep_awake':
              applyPersonalField('focusKeepAwake', val === 'true');
              break;
            case 'focus_quiet':
              applyPersonalField('focusQuiet', val as FocusQuiet);
              break;
            case 'focus_quiet_breaks':
              applyPersonalField('focusQuietBreaks', val === 'true');
              break;
            case 'focus_quiet_until_routines_done':
              applyPersonalField('focusQuietUntilRoutinesDone', val === 'true');
              break;
            case 'focus_block_until_routines_done':
              applyPersonalField('focusBlockUntilRoutinesDone', val === 'true');
              break;
            case 'focus_sound':
              applyPersonalField('focusSound', val as FocusSound);
              break;
            case 'focus_overlay':
              applyPersonalField('focusOverlay', val === 'true');
              break;
            case 'reminders_enabled': {
              const prevVal = currentReminderSettings.enabled;
              const nextVal = val === 'true';
              setReminderSettings({ enabled: nextVal });
              if (nextVal) void requestReminderPermission(true);
              currentReminderSettings = { ...currentReminderSettings, enabled: nextVal };
              undoSteps.push(() => setReminderSettings({ enabled: prevVal }));
              break;
            }
            case 'reminders_lead_minutes': {
              const prevVal = currentReminderSettings.leadMinutes;
              const nextVal = Number(val) as ReminderSettings['leadMinutes'];
              setReminderSettings({ leadMinutes: nextVal });
              currentReminderSettings = { ...currentReminderSettings, leadMinutes: nextVal };
              undoSteps.push(() => setReminderSettings({ leadMinutes: prevVal }));
              break;
            }
            case 'reminders_all_day_hour': {
              const prevVal = currentReminderSettings.allDayHour;
              const nextVal = val === 'clear' ? null : Number(val);
              setReminderSettings({ allDayHour: nextVal });
              currentReminderSettings = { ...currentReminderSettings, allDayHour: nextVal };
              undoSteps.push(() => setReminderSettings({ allDayHour: prevVal }));
              break;
            }
            case 'reminders_briefing_hour': {
              const prevVal = currentReminderSettings.briefingHour ?? null;
              const nextVal = val === 'clear' ? null : Number(val);
              setReminderSettings({ briefingHour: nextVal });
              currentReminderSettings = { ...currentReminderSettings, briefingHour: nextVal };
              undoSteps.push(() => setReminderSettings({ briefingHour: prevVal }));
              break;
            }
            case 'haptics_enabled': {
              const prevVal = currentHaptics;
              const nextVal = val === 'true';
              setHapticsEnabled(nextVal);
              currentHaptics = nextVal;
              undoSteps.push(() => setHapticsEnabled(prevVal));
              break;
            }
            case 'swipe_left':
              applyPersonalField('swipeLeft', val as SwipeAction);
              break;
            case 'swipe_right_primary': {
              const prevPersonal = getPersonalPrefs();
              setPersonalPrefs({ swipeRightPrimary: val as SwipeAction });
              undoSteps.push(() => setPersonalPrefs({
                swipeRightPrimary: prevPersonal.swipeRightPrimary,
                swipeRightSecondary: prevPersonal.swipeRightSecondary,
              }));
              break;
            }
            case 'swipe_right_secondary': {
              const prevPersonal = getPersonalPrefs();
              setPersonalPrefs({ swipeRightSecondary: val as SwipeRightSecondary });
              undoSteps.push(() => setPersonalPrefs({
                swipeRightPrimary: prevPersonal.swipeRightPrimary,
                swipeRightSecondary: prevPersonal.swipeRightSecondary,
              }));
              break;
            }
            case 'ai_auto_reset_days': {
              const prevDays = askChat.get().autoResetDays;
              const nextDays = Number(val) as AutoResetDays;
              setAutoResetDays(nextDays);
              undoSteps.push(() => setAutoResetDays(prevDays));
              break;
            }
            default: {
              const exhaustive: never = key;
              settingApplied = Boolean(exhaustive);
              break;
            }
          }
          if (settingApplied) appliedCount += 1;
        } else if (action.kind === 'add_rotation' && action.rotationName && action.rotationSubjects && action.rotationSubjects.length >= 2) {
          const enrichedItems = enrichPomodoroSubjects(action.rotationSubjects, liveHabitById.values(), getHabitMetaMap());
          const repeatMode = action.rotationRepeatMode ?? 'loop';
          const created = addRotationGroup({
            name: action.rotationName,
            items: enrichedItems,
            focus: action.rotationFocus ?? 25,
            rest: action.rotationRest ?? 5,
            repeatMode,
            ...(repeatMode === 'cycles' ? { cycles: action.rotationCycles ?? 1 } : {}),
          });
          if (created) {
            undoSteps.push(() => removeRotationGroup(created.id));
            appliedCount += 1;
          }
        } else if (action.kind === 'update_rotation' && action.rotationId) {
          const prevGroup = pomodoroRotations.get().find((group) => group.id === action.rotationId);
          if (!prevGroup) continue;
          const nextRepeatMode = action.rotationRepeatMode ?? (action.rotationCycles !== null ? 'cycles' : prevGroup.repeatMode);
          const nextItems = action.rotationSubjects
            ? enrichPomodoroSubjects(action.rotationSubjects, liveHabitById.values(), getHabitMetaMap(), prevGroup.items)
            : prevGroup.items;
          const updated = updateRotationGroup(prevGroup.id, {
            name: action.rotationName ?? prevGroup.name,
            items: nextItems,
            focus: action.rotationFocus ?? prevGroup.focus,
            rest: action.rotationRest ?? prevGroup.rest,
            repeatMode: nextRepeatMode,
            cycles: nextRepeatMode === 'cycles' ? (action.rotationCycles ?? prevGroup.cycles ?? 1) : undefined,
          });
          if (updated) {
            undoSteps.push(() => {
              const undone = undoRotationChange(pomodoroRotations.get(), prevGroup, updated);
              pomodoroRotations.set(undone.groups);
              return undone.complete;
            });
            appliedCount += 1;
          }
        } else if (action.kind === 'delete_rotation' && action.rotationId) {
          const prevGroup = pomodoroRotations.get().find((group) => group.id === action.rotationId);
          if (!prevGroup) continue;
          const index = pomodoroRotations.get().indexOf(prevGroup);
          removeRotationGroup(prevGroup.id);
          undoSteps.push(() => pomodoroRotations.set(current => restoreRotationGroup(current, prevGroup, index)));
          appliedCount += 1;
        } else if (action.kind === 'reorder_habits' && action.orderedIds.length >= 2) {
          const nextHead: string[] = [];
          const seen = new Set<string>();
          for (const rawId of action.orderedIds) {
            const activeId = resolveActiveHabitId(rawId);
            if (batchKnownHabitIds.has(activeId) && !seen.has(activeId)) {
              seen.add(activeId);
              nextHead.push(activeId);
            }
          }
          if (nextHead.length < 2) continue;
          const prevHabitOrder = [...habitOrder.get()];
          const prevTodayOrder = [...todayOrder.get()];
          const trailing = [
            ...prevHabitOrder.filter((id) => !seen.has(id) && batchKnownHabitIds.has(id)),
            ...[...batchKnownHabitIds].filter((id) => !seen.has(id) && !prevHabitOrder.includes(id)),
          ];
          const fullHabitOrder = [...nextHead, ...trailing];
          habitOrder.set(fullHabitOrder);
          todayOrder.set((order) => syncHabitsInTodayOrder(order, fullHabitOrder));
          const nextTodayOrder = [...todayOrder.get()];
          undoSteps.push(() => {
            const habitsBack = takeBackIn(habitOrder, (now) => takeBackOrder(now, prevHabitOrder, fullHabitOrder));
            return takeBackIn(todayOrder, (now) => takeBackOrder(now, prevTodayOrder, nextTodayOrder)) && habitsBack;
          });
          appliedCount += 1;
        } else if (action.kind === 'reorder_today' && action.orderedIds.length >= 2) {
          const resolvedKeys: string[] = [];
          const seen = new Set<string>();
          for (const rawKey of action.orderedIds) {
            let nextKey: string | null = null;
            if (isHabitKey(rawKey)) {
              const activeHabitId = resolveActiveHabitId(rawKey.slice(6));
              if (batchKnownHabitIds.has(activeHabitId)) nextKey = habitKey(activeHabitId);
            } else if (liveTaskById.has(rawKey)) {
              nextKey = rawKey;
            }
            if (nextKey && !seen.has(nextKey)) {
              seen.add(nextKey);
              resolvedKeys.push(nextKey);
            }
          }
          if (resolvedKeys.length < 2) continue;
          const prevTodayOrder = [...todayOrder.get()];
          const nextOrder = [...resolvedKeys, ...prevTodayOrder.filter((key) => !seen.has(key))];
          todayOrder.set(nextOrder);
          undoSteps.push(() => takeBackIn(todayOrder, (now) => takeBackOrder(now, prevTodayOrder, nextOrder)));
          appliedCount += 1;
        } else if (action.kind === 'add_diary' && action.diaryContent) {
          const targetDate = action.diaryDate ?? liveTodayIso;
          const trimmedContent = action.diaryContent.trim();
          if (!trimmedContent) continue;
          const written = writeDiary(targetDate, trimmedContent, action.diaryMode ?? 'append');
          if (!written) {
            // A sync filled the day after the check above. Its text stays in the proposal.
            unwritten.push(action);
            staleCount += 1;
            continue;
          }
          diaryKept ||= written.kept;
          undoSteps.push(written.undo);
          appliedCount += 1;
        } else if (action.kind === 'add_insight' && action.insightText) {
          const trimmedText = action.insightText.trim();
          if (!trimmedText) continue;
          const storeKind = action.insightKind === 'commitment' ? 'resolve' : 'insight';
          const created = await keepInsight(storeKind, trimmedText).catch(() => undefined);
          if (created === undefined) {
            notKept(action);
            continue;
          }
          if (created) {
            undoSteps.push(() => {
              removeInsight(created.id);
            });
            appliedCount += 1;
          }
        } else if (action.kind === 'add_free_note' && (action.noteTitle || action.noteText)) {
          try {
            if (!account || claimedAccountId() !== account.id) throw new Error('Account changed');
            undoSteps.push(await addNote(account.id, { title: action.noteTitle ?? '', text: action.noteText ?? '' }));
            appliedCount += 1;
          } catch {
            // Not stored. Its text stays in the proposal.
            unwritten.push(action);
            staleCount += 1;
            continue;
          }
        }

        if (appliedCount > countBefore) {
          appliedItems.push({ action, day: liveTodayIso, steps: undoSteps.slice(stepsBefore),
            id: madeIds.get(action) ?? (action.habitId ? resolveActiveHabitId(action.habitId) : action.taskId ?? '') });
          appliedActions.current.add(action);
          appliedCommands.push(action);
          applied.push(actionHistory(action, mitRefused.has(action) ? describeAction({ ...action, isMit: null }, describeCtx, proposal) : summary));
        }
      }

      // Every selected change that was passed over is mentioned, whatever the reason.
      staleCount = Math.max(staleCount, ordered.length - appliedCommands.length);
      const left = unwritten.length ? unwritten.map((action, key) => ({ action, key, include: true })) : null;
      if (appliedCount === 0) {
        setAskRoomDrafts(targetRoomId, left);
        if (autoChat) {
          appendChatToRoom(
            targetRoomId,
            { role: 'user', text: autoChat.userText },
            { role: 'assistant', text: autoChat.assistantReply },
          );
          return { appliedCount: 0, showedToast: false };
        }
        if (goalFailure) showToast(goalFailure, { tone: 'error' });
        else if (diskFailed) saveFailed();
        else if (mitRefused.size) showToast(MIT_FULL, { why: 'blocked' });
        else showToast(staleCount ? '항목이나 상태가 바뀌었어요. 다시 요청해 주세요.' : '적용할 수 있는 항목이 없어요.', { why: 'blocked' });
        return { appliedCount: 0, showedToast: true };
      }

      if (hadPermanentDelete) haptic.warning();
      else haptic.success();
      setAskRoomDrafts(targetRoomId, left);

      if (autoChat) {
        appendChatToRoom(
          targetRoomId,
          { role: 'user', text: autoChat.userText },
          { role: 'assistant', text: `${autoChat.assistantReply}\n\n적용했어요.\n${applied.join('\n')}`, status: 'applied' },
        );
      } else {
        tell('적용했어요.\n' + applied.join('\n'));
      }

      navigate?.();
      if (releasePending) {
        dismissSteps.forEach(step => step());
        showToast(planningCopy.planningPending, { why: 'background' });
        return { appliedCount, showedToast: true };
      }
      if (flowHandledToast) return { appliedCount, showedToast: true };

      const onlyDeletes = appliedCommands.every(isDeleteAction);
      const countMessage = staleCount ? `${appliedCount}개 적용 · 상태가 바뀐 ${staleCount}개 제외` : onlyDeletes ? `${appliedCount}개 삭제했어요.` : `${appliedCount}개 적용했어요.`;
      const madeMessage = !diaryKept ? countMessage : staleCount || onlyDeletes ? countMessage + ' ' + DIARY_KEPT : `에일리의 제안 ${appliedCount}가지를 적용했어요. ${DIARY_KEPT}`;
      const toastMessage = mitRefused.size ? madeMessage + ' ' + MIT_FULL : madeMessage;
      // While the chat is in front its newest message offers the undo, so no toast has to cover the composer.
      const undoInChat = await later.keep(targetRoomId, appliedItems.map((item, index) => ({ ...item, line: applied[index] })), {
        undoable: allUndoable, before: liveTaskById, toast: toastMessage,
        inFront: () => !navigate && !!requestScope.current && activeRoomIdRef.current === targetRoomId,
      });
      if (allUndoable && undoSteps.length > 0 && !undoInChat) {
        showToast(toastMessage, {
          actionLabel: '실행 취소',
          onAction: async () => {
            if (!await undoBatch(undoSteps)) {
              showToast(undoFailed, { tone: 'error' });
              return;
            }
            tell('실행을 취소했어요.\n' + applied.join('\n'), 'undone');
          },
          ...(dismissSteps.length > 0 ? { onDismiss: () => dismissSteps.forEach((step) => step()) } : {}),
        });
      } else {
        dismissSteps.forEach((step) => step());
        // The chat lists what was done. Not what was left out, nor once another screen covers it.
        if (staleCount || navigate || diaryKept || mitRefused.size) showToast(toastMessage, { why: 'unseen' });
        else sayDone(toastMessage);
      }
      return { appliedCount, showedToast: true };
    } finally {
      applyingRef.current = false;
    }
  };

  const requestApply = (selectedActions: CommandAction[]) => {
    if (!selectedActions.length || applyingRef.current || stillListening()) return;
    if (requiresDeleteConfirmation(selectedActions)) {
      setPendingDeleteActions(selectedActions);
      return;
    }
    void applyActions(selectedActions, { roomId });
  };

  /**
   * Sends exactly this request, out of the message box or one that waits in the room. `held` is set while neither the room
   * nor the running request has it: then it goes back to its room, however this ends.
   */
  const submit = async (request: AskRequest, fromBox: boolean, targetRoomId = roomId) => {
    if (stillListening()) return;
    // A second tap comes before the first one can be drawn.
    const free = claim(targetRoomId);
    if (!free) return;
    const release = () => {
      free();
      setSending((now) => now === targetRoomId ? '' : now);
    };
    const held = { here: false };
    const owner = claimedAccountId();
    let failed = false;
    if (fromBox) sendBoxed(targetRoomId, request);
    setSending(targetRoomId);
    try {
      await send(request, fromBox, targetRoomId, held, release);
    } catch {
      failed = true;
    } finally {
      release();
    }
    if (!held.here || owner !== claimedAccountId()) return;
    const back = getActiveRoom().id === targetRoomId && composerRef.current?.getText().trim() === '';
    leaveUnanswered(targetRoomId, request);
    if (failed) showToast(back ? '메시지를 보내지 못했어요. 입력창에 다시 넣어 뒀어요.' : '메시지를 보내지 못했어요.', { tone: 'error' });
  };

  const send = async (request: AskRequest, fromBox: boolean, targetRoomId: string, held: { here: boolean }, release: () => void) => {
    const scope = requestScope.current;
    if (!scope) return;
    const { text, previewOnly, attachment: included, shareWriting } = request;
    if (!text || getAskRoomRuntime(targetRoomId).status === 'loading') return;

    if (!typesReady || !metaReady || !allHabits) {
      showToast('습관과 하루 유형을 불러온 뒤 다시 시도해 주세요.', { why: 'blocked' });
      return;
    }
    let extra: Workspace['attachment'];
    if (included === '주간 메모' && !memoReady) {
      showToast('주간 메모를 불러온 뒤 다시 시도해 주세요.', { why: 'blocked' });
      return;
    }
    if (included) {
      if (!account || claimedAccountId() !== account.id) return;
      try { extra = await loadAttachment(account.id, included, included === programAi.area ? todayIso : origin.date ?? todayIso, startOfWeek, zone, dayStartHour, text); }
      catch { showToast('자료를 불러오지 못했어요.', { tone: 'error' }); return; }
      // Another conversation came meanwhile: neither the attachment nor the box is this one's any more.
      if (getActiveRoom().id !== targetRoomId) return;
    }
    if (scope.signal.aborted) return;
    followEnd.current = true;
    held.here = true;
    dropUnanswered(targetRoomId, request);
    if (fromBox) {
      if (stillTaken({ room: targetRoomId, text }, { room: getActiveRoom().id, text: composerRef.current?.getText() })) composerRef.current?.clear();
      choose(NO_CHOICE);
    }

    // On a cold start nothing has read these yet, and an empty 실수노트 would pass for one without a 다짐.
    insights.get();
    resolutionSelection.get();
    const [liveOverrides, liveFocusPrefs, liveReminderSettings] = await Promise.all([
      loadReminderOverrides(),
      loadFocusPrefs(),
      loadReminderSettings(),
      loadDiaryStores(),
    ]);
    if (scope.signal.aborted || getAskRoomRuntime(targetRoomId).status === 'loading') return;
    if ((included || shareWriting) && (!account || claimedAccountId() !== account.id
      || activeRoomIdRef.current !== targetRoomId)) return;
    overridesRef.current = liveOverrides;

    const currentInstant = Temporal.Now.instant();
    const livePrefs = getPersonalPrefs();
    const currentToday = logicalToday(zone, livePrefs.dayStartHour, currentInstant);
    const currentTodayIso = currentToday.toString();
    const liveChat = askChat.get();
    const targetRoom = liveChat.rooms.find((r) => r.id === targetRoomId) ?? getActiveRoom(liveChat);

    const liveProjects = (queryClient.getQueryData<Project[]>(keys.projects) ?? sortedProjects)
      .slice()
      .sort((a, b) => a.position - b.position);
    const liveListNames = liveProjects.map((project) => project.name);
    const liveProjectById = new Map(liveProjects.map((project) => [project.id, project.name]));

    const liveSections = (queryClient.getQueryData<Section[]>(keys.sections) ?? sortedSections)
      .slice()
      .sort((a, b) => a.position - b.position);
    const liveSectionById = new Map(liveSections.map((section) => [section.id, section]));
    const sectionProjectMap = Object.fromEntries(liveSections.map((section) => [section.id, section.project_id]));

    const liveTags = (visibleTags(queryClient.getQueryData<Tag[]>(keys.tags) ?? sortedTags))
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    const liveTagById = new Map(liveTags.map((tag) => [tag.id, tag]));
    const liveTaskTags = queryClient.getQueryData<TaskTag[]>(keys.taskTags) ?? [];

    const liveOpen = (queryClient.getQueryData<Task[]>(keys.tasks) ?? activeTasks).filter((task) => !task.completed_at);
    const liveTaskById = new Map(liveOpen.map((task) => [task.id, task]));
    const liveCompletedSorted = (queryClient.getQueryData<Task[]>(keys.completedTasks) ?? [])
      .slice()
      .sort((a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? ''));

    const liveHabits = queryClient.getQueryData<Habit[]>(keys.habits) ?? habitList;
    const liveHabitById = new Map(liveHabits.map((habit) => [habit.id, habit]));
    const liveKnownHabitIds = new Set(liveHabits.map((habit) => habit.id));
    const liveHabitMeta = getHabitMetaMap();
    const liveProjectMeta = projectMetaRef.current;
    const liveTaskLinks = taskLinks.get();
    const liveDailyFocus = getDailyFocus(currentTodayIso);
    const liveMitSet = new Set(liveDailyFocus.mitIds);
    const liveEveningSet = new Set(liveDailyFocus.eveningIds);
    const liveRotations = pomodoroRotations.get();
    const liveDayTypes = dayTypes.get();
    const liveInsights = insights.get();
    const active = activeResolution(liveInsights, resolutionSelection.get());
    const liveHapticsEnabled = getPreference(HAPTICS_PREF_KEY) !== '0';

    const tagNamesByTask = new Map<string, string[]>();
    const countByTag = new Map<string, number>();
    for (const link of liveTaskTags) {
      const tagName = liveTagById.get(link.tag_id)?.name;
      if (tagName) {
        const list = tagNamesByTask.get(link.task_id);
        if (list) list.push(tagName);
        else tagNamesByTask.set(link.task_id, [tagName]);
      }
      if (liveTaskById.has(link.task_id)) {
        countByTag.set(link.tag_id, (countByTag.get(link.tag_id) ?? 0) + 1);
      }
    }

    const taskCountByProject = new Map<string, number>();
    for (const task of liveOpen) {
      if (task.project_id) taskCountByProject.set(task.project_id, (taskCountByProject.get(task.project_id) ?? 0) + 1);
    }
    const sectionCountByProject = new Map<string, number>();
    for (const section of liveSections) {
      sectionCountByProject.set(section.project_id, (sectionCountByProject.get(section.project_id) ?? 0) + 1);
    }

    const { checks } = liveKinds();
    const contextLists: CommandListInput[] = liveProjects.map((project) => {
      const meta = liveProjectMeta[project.id];
      const colorEntry = listColorEntry(meta?.color);
      return {
        id: project.id,
        name: project.name,
        taskCount: taskCountByProject.get(project.id) ?? 0,
        sectionCount: sectionCountByProject.get(project.id) ?? 0,
        color: colorEntry?.id ?? null,
        icon: meta?.icon ?? null,
        checklistMode: meta?.checklistMode,
        pinned: meta?.pinned,
        showProgress: meta?.showProgress, checkOnlyDefault: meta?.checkOnlyDefault === true,
      };
    });

    const contextSections: CommandSectionInput[] = liveSections.map((section) => ({
      id: section.id,
      name: section.name,
      projectId: section.project_id,
      projectName: liveProjectById.get(section.project_id) ?? null,
    }));

    const contextTags: CommandTagInput[] = liveTags.map((tag) => ({
      id: tag.id,
      name: tag.name,
      taskCount: countByTag.get(tag.id) ?? 0,
    }));

    // Only invoke the native PackageManager query (and spend prompt tokens on <installed_apps>) when relevant.
    const chat = fromChat(text, targetRoom.messages), { wantsApps } = chat;
    const contextTasks: CommandTaskInput[] = buildCommandTaskTree(
      liveOpen,
      (task) => {
        const link = liveTaskLinks[task.id];
        const afterLabel = link
          ? (link.kind === 'task' ? liveTaskById.get(link.id)?.title ?? null : liveHabitById.get(link.id)?.name ?? null)
          : null;
        return {
          id: task.id,
          title: task.title,
          dueDate: dueDate(task)?.toString() ?? null,
          dueMinutes: dueMinutes(task),
          durationMinutes: task.duration_minutes,
          priority: task.priority,
          list: task.project_id ? liveProjectById.get(task.project_id) ?? null : null,
          reminder: liveOverrides.tasks[task.id] ?? null,
          projectId: task.project_id,
          sectionId: task.section_id,
          sectionName: task.section_id ? liveSectionById.get(task.section_id)?.name ?? null : null,
          recurrenceRule: task.recurrence_rule,
          recurrenceMode: task.recurrence_rule ? task.recurrence_mode : null,
          notes: task.notes,
          tags: tagNamesByTask.get(task.id), checkOnly: checks.has(task.id), app: wantsApps ? taskApps.get()[task.id]?.appLabel : undefined,
          isMit: liveMitSet.has(task.id),
          isEvening: liveEveningSet.has(task.id),
          afterLabel,
        };
      },
      MAX_CONTEXT_TASKS,
    );

    const contextCompletedTasks: CommandCompletedTaskInput[] = liveCompletedSorted
      .slice(0, MAX_CONTEXT_COMPLETED)
      .map((task) => ({
        id: task.id,
        title: task.title,
        completedDate: task.completed_at
          ? logicalDateForInstant(task.completed_at, zone, livePrefs.dayStartHour)?.toString() ?? null
          : null,
        list: task.project_id ? liveProjectById.get(task.project_id) ?? null : null,
      }));

    const directoryHabits = {
      all: liveHabits.map(h => ({ id: h.id, name: h.name, archived: !!h.archived_at })),
      details: habitDetailsForPrompt(liveHabits, origin.habitIds, text),
    };
    const stepBook = account && claimedAccountId() === account.id ? await accessSteps(account.id).catch(() => null) : null;
    const steps: StepContext = (id, requested) => {
      const habit = liveHabitById.get(id);
      if (!account || !habit || !stepBook || claimedAccountId() !== account.id) return;
      const today = stepToday(habit), date = requested ?? today;
      if (date < habit.start_date || date > today) return;
      try { assertReadable(account.id, date); } catch { return; }
      return { name: habit.name, parentLabel: parentLabel(habit, liveHabits), today, date, archived: !!habit.archived_at, rows: viewSteps(stepBook, id, date), uuid };
    };
    let stepBudget = 48, targetedBudget = 40;
    const contextHabits: CommandHabitInput[] = directoryHabits.details.habits.map((habit) => {
      const meta = liveHabitMeta[habit.id];
      const timeGroup = habitTimeGroup(habit.id, (id) => liveHabitMeta[id], liveKnownHabitIds);
      const after = meta?.after;
      const afterName = after === WAKE
        ? '기상 후'
        : after
          ? liveHabitById.get(after)?.name ?? null
          : null;
      const cachedLogs = queryClient.getQueryData<HabitLog[]>(keys.habitLogs(habit.id))
        ?? queryClient.getQueryData<HabitLog[]>(keys.recentHabitLogs(habit.id, 90))
        ?? queryClient.getQueryData<HabitLog[]>(keys.recentHabitLogs(habit.id, 14));
      const todayLog = cachedLogs?.find((log) => log.log_date === currentTodayIso);
      const todayStatus = todayLog
        ? todayLog.status === 'completed'
          ? (habit.target_count > 1 ? `done(${todayLog.count}/${habit.target_count})` : 'done')
          : todayLog.status
        : 'open';
      const source = steps(habit.id);
      const targeted = origin.habitIds?.includes(habit.id) || text.includes(habit.name);
      const rows = source?.rows.slice(0, targeted ? Math.min(targetedBudget, 20) : Math.min(stepBudget, 4));
      if (targeted) targetedBudget -= rows?.length ?? 0;
      else stepBudget -= rows?.length ?? 0;
      return {
        ...(source && source.rows.length && rows ? { steps: { date: source.date, rows, total: source.rows.length } } : {}),
        id: habit.id,
        name: habit.name,
        cadence: habit.cadence,
        target: habit.target_count,
        reminderTime: liveOverrides.habits[habit.id] ?? null,
        startDate: habit.start_date,
        timeOfDay: timeGroup,
        afterName,
        days: meta?.days ?? null,
        priority: habitPriority(meta),
        weekdays: formatHabitWeekdaysForPrompt(meta?.weekdays, livePrefs.startOfWeek),
        minutes: meta?.minutes ?? null,
        archived: !!habit.archived_at,
        pomodoro: meta?.pomodoro ? formatPomodoroCompact(meta.pomodoro) : null,
        appLabel: meta?.appLabel ?? null,
        appPackage: meta?.app ?? null,
        emoji: meta?.emoji ?? null,
        quote: meta?.quote ?? null,
        todayStatus,
      };
    });

    const activeDayKinds = allDayKinds(liveDayTypes.custom, liveDayTypes.hiddenBuiltins);
    const tomorrowIso = currentToday.add({ days: 1 }).toString();
    const weekSummary = [1, 2, 3, 4, 5, 6, 7]
      .map((day) => `${weekdayShortName(day)}=${weekdayKind(day, liveDayTypes.week, liveDayTypes.custom, liveDayTypes.hiddenBuiltins)}`)
      .join(', ');
    const upcomingOverrides = Object.entries(liveDayTypes.kinds)
      .filter(([date]) => date >= currentTodayIso)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(0, 14)
      .map(([date, kind]) => ({ date, kind }));
    const contextDaySchedule: CommandDayScheduleInput = {
      todayKind: dayKindOn(currentTodayIso, liveDayTypes.kinds, liveDayTypes.week, liveDayTypes.custom, liveDayTypes.hiddenBuiltins),
      tomorrowKind: dayKindOn(tomorrowIso, liveDayTypes.kinds, liveDayTypes.week, liveDayTypes.custom, liveDayTypes.hiddenBuiltins),
      weekPattern: weekSummary,
      upcomingOverrides,
      activeCategories: activeDayKinds.map(({ id, label }) => ({ id, label })),
    };

    const contextRotations: CommandRotationInput[] = liveRotations.map((group) => ({
      id: group.id,
      name: group.name,
      summary: rotationSummaryLabel(group),
    }));

    const planningInfo = account && claimedAccountId() === account.id
      ? await accessPlanning(account.id).then(book => describePlanning(book, currentTodayIso, livePrefs.dayStartHour,
        planningEvidence(account.id, currentTodayIso))).catch(() => undefined)
      : undefined;
    const contextSettings: Record<string, string | number | boolean | null> = {
      ...planningInfo?.settings,
      theme_mode: themeModeRef.current,
      accent: themeAccentRef.current,
      density: livePrefs.density,
      completion_effect: livePrefs.completionEffect,
      day_start_hour: livePrefs.dayStartHour,
      start_of_week: livePrefs.startOfWeek,
      time_format: livePrefs.timeFormat,
      today_habits_position: livePrefs.todayHabitsPosition,
      today_badge_mode: livePrefs.todayBadgeMode,
      startup_tab: livePrefs.startupTab,
      quick_add_keep_open: livePrefs.quickAddKeepOpen,
      quick_add_default_project: livePrefs.quickAddDefaultProjectId
        ? (liveProjectById.get(livePrefs.quickAddDefaultProjectId) ?? null)
        : null,
      focus_minutes: liveFocusPrefs.focusMinutes,
      short_break_minutes: liveFocusPrefs.shortBreakMinutes,
      long_break_minutes: liveFocusPrefs.longBreakMinutes,
      rounds_before_long_break: liveFocusPrefs.roundsBeforeLongBreak,
      timer_minutes: liveFocusPrefs.timerMinutes,
      auto_next_focus: liveFocusPrefs.autoNextFocus,
      focus_daily_goal_minutes: livePrefs.focusDailyGoalMinutes,
      focus_keep_awake: livePrefs.focusKeepAwake,
      focus_quiet: livePrefs.focusQuiet,
      focus_quiet_breaks: livePrefs.focusQuietBreaks,
      focus_quiet_until_routines_done: livePrefs.focusQuietUntilRoutinesDone,
      focus_block_until_routines_done: livePrefs.focusBlockUntilRoutinesDone,
      focus_sound: livePrefs.focusSound,
      focus_overlay: livePrefs.focusOverlay,
      reminders_enabled: liveReminderSettings.enabled,
      reminders_lead_minutes: liveReminderSettings.leadMinutes,
      reminders_all_day_hour: liveReminderSettings.allDayHour,
      reminders_briefing_hour: liveReminderSettings.briefingHour ?? null,
      haptics_enabled: liveHapticsEnabled,
      swipe_left: livePrefs.swipeLeft,
      swipe_right_primary: livePrefs.swipeRightPrimary,
      swipe_right_secondary: livePrefs.swipeRightSecondary,
      ai_auto_reset_days: liveChat.autoResetDays,
      ...viewSettings(getPreference),
      new_task_date: queryClient.getQueryData<User>(keys.me)?.new_task_date ?? 'today',
      quick_add_presets: presetsText(livePrefs.quickAddPresets),
      single_key_shortcuts: livePrefs.singleKeyShortcuts,
      focus_mode: liveFocusPrefs.mode,
      plan_day_window: windowText(await readAiPrefs()),
    };

    const visibleInsights = assistantInsights(liveInsights, active);
    const contextRecentInsights: CommandInsightInput[] = visibleInsights
      .map((item) => ({
        id: item.id,
        kind: item.kind === 'resolve' ? 'commitment' : 'insight',
        activeResolution: item === active,
        text: item.text,
        pinned: item.pinned,
      }));

    const deviceApps = wantsApps ? getCachedInstalledApps() : [];
    const schemaApps = mergeAvailableApps([...linkedTaskApps(), ...deviceApps], liveHabitMeta);

    const tabConfig = getTabBarConfig();
    const filters = [...getSavedFilters()].sort((a, b) => Number(b.id === origin.filterId) - Number(a.id === origin.filterId)).slice(0, 60);
    const activeFocus = focusRef.current;
    const selectedDate = origin.date;
    const recent = <T extends { date: string }>(a: T, b: T) =>
      Number(b.date === selectedDate) - Number(a.date === selectedDate) || b.date.localeCompare(a.date);
    // E: built only here, at submit; reads books already on disk and the cached habit history.
    const includeFeedback = shareWriting && chat.wantsFeedback;
    const planningAssist = account && claimedAccountId() === account.id
      ? await buildPlanningAssist(account.id, { habits: liveHabits, tasks: liveOpen, kinds: activeDayKinds, schedules: liveHabitMeta,
        feedbackDate: includeFeedback ? selectedDate ?? currentTodayIso : undefined })
        .catch(() => undefined)
      : undefined;
    const hasFeedback = planningAssist?.feedback?.some(day => day.text);
    if (hasFeedback && claimedAccountId() !== account?.id) return;
    const workspace: Workspace = {
      planning: planningInfo?.planning,
      meditation: account ? await meditationWorkspace(account.id) : undefined,
      planningAssist,
      dayUndo: account ? buildDayUndo(account.id, liveHabits.map(h => ({ id: h.id, name: h.name, archived: !!h.archived_at }))) : undefined,
      origin, tabs: tabConfig, guide: appGuide(tabConfig, Platform.OS === 'android', Dimensions.get('window').width, Dimensions.get('window').fontScale),
      taskRun: runRef.current.preview,
      tasks: liveOpen.map(({ id, title, duration_minutes }) => ({ id, name: title, duration_minutes, checkOnly: checks.has(id), pomodoro: taskPomos.get()[id] })),
      habits: directoryHabits.all, lists: contextLists, filters,
      order: itemOrder(liveOpen, liveProjects, liveSections, (id) => !!projectMetaRef.current[id]?.pinned),
      // Left out of the card until the finished ones are read too.
      subtasks: (id) => queryClient.getQueryData(keys.completedTasks)
        ? [...liveOpen, ...liveCompletedSorted].filter((task) => task.parent_task_id === id).length : 0,
      templates: [...templates.custom, ...templates.builtin], breakIdeas: await breakIdeas.getWhenReady(), runLengths: await routineDurations.getWhenReady(),
      directory: readDirectory({ calendar: liveDayTypes, meta: liveHabitMeta }, directoryHabits.all),
      attachment: extra,
      focusRecords: focusRecords(queryClient.getQueryData<FocusSession[]>(keys.focus) ?? [],
        { open: liveOpen, completed: liveCompletedSorted, habits: liveHabits },
        zone, getPersonalPrefs().dayStartHour),
      dayData: { calendar: liveDayTypes, meta: liveHabitMeta },
      dayRevisions: account && dayKeys.map(key => recoveryRow(account.id, key)?.revision ?? 0) || undefined,
      focus: {
        id: activeFocus.running?.id, paused: activeFocus.isPaused, rest: activeFocus.onBreak,
        mode: activeFocus.activeMode, minutes: activeFocus.effectiveMinutes, name: activeFocus.targetName,
        count: activeFocus.todayStats.count, totalMinutes: Math.floor(activeFocus.todayStats.seconds / 60),
      },
      insights: visibleInsights, allInsights: liveInsights,
      resolution: resolutionSelection.get(),
      commitments: Object.fromEntries(Object.entries(getMistakeStore().reviews).flatMap(([week, review]) => review.weeklyCommitment ? [[week, review.weeklyCommitment]] : [])),
      newId: uuid,
      diaries: Object.values(getDiaryMap()).sort(recent).slice(0, 30),
      mistakes: [...getMistakeStore().entries].reverse().sort(recent).slice(0, 30),
      shareWriting,
    };
    const promptParts = commandUserParts(text, nowContext(currentInstant, zone, livePrefs.dayStartHour), {
      listNames: liveListNames,
      lists: contextLists,
      sections: contextSections,
      tags: contextTags,
      tasks: contextTasks,
      completedTasks: contextCompletedTasks,
      habits: contextHabits,
      moreArchived: {
        habits: directoryHabits.details.moreArchived.map(({ id, name, start_date }) => ({ id, name, startDate: start_date })),
        unlisted: directoryHabits.details.unlisted,
      },
      rotations: contextRotations,
      daySchedule: contextDaySchedule,
      settings: contextSettings,
      recentInsights: contextRecentInsights,
      ...(wantsApps && schemaApps.length > 0 ? { installedApps: appsForPrompt(schemaApps,
        chat.named,
        new Set(Object.values(liveHabitMeta).flatMap(meta => meta?.app ?? [])), MAX_CONTEXT_APPS) } : {}),
      shareWriting,
      workspace: workspacePrompt(workspace),
      history: chat.history,
    });

    if (promptParts.prefix.length + promptParts.dynamic.length > 180000) {
      showToast('보낼 자료가 너무 많아요. 자료를 줄여 다시 시도해 주세요.', { why: 'blocked' });
      return;
    }
    held.here = false;
    release();
    await runAskInBackground({
      privateTurn: !!extra?.program,
      signal: scope.signal,
      roomId: targetRoomId,
      request,
      execute: (signal) => runAi({
        feature: 'ask',
        system: COMMAND_SYSTEM,
        userPrefix: promptParts.prefix,
        user: promptParts.dynamic,
        schema: commandSchema({
          workspace,
          listNames: liveListNames,
          projectIds: liveProjects.map((project) => project.id),
          sectionIds: liveSections.map((section) => section.id),
          sectionProjectMap,
          tagIds: liveTags.map((tag) => tag.id),
          tagNames: liveTags.map((tag) => tag.name),
          taskIds: collectCommandTaskIds(contextTasks),
          taskNotes: commandTaskNotes(contextTasks, shareWriting),
          completedTaskIds: contextCompletedTasks.map((task) => task.id),
          steps,
          habitIds: [...contextHabits, ...directoryHabits.details.moreArchived].map((habit) => habit.id),
          habitArchivedAt: new Map(liveHabits.map((habit) => [habit.id, habit.archived_at])),
          bareHabitIds: directoryHabits.details.moreArchived.map((habit) => habit.id),
          stepHabitIds: liveKnownHabitIds,
          rotationIds: liveRotations.map((group) => group.id),
          today: currentToday,
          taskLinks: liveTaskLinks,
          installedApps: schemaApps,
          dayKinds: activeDayKinds.map((item) => ({
            id: item.id,
            label: item.label,
            shortLabel: item.shortLabel,
            builtin: item.builtin,
          })),
          hiddenBuiltins: liveDayTypes.hiddenBuiltins,
        }),
        effort: pickAskEffort(text),
        signal,
      }),
      onFinish: async (result, { roomId: finishedRoomId, isMounted }) => {
        if ((included || shareWriting || hasFeedback) && claimedAccountId() !== account?.id) return false;
        const reads = result.data.actions.filter(a => a.kind === 'list_habit_steps');
        const proposed = result.data.actions.filter(a => a.kind !== 'list_habit_steps');
        const local = keptLocal({ sharing: shareWriting, attached: extra }, proposed);
        const actions = local.reply ? proposed.map(action => ({ ...action, localOnly: true as const })) : proposed;
        if (reads.length) {
          appendChatToRoom(finishedRoomId, { role: 'assistant', ...(local.reply ? { localOnly: true } : {}), text: [...reads.map(a =>
            a.stepProposal?.title + '\n' + a.stepProposal?.detail), !actions.length && result.data.notice].filter(Boolean).join('\n') });
          if (!actions.length) return false;
        }
        const freshHabits = queryClient.getQueryData<Habit[]>(keys.habits) ?? habitList;
        // CRITICAL SAFETY INVARIANT: NEVER auto-apply any deletion, previewOnly request, or duplicate habit.
        const canAutoApply = result.data.autoAdd === true
          && !previewOnly && !local.reply
          && actions.length > 0
          && !actions.some(isDeleteAction)
          && !requiresDeleteConfirmation(actions)
          && !hasDuplicateAddHabit(actions, freshHabits)
          && diaryWritesFit(getDiaryMap(), actions, currentToday.toString());

        if (canAutoApply) {
          const outcome = await applyActions(actions, {
            roomId: finishedRoomId,
            autoChat: { userText: text, assistantReply: result.data.reply },
          });
          // Suppress fallback toast when applyActions already presented its Undo toast.
          return outcome.showedToast ? false : undefined;
        }

        if (actions.length > 0) {
          const describeCtx = buildLiveDescribeContext(currentToday, overridesRef.current);
          const summaries = actions.map((action) => {
            const summary = describeAction(action, describeCtx, actions);
            return actionHistory(action, summary);
          });
          appendChatToRoom(
            finishedRoomId,
            { role: 'user', text, ...(local.request ? { localOnly: true } : {}) },
            {
              role: 'assistant',
              ...(local.reply ? { localOnly: true } : {}),
              text: result.data.reply + '\n적용 전 제안\n' + summaries.join('\n'),
              status: 'pending',
            },
          );
          setAskRoomDrafts(finishedRoomId, actions.map((action, key) => ({ action, key, include: true })));
          if (!isMounted) return 'AI 제안이 준비됐어요. 확인 후 적용해 주세요.';
          return false;
        }

        appendChatToRoom(
          finishedRoomId,
          { role: 'user', text, ...(local.request ? { localOnly: true } : {}) },
          { role: 'assistant', text: result.data.reply, ...(local.reply ? { localOnly: true } : {}) },
        );
        return undefined;
      },
    });
  };

  /** The box turns to something else. A request that stands in it unchanged goes back to its room, an edited one is text like any other. */
  const leaveBox = useCallback((room: string) => {
    const { boxed } = getAskRoomRuntime(room);
    if (!boxed) return;
    const box = composerRef.current;
    if (box && box.getText().trim() !== boxed.text) return dropUnanswered(room, boxed);
    box?.leave();
    box?.clear();
    unboxUnanswered(room, choiceRef.current);
    choose(NO_CHOICE);
  }, [choose]);
  const fillBox = (text: string) => {
    leaveBox(roomId);
    composerRef.current?.setText(text);
  };
  useLayoutEffect(() => isFocused ? () => leaveBox(roomId) : undefined, [isFocused, roomId, todayIso, startOfWeek, leaveBox]);
  useLayoutEffect(() => () => choose(NO_CHOICE), [roomId, choose]);
  // Another day or week has other notes, and on another screen the owner may choose another workout program.
  useLayoutEffect(() => forgetChoices, [isFocused, todayIso, startOfWeek]);

  // A request without an answer stands in the box of its room, with what was chosen for it.
  useLayoutEffect(() => {
    if (!isFocused || loading || sending === roomId || runtime.boxed || !runtime.waiting.length || composerRef.current?.getText().trim() !== '') return;
    const request = boxUnanswered(roomId);
    if (!request) return;
    composerRef.current.setText(request.text);
    choose({ attachment: request.attachment, shareWriting: request.shareWriting });
  }, [isFocused, loading, sending, roomId, runtime.boxed, runtime.waiting, choose]);

  const submitRef = useRef(submit);
  const fillRef = useRef(fillBox);
  useEffect(() => {
    submitRef.current = submit;
    fillRef.current = fillBox;
  });

  const handleComposerSubmit = useCallback((text: string) => {
    const { boxed } = getAskRoomRuntime(getActiveRoom().id);
    void submitRef.current(askRequest(text, boxed?.text === text && boxed.previewOnly, choiceRef.current), true);
  }, []);

  // Update composer when carried text param changes without aborting any background run.
  useEffect(() => {
    if (carriedText === lastCarriedRef.current) return;
    lastCarriedRef.current = carriedText;
    if (!carriedText) return;
    const timer = setTimeout(() => {
      fillRef.current(carriedText);
    }, 0);
    return () => clearTimeout(timer);
  }, [carriedText]);

  // Auto-submit once from AI hub quick input (`prompt` + `submit=1` or legacy `q`), guarded against remounts.
  useEffect(() => {
    if (!isFocused || !autoSubmitQuery) return;
    const submitKey = `${paramReq}:${paramRoomId}:${autoSubmitQuery}`;
    if (submitKey === lastSubmittedKeyRef.current || consumedRouteSubmits.has(submitKey)) return;
    if (!keyReady || !hasKey || tasksPending || habitsPending || !typesReady || !metaReady || projectsPending || sectionsPending || tagsPending) return;
    const targetRoomId = paramRoomId || getActiveRoom().id;
    // Without a unique `req` token, never clobber an already running request in the same room.
    if (!paramReq && isAskRoomBusy(targetRoomId)) return;

    const timer = setTimeout(() => {
      lastSubmittedKeyRef.current = submitKey;
      consumedRouteSubmits.add(submitKey);
      if (consumedRouteSubmits.size > 50) {
        const oldest = consumedRouteSubmits.values().next().value;
        if (oldest !== undefined) consumedRouteSubmits.delete(oldest);
      }
      const request = askRequest(autoSubmitQuery, true, NO_CHOICE);
      leaveUnanswered(targetRoomId, request);
      void submitRef.current(request, false, targetRoomId);
    }, 0);
    return () => clearTimeout(timer);
  }, [isFocused, autoSubmitQuery, paramReq, paramRoomId, keyReady, hasKey, tasksPending, habitsPending, typesReady, metaReady, projectsPending, sectionsPending, tagsPending]);

  const hasInvalidChosen = chosen.some((draft) => draft.action.kind === 'add_task' && !draft.action.title?.trim());
  const hasDelete = chosen.some((draft) => isDeleteAction(draft.action));
  const hasIrreversibleDelete = chosen.some((draft) => isIrreversibleDeleteAction(draft.action));
  const allDelete = chosen.length > 0 && chosen.every((draft) => isDeleteAction(draft.action));

  useKeyHandler(
    (event) => {
      if (event.modal) return false;
      if (matchesCombo(event, 'mod+enter')) {
        if (!event.repeat) {
          const typed = composerRef.current?.getText().trim() ?? '';
          if (typed) composerRef.current?.submit();
          else if (!loading && chosen.length && !hasInvalidChosen) requestApply(chosen.map((draft) => draft.action));
        }
        return true;
      }
      if (!event.editing && matchesCombo(event, 'escape')) {
        if (!event.repeat) safeBack();
        return true;
      }
      return false;
    },
    { priority: KEY_PRIORITY.screen, enabled: isFocused },
  );

  /** Without an answer, and what 다시 시도 sends. */
  const unanswered = loading || sending === roomId ? null : runtime.status === 'error' ? runtime.lastSubmit : runtime.boxed ? null : runtime.waiting.at(-1);
  const retry = (request: AskRequest) => {
    // It stands in the box, where its choices can be seen and changed.
    if (runtime.boxed && composerRef.current?.getText().trim() === request.text) composerRef.current.submit();
    else void submitRef.current(request, false);
  };

  const handleNewRoom = () => {
    haptic.tap();
    if (sending === roomId || (activeRoom.messages.length === 0 && isAskRoomBusy(roomId))) {
      showToast('현재 대화가 시작되는 중이에요. 잠시 후 새 대화를 만들어 주세요.', { why: 'blocked' });
      return;
    }
    leaveBox(roomId);
    if (runtime.privateTurn && !activeRoom.messages.length && !isAskRoomOccupied(roomId)) clearAskRoomRuntime(roomId);
    choose(NO_CHOICE);
    composerRef.current?.leave();
    createChatRoom();
    composerRef.current?.clear();
    setVisibleCount(40);
    followEnd.current = true;
  };

  const handleSwitchRoom = (targetId: string) => {
    haptic.tap();
    switchChatRoom(targetId);
    setManageOpen(false);
    setVisibleCount(40);
    followEnd.current = true;
  };

  const handleClearCurrentRoom = () => {
    leaveBox(roomId);
    clearChatRoom(roomId);
    setVisibleCount(40);
    sayDone('현재 대화를 비웠어요.');
  };

  const handleDeleteRoom = (target: ChatRoom) => {
    if (target.id === roomId) leaveBox(roomId);
    deleteChatRoom(target.id);
    setVisibleCount(40);
    sayDone('대화를 삭제했어요.');
  };

  const copyMessage = useCallback(async (text: string) => {
    try {
      await Clipboard.setStringAsync(text);
      haptic.tap();
      showCopied('답변을 복사했어요.');
    } catch {
      showToast('답변을 복사하지 못했어요.', { tone: 'error' });
    }
  }, []);

  const handleCopyMessage = useCallback((text: string) => {
    void copyMessage(text);
  }, [copyMessage]);

  const handleToggleDraftKey = useCallback((key: number) => {
    updateAskRoomDrafts(
      roomId,
      (list) => list?.map((item) => (item.key === key ? { ...item, include: !item.include } : item)) ?? null,
    );
  }, [roomId]);

  const handleChangeDraftAction = useCallback((key: number, nextAction: CommandAction) => {
    updateAskRoomDrafts(
      roomId,
      (list) => list?.map((item) => (item.key === key ? { ...item, action: nextAction } : item)) ?? null,
    );
  }, [roomId]);

  const describeContext = useMemo<DescribeContext | null>(() => {
    if (!showDrafts) return null;
    const liveCompleted = queryClient.getQueryData<Task[]>(keys.completedTasks) ?? [];
    const liveCompletedById = new Map(liveCompleted.map((task) => [task.id, task]));
    const liveAllTasks = [...activeTasks, ...liveCompleted];
    const liveRotationById = new Map(pomodoroRotations.get().map((group) => [group.id, group]));
    const liveOverdueCount = activeTasks.filter((task) => dueBucket(task, dayStartHour) === 'overdue').length;
    return {
      taskById,
      completedTaskById: liveCompletedById,
      allTasks: liveAllTasks,
      projectById,
      sectionById,
      tagById,
      habitById,
      habitMeta,
      rotationById: liveRotationById,
      duplicateHabitIds: sharedNameIds(habitList),
      overrides: draftOverrides,
      dayTypeState,
      overdueCount: liveOverdueCount,
      now,
      timeFormat,
      startOfWeek,
    };
  }, [
    showDrafts,
    activeTasks,
    taskById,
    projectById,
    sectionById,
    tagById,
    habitById,
    habitMeta,
    habitList,
    draftOverrides,
    dayStartHour,
    now,
    timeFormat,
    startOfWeek,
    dayTypeState,
  ]);

  const deleteConfirmCopy = useMemo(() => {
    if (!pendingDeleteActions?.length) {
      return { title: '', message: '', confirmLabel: '삭제' };
    }
    const liveCompleted = queryClient.getQueryData<Task[]>(keys.completedTasks) ?? [];
    const liveCompletedById = new Map(liveCompleted.map((task) => [task.id, task]));
    const liveAllTasks = [...activeTasks, ...liveCompleted];
    const liveRotationById = new Map(pomodoroRotations.get().map((group) => [group.id, group]));
    const lookup: DeleteConfirmLookup = {
      completedTask: (id) => liveCompletedById.has(id),
      taskTitle: (id) => taskById.get(id)?.title ?? liveCompletedById.get(id)?.title,
      taskSubtaskCount: (id) => Math.max(0, withDescendants(liveAllTasks, id).size - 1),
      listName: (id) => projectById.get(id),
      listTaskCount: (id) => activeTasks.filter((task) => task.project_id === id).length,
      listSectionCount: (id) => sortedSections.filter((section) => section.project_id === id).length,
      sectionName: (id) => sectionById.get(id)?.name,
      tagName: (id) => tagById.get(id)?.name,
      habitName: (id) => habitById.get(id)?.name,
      habitArchived: (id) => (habitById.has(id) ? !!habitById.get(id)?.archived_at : undefined),
      rotationName: (id) => liveRotationById.get(id)?.name,
    };
    return buildDeleteConfirmCopy(pendingDeleteActions, lookup);
  }, [pendingDeleteActions, activeTasks, taskById, projectById, sortedSections, sectionById, tagById, habitById]);

  const visibleMessages = useMemo(
    () => (messages.length > visibleCount ? messages.slice(-visibleCount) : messages),
    [messages, visibleCount],
  );

  const { change: appliedChange, busy: undoing, run: undoApplied } = later;
  const renderChatItem = useCallback(({ item }: { item: ChatMessage }) => (<>
    <ChatBubble
      message={item}
      activeDraft={!!showDrafts && item.status === 'pending' && item.id === messages.at(-1)?.id}
      stamp={formatMessageTime(item.at, zone, now, todayIso, timeFormat, dayStartHour)}
      onCopy={handleCopyMessage}
    />
    {item.id === appliedChange?.messageId ? <AppliedRow change={appliedChange} busy={undoing} onUndo={() => void undoApplied()} /> : null}
  </>), [zone, now, todayIso, timeFormat, dayStartHour, handleCopyMessage, showDrafts, messages, appliedChange, undoing, undoApplied]);

  const handleChatScroll = useCallback(({ nativeEvent: e }: NativeSyntheticEvent<NativeScrollEvent>) => {
    followEnd.current = e.contentOffset.y + e.layoutMeasurement.height >= e.contentSize.height - 80;
  }, []);

  const handleChatContentSizeChange = useCallback(() => {
    if (followEnd.current) {
      listRef.current?.scrollToEnd({ animated: false });
    }
  }, []);

  const otherRunningRoomId = globalAsk.runningRoomIds.find((id) => id !== roomId) ?? null;
  const otherRunningRoom = otherRunningRoomId
    ? chatState.rooms.find((room) => room.id === otherRunningRoomId)
    : undefined;

  const headerTitle = activeRoom.messages.length === 0 && activeRoom.title === DEFAULT_ROOM_TITLE
    ? '에일리와 대화'
    : activeRoom.title;

  const headerRight = (
    <View style={styles.headerActions}>
      <IconButton name="plus" label="새 대화" color={colors.textMuted} onPress={handleNewRoom} />
      <IconButton name="more-horizontal" label="대화 관리" color={colors.textMuted} onPress={() => setManageOpen(true)} />
    </View>
  );

  const footer = (
    <View style={{ gap: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
        <Icon name="map-pin" size={14} color={colors.textMuted} />
        <Txt variant="small" tone="muted" numberOfLines={1} style={{ flex: 1 }}>
          {[originLabel, origin.date, selectionCount ? `${selectionCount}개 선택` : null].filter(Boolean).join(' · ')}
        </Txt>
        <Chip label={attachment ?? '자료'} icon="paperclip" selected={!!attachment} onPress={() => setPicking(true)} />
        <Pressable accessibilityRole="switch" accessibilityLabel="이번 요청에만 일기와 일정 돌아보기 포함" aria-checked={attachWriting}
          disabled={loading} onPress={() => choose({ shareWriting: !attachWriting })}
          style={{ flexDirection: 'row', minHeight: 36, alignItems: 'center', gap: space.xs, paddingHorizontal: space.sm,
            borderRadius: radius.md, backgroundColor: attachWriting ? colors.accentSoft : colors.surfaceMuted }}>
          <Icon name={attachWriting ? 'check-square' : 'square'} size={14} color={attachWriting ? colors.accentText : colors.textMuted} />
          <Txt variant="smallStrong" tone={attachWriting ? 'accent' : 'muted'}>일기·돌아보기</Txt>
        </Pressable>
      </View>
      {attachment && <Txt variant="small" tone="muted">{attachment === programAi.area ? programAi.privateHint :
        <>이번 요청에만 {attachment} 자료를 최대 16,000자까지 Anthropic으로 보내요.</>}</Txt>}
      {attachWriting ? <Txt variant="small" tone="muted">이번에만 관찰일기와 실수노트를 선택한 날짜 우선으로 최대 7건씩 추려 Anthropic에 보내요. 오늘의 한 줄과 깨달음 옆에 적은 ‘그때 나는’·‘내 말로 풀면’도 함께 보내요. 일정 관련 요청일 때만 오늘·어제와 선택한 지난 날짜의 일정 돌아보기도 보내요.</Txt> : null}
      <AskComposer
        ref={composerRef}
        roomId={roomId}
        initialText={initialCarried}
        loading={loading}
        hasMessages={messages.length > 0}
        showDrafts={showDrafts}
        sending={sending === roomId}
        onSubmit={handleComposerSubmit}
      />
    </View>
  );

  const listHeader = messages.length > visibleCount ? (
    <Button
      label="이전 대화 보기"
      kind="ghost"
      onPress={() => {
        followEnd.current = false;
        setVisibleCount((count) => count + 40);
      }} />
  ) : undefined;

  const hasFooterContent = Boolean(
    runtime.pendingPrompt
    || loading
    || (runtime.status === 'error' && runtime.error)
    || unanswered
    || (showDrafts && describeContext)
    || (runtime.lastUsage && !loading)
    || (!messages.length && !loading),
  );

  const listFooter = hasFooterContent ? (
    <View style={styles.chatFooter}>
      {runtime.pendingPrompt || unanswered ? (
        <View style={[styles.bubble, { alignSelf: 'flex-end', backgroundColor: colors.accentSoft }]}>
          <Txt variant="caption" tone="muted">나</Txt>
          <Txt>{runtime.pendingPrompt || unanswered?.text}</Txt>
        </View>
      ) : null}

      {loading ? (
        <AiLoading compact message="답장을 쓰고 있어요" onCancel={() => cancelAskRoom(roomId)} />
      ) : null}

      {(runtime.status === 'error' && runtime.error) || unanswered ? (
        <AiErrorView kind={runtime.error?.kind ?? 'cancelled'} detail={runtime.error?.detail}
          onRetry={unanswered ? () => retry(unanswered) : undefined} />
      ) : null}

      {showDrafts && describeContext ? (
        <View style={styles.drafts}>
          <Txt variant="bodyStrong">적용할 변경 {chosen.length}/{drafts.length}</Txt>
          {drafts.map((draft) => (
            <ActionPreviewRow
              key={draft.key}
              draft={draft}
              now={now}
              listNames={editableListNames}
              summary={describeAction(draft.action, describeContext, proposal)}
              onToggleKey={handleToggleDraftKey}
              onChangeKeyAction={handleChangeDraftAction} />
          ))}
          {hasDelete ? (
            <View style={[styles.dangerBanner, { backgroundColor: colors.dangerSoft }]}>
              <Icon name="alert-triangle" size={16} color={colors.danger} />
              <Txt variant="small" tone="danger" style={{ flex: 1 }}>
                {hasIrreversibleDelete
                  ? '삭제 항목은 확인 후 실행되며, 일부 삭제는 되돌릴 수 없어요.'
                  : '삭제 항목은 확인 후 실행돼요.'}
              </Txt>
            </View>
          ) : null}
          <View style={styles.draftActions}>
            <Button
              label="취소"
              kind="secondary"
              onPress={() => setAskRoomDrafts(roomId, null)}
              style={{ flex: 1 }} />
            <Button
              label={
                !chosen.length
                  ? '선택한 항목 없음'
                  : chosen.length === 1 && (chosen[0].action.kind.startsWith('open_') || chosen[0].action.kind === 'search_tasks')
                    ? '화면 열기'
                  : allDelete
                    ? `선택한 ${chosen.length}개 삭제 확인`
                    : hasDelete
                      ? `선택한 ${chosen.length}개 확인 후 적용`
                      : `선택한 ${chosen.length}개 적용`
              }
              kind={hasDelete ? 'danger' : 'primary'}
              disabled={!chosen.length || hasInvalidChosen}
              onPress={() => requestApply(chosen.map((draft) => draft.action))}
              style={{ flex: 1.6 }} />
          </View>
        </View>
      ) : null}

      {runtime.lastUsage && !loading ? <UsageLine result={runtime.lastUsage} /> : null}

      {!messages.length && !loading ? (
        <View style={styles.examples}>
          {EXAMPLES.map((example) => (
            <Chip key={example.label} label={example.label} onPress={() => fillBox(example.prompt)} />
          ))}
        </View>
      ) : null}
    </View>
  ) : undefined;

  const canClearCurrent = (messages.length > 0 || !!drafts?.length || isAskRoomOccupied(roomId)) && !loading;

  return (
    <AiScreen title={headerTitle} right={headerRight} footer={footer} scroll={false}>
      <KeyGate>
        {otherRunningRoomId ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="진행 중인 다른 대화로 이동"
            onPress={() => handleSwitchRoom(otherRunningRoomId)}
            style={({ pressed }) => [
              styles.bgBanner,
              { backgroundColor: colors.accentSoft, borderBottomColor: colors.border, opacity: pressed ? 0.8 : 1 },
            ]}>
            <ActivityIndicator size="small" color={colors.accent} />
            <Txt variant="small" tone="accent" numberOfLines={1} style={{ flex: 1 }}>
              {otherRunningRoom && otherRunningRoom.title !== DEFAULT_ROOM_TITLE
                ? `‘${otherRunningRoom.title}’ 대화에서 답변 작성 중…`
                : '다른 대화에서 답변을 작성하고 있어요…'}
            </Txt>
            <Icon name="chevron-right" size={14} color={colors.accentText} />
          </Pressable>
        ) : null}

        <FlatList
          ref={listRef}
          data={visibleMessages}
          keyExtractor={chatMessageKey}
          renderItem={renderChatItem}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.chat}
          removeClippedSubviews={Platform.OS === 'android'}
          initialNumToRender={16}
          maxToRenderPerBatch={10}
          windowSize={7}
          onScroll={handleChatScroll}
          scrollEventThrottle={100}
          onContentSizeChange={handleChatContentSizeChange}
          ListHeaderComponent={listHeader}
          ListFooterComponent={listFooter}
        />
      </KeyGate>

      {/* 대화 관리 시트: 대화 목록 전환/삭제, 현재 대화 비우기, 자동 새 대화 전환 */}
      <Sheet visible={picking} onClose={() => setPicking(false)} title="이번 요청에 포함할 자료">
        {attachments.map(name => <Row key={name} icon="paperclip" label={name}
          onPress={() => { choose({ attachment: name }); setPicking(false); }} />)}
        <Row icon="x" label="자료 제외" onPress={() => { choose({ attachment: undefined }); setPicking(false); }} />
      </Sheet>
      <Sheet visible={manageOpen} onClose={() => setManageOpen(false)} title="대화 관리">
        {manageOpen ? (
          <View style={styles.manageBody}>
            <View style={styles.manageSectionHeader}>
              <Txt variant="eyebrow" tone="muted">대화 목록</Txt>
              <Txt variant="caption" tone="faint" tabular>{chatState.rooms.length}</Txt>
            </View>
            <ScrollView style={styles.roomList} keyboardShouldPersistTaps="handled">
              {chatState.rooms.map((room) => {
                const isCurrent = room.id === roomId;
                const roomState = getAskRoomRuntime(room.id);
                const isRunning = roomState.status === 'loading';
                const pendingCount = roomState.drafts?.length ?? 0;
                const roomTitle = room.messages.length === 0 && room.title === DEFAULT_ROOM_TITLE ? roomState.waiting.at(-1)?.text ?? '새 대화' : room.title;
                const metaParts = [
                  isRunning ? '답변 작성 중…' : pendingCount > 0 ? `확인 대기 ${pendingCount}개` : null,
                  room.messages.length > 0 ? `메시지 ${room.messages.length}개` : isAskRoomOccupied(room.id) ? null : '비어 있음',
                  room.updatedAt > 0 ? formatMessageTime(room.updatedAt, zone, now, todayIso, timeFormat, dayStartHour) : null,
                ].filter(Boolean);
                const canDelete = chatState.rooms.length > 1 || room.messages.length > 0 || isAskRoomOccupied(room.id);
                return (
                  <View
                    key={room.id}
                    style={[
                      styles.roomRow,
                      { borderBottomColor: colors.border },
                      isCurrent && { backgroundColor: colors.surfaceMuted },
                    ]}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${roomTitle} 열기`}
                      accessibilityState={{ selected: isCurrent }}
                      onPress={() => handleSwitchRoom(room.id)}
                      style={styles.roomRowMain}>
                      <View style={styles.roomRowIcon}>
                        {isRunning ? (
                          <ActivityIndicator size="small" color={colors.accent} />
                        ) : isCurrent ? (
                          <Icon name="check" size={16} color={colors.accentText} />
                        ) : (
                          <Icon name="message-circle" size={16} color={colors.textFaint} />
                        )}
                      </View>
                      <View style={{ flex: 1, gap: 2 }}>
                        <Txt variant="bodyStrong" tone={isCurrent ? 'accent' : 'default'} numberOfLines={1}>
                          {roomTitle}
                        </Txt>
                        <Txt variant="caption" tone={isRunning || pendingCount > 0 ? 'accent' : 'muted'} numberOfLines={1}>
                          {metaParts.join(' · ')}
                        </Txt>
                      </View>
                    </Pressable>
                    {canDelete ? (
                      <IconButton
                        name="trash-2"
                        size={16}
                        label={`${roomTitle} 삭제`}
                        color={colors.textFaint}
                        onPress={() => {
                          setManageOpen(false);
                          setConfirmDeleteRoom(room);
                        }} />
                    ) : null}
                  </View>
                );
              })}
            </ScrollView>

            <Divider />

            <View style={!canClearCurrent ? { opacity: 0.45 } : undefined}>
              <Row
                icon="rotate-ccw"
                label="현재 대화 비우기"
                detail={loading ? '답변 중에는 비울 수 없어요.' : undefined}
                tone={canClearCurrent ? 'danger' : 'default'}
                onPress={canClearCurrent ? () => {
                  setManageOpen(false);
                  setConfirmClear(true);
                } : undefined} />
            </View>

            <Divider />

            <View style={styles.autoResetSection}>
              <Txt variant="eyebrow" tone="muted">자동 새 대화 전환</Txt>
              <Txt variant="caption" tone="faint">
                선택한 기간 동안 대화가 없으면 자동으로 새 대화로 바뀌어요.
              </Txt>
              <View style={styles.autoResetChips}>
                {AUTO_RESET_OPTIONS.map((option) => (
                  <Chip
                    key={option.days}
                    label={option.label}
                    selected={chatState.autoResetDays === option.days}
                    onPress={() => {
                      setAutoResetDays(option.days);
                      say(option.days === 0 ? '자동 새 대화 전환을 껐어요.' : `자동 새 대화 전환을 ${option.label}로 설정했어요.`);
                    }} />
                ))}
              </View>
            </View>
          </View>
        ) : null}
      </Sheet>

      {/* 2단계 삭제 최종 확인 시트 */}
      <ConfirmSheet
        visible={!!pendingDeleteActions}
        {...deleteConfirmCopy}
        confirmKind="danger"
        icon="trash-2"
        onConfirm={() => {
          const toRun = pendingDeleteActions;
          setPendingDeleteActions(null);
          if (toRun) void applyActions(toRun, { roomId });
        }}
        onClose={() => setPendingDeleteActions(null)} />

      {/* 현재 대화 비우기 확인 */}
      <ConfirmSheet
        visible={confirmClear}
        title="현재 대화를 비울까요?"
        message="이 대화의 기록이 모두 삭제되며 되돌릴 수 없어요."
        confirmLabel="비우기"
        confirmKind="danger"
        icon="rotate-ccw"
        onConfirm={handleClearCurrentRoom}
        onClose={() => setConfirmClear(false)} />

      {/* 대화방 삭제 확인 */}
      <ConfirmSheet
        visible={!!confirmDeleteRoom}
        title={confirmDeleteRoom ? `‘${confirmDeleteRoom.title}’ 대화를 삭제할까요?` : '대화를 삭제할까요?'}
        message="이 대화의 모든 메시지가 삭제되며 되돌릴 수 없어요."
        confirmLabel="삭제"
        confirmKind="danger"
        icon="trash-2"
        onConfirm={() => {
          const target = confirmDeleteRoom;
          setConfirmDeleteRoom(null);
          if (target) handleDeleteRoom(target);
        }}
        onClose={() => setConfirmDeleteRoom(null)} />
    </AiScreen>
  );
}

const styles = StyleSheet.create({
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  bgBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm },
  textInput: { flex: 1, minHeight: 44, maxHeight: 128, borderRadius: radius.md, padding: space.sm, fontSize: 16 },
  chat: { padding: space.lg, gap: space.md },
  chatFooter: { gap: space.md },
  bubble: { maxWidth: '92%', padding: space.md, borderRadius: radius.lg, gap: space.xs },
  bubbleHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  bubbleMeta: { flexDirection: 'row', alignItems: 'center', gap: space.xs, flexWrap: 'wrap' },
  statusPill: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: radius.sm },
  copyBtn: { padding: 2, borderRadius: radius.sm },
  examples: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  drafts: { gap: space.sm },
  draftActions: { flexDirection: 'row', gap: space.sm },
  dangerBanner: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.md },
  rowWrap: { borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: space.md, gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  rowTitleLine: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  tag: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.sm },
  metaLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.sm, rowGap: 2 },
  priorityMeta: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  sub: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: 2 },
  subDot: { width: 10, height: 10, borderRadius: 3, borderWidth: 1.5 },
  inlineEditor: { borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, padding: space.md, gap: space.sm },
  inlineField: { gap: 4 },
  inlineInput: { borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: space.sm, paddingVertical: 8, fontSize: 15 },
  inlineChips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  inlineSubHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  inlineAddSub: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 4, paddingVertical: 2 },
  inlineSubRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  inlineSubInput: { flex: 1 },
  inlineFooter: { alignItems: 'flex-end' },
  manageBody: { gap: space.md },
  manageSectionHeader: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  roomList: { maxHeight: 240 },
  roomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.sm,
    paddingLeft: space.xs,
  },
  roomRowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.sm,
    minHeight: 50,
  },
  roomRowIcon: { width: 22, alignItems: 'center', justifyContent: 'center' },
  autoResetSection: { gap: space.xs },
  autoResetChips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginTop: space.xs },
});
