import { parseMeditation } from '../meditation/assistant.ts';
import { isHiddenTag, type TaskKind } from '../tasks/taskKind.ts';
import { parseStepOperation, type Proposal, type StepContext, stepKinds } from '../habitSteps/assistant.ts';
// The JSON shape each feature asks for (sent as `output_config.format`) and the code that checks a reply
// against it before anything else reads it. Structured outputs make a matching reply very likely, not
// certain (a refusal or a cut-off reply may not match), so every field is checked again here, values out
// of range are dropped or clamped, and ids and list names the app did not send are ignored.
// Pure: tested with node:test.
import type { Temporal } from '@js-temporal/polyfill';

import { type BuiltinDayKind, type DayKind, normalizeHabitDays, normalizeWeekdays } from '../dayType/model.ts';
import { MAX_DIARY_CHARS, MAX_MISTAKE_SUMMARY_CHARS } from '../diary/model.ts';
import { MAX_POMODORO_SUBJECTS, normalizePomodoro, type PomodoroStep, type PomodoroSubject } from '../routineRun/durations.ts';
import type { RotationRepeatMode } from '../routineRun/rotationsModel.ts';
import { COMPLETION_EFFECTS } from '../settings/prefs.ts';
import { planningKeys, validCutoff } from '../planning/assistant.ts';
import { LIST_COLORS, type ListColorId } from '../tasks/listColors.ts';
import { canFollowTask, type TaskLink } from '../tasks/taskChain.ts';
import { isViewSetting, parsePresets, parseViewSetting, VIEW_SETTING_KEYS, windowOf, windowText } from './moreSettings.ts';
import { parseWorkspaceOperation, unseenText, type Workspace, WORKSPACE_KINDS, type WorkspaceOperation } from './workspaceCommands.ts';
import { isRecordKind, recordCopy } from './recordCopy.ts';
import { ROUTINE_PARAMS } from './routineEditing.ts';
import { SKIN_PARAMS } from './skinEditing.ts';
import { isReadingKind, READING_PARAMS } from '../reading/assistant.ts';
import { unseenCopy } from './writingCopy.ts';
import { WRITING_PARAMS } from './writingCommands.ts';
import { programParams } from './programWriting.ts';
import { formatHHMM, parseHHMM, parseIsoDate } from './time.ts';
import { MAX_INSIGHT_CHARS } from '../../../../../packages/shared/insights.ts';
import { cleanNoteText, NOTE_LIMITS } from '../../../../../packages/shared/notes.ts';

/** A JSON schema for the request plus the check that turns an untyped reply into `T`, or null when unusable. */
export interface AiSchema<T> {
  json: Record<string, unknown>;
  /** The top-level field the reply must have, named in the "자세히" line when a reply fails the check. */
  rootKey: string;
  parse: (raw: unknown) => T | null;
}

type Json = Record<string, unknown>;
const obj = (properties: Json, required = Object.keys(properties)): Json =>
  ({ type: 'object', additionalProperties: false, properties, required });
const nullable = (schema: Json): Json => ({ anyOf: [schema, { type: 'null' }] });
const str = (description?: string): Json => (description ? { type: 'string', description } : { type: 'string' });
const int = (description?: string): Json => (description ? { type: 'integer', description } : { type: 'integer' });
const arr = (items: Json): Json => ({ type: 'array', items });

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** Keep display prose intact. Only bounded fields such as task titles need a character limit. */
function prose(value: unknown): string | null {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() || null : null;
}

export function cleanText(value: unknown, max = 200): string | null {
  return prose(value)?.slice(0, max) ?? null;
}

/** A whole number within [min, max], or null. */
function wholeIn(value: unknown, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  return rounded >= min && rounded <= max ? rounded : null;
}

const sameText = (a: string, b: string) => a.replace(/\s+/g, '').toLowerCase() === b.replace(/\s+/g, '').toLowerCase();

// ---------------------------------------------------------------------------------------------------------
// 메모 정리

export interface OrganizedTask {
  title: string;
  /** YYYY-MM-DD or null (no date). */
  date: string | null;
  /** Minutes after midnight, or null (all day / no time). */
  minutes: number | null;
  /** One of the owner's list names, exactly as the app has it, or null (미분류). */
  list: string | null;
  priority: 1 | 2 | 3 | 4;
  durationMinutes: number | null;
  subtasks: string[];
}

export const MAX_ORGANIZED = 30;

export function organizeSchema(listNames: string[], today: Temporal.PlainDate): AiSchema<OrganizedTask[]> {
  const names = [...new Set(listNames.filter((name) => name.trim()))];
  const json = obj({
    tasks: arr(obj({
      title: str('Short task title in Korean, as the owner would write it.'),
      date: nullable(str('YYYY-MM-DD when the memo specifies or implies a day, otherwise null.')),
      time: nullable(str('24-hour HH:MM, only when the memo names a time.')),
      list: names.length ? nullable({ type: 'string', enum: names }) : { type: 'null' },
      priority: { type: 'integer', enum: [1, 2, 3, 4], description: '1 highest, 4 none.' },
      duration_minutes: nullable(int('Estimated minutes, only when it is reasonably clear.')),
      subtasks: arr(str()),
    })),
  });
  return { json, rootKey: 'tasks', parse: (raw) => parseOrganized(raw, names, today) };
}

export function parseOrganized(raw: unknown, listNames: string[], today: Temporal.PlainDate): OrganizedTask[] | null {
  if (!isRecord(raw) || !Array.isArray(raw.tasks)) return null;
  const result: OrganizedTask[] = [];
  for (const item of raw.tasks) {
    if (!isRecord(item)) continue;
    const title = cleanText(item.title);
    if (!title) continue;
    const minutes = parseHHMM(item.time);
    const parsedDate = parseIsoDate(item.date)?.toString() ?? null;
    const date = parsedDate ?? (minutes !== null ? today.toString() : null);
    const listName = typeof item.list === 'string' ? listNames.find((name) => sameText(name, item.list as string)) ?? null : null;
    const priority = wholeIn(item.priority, 1, 4) ?? 4;
    const subtasks = list(item.subtasks).map((sub) => cleanText(sub)).filter((sub): sub is string => !!sub).slice(0, 20);
    result.push({
      title, date, minutes, list: listName, priority: priority as 1 | 2 | 3 | 4,
      durationMinutes: wholeIn(item.duration_minutes, 1, 24 * 60), subtasks,
    });
    if (result.length >= MAX_ORGANIZED) break;
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------------
// 하루 계획 (validation of the proposal lives in plan.ts, which knows the window and the candidates)

export interface RawPlan {
  blocks: { taskId: string; start: number | null; minutes: number | null }[];
  leftOut: { taskId: string; reason: string | null }[];
  note: string | null;
}

const PLAN_JSON = obj({
  blocks: arr(obj({ task_id: str('Task id from <tasks>.'), start: str('24-hour HH:MM'), minutes: int() })),
  left_out: arr(obj({ task_id: str('Task id from <tasks>.'), reason: str('Short Korean reason, under 25 characters.') })),
  note: str('One or two Korean sentences about the plan.'),
});

/** Static JSON schema (avoids per-request UUID enum grammar recompilation); checkPlan validates returned ids. */
export function planSchema(_taskIds: string[] = []): AiSchema<RawPlan> {
  return { json: PLAN_JSON, rootKey: 'blocks', parse: parseRawPlan };
}

export function parseRawPlan(raw: unknown): RawPlan | null {
  if (!isRecord(raw) || !Array.isArray(raw.blocks)) return null;
  const blocks = raw.blocks.filter(isRecord).flatMap((block) => (typeof block.task_id === 'string'
    ? [{ taskId: block.task_id, start: parseHHMM(block.start), minutes: wholeIn(block.minutes, 1, 24 * 60) }] : []));
  const leftOut = list(raw.left_out).filter(isRecord).flatMap((item) => (typeof item.task_id === 'string'
    ? [{ taskId: item.task_id, reason: prose(item.reason) }] : []));
  return { blocks, leftOut, note: prose(raw.note) };
}

// ---------------------------------------------------------------------------------------------------------
// 큰 일 쪼개기

export interface BreakdownStep {
  title: string;
  minutes: number | null;
}

export const MAX_STEPS = 8;

export function breakdownSchema(existingSubtasks: string[]): AiSchema<BreakdownStep[]> {
  const json = obj({
    steps: arr(obj({ title: str('Concrete step in natural Korean.'), minutes: nullable(int('Estimated minutes.')) })),
  });
  return { json, rootKey: 'steps', parse: (raw) => parseBreakdown(raw, existingSubtasks) };
}

export function parseBreakdown(raw: unknown, existingSubtasks: string[]): BreakdownStep[] | null {
  if (!isRecord(raw) || !Array.isArray(raw.steps)) return null;
  const steps: BreakdownStep[] = [];
  for (const item of raw.steps) {
    if (!isRecord(item)) continue;
    const title = cleanText(item.title);
    if (!title) continue;
    if (existingSubtasks.some((existing) => sameText(existing, title)) || steps.some((step) => sameText(step.title, title))) continue;
    steps.push({ title, minutes: wholeIn(item.minutes, 1, 8 * 60) });
    if (steps.length >= MAX_STEPS) break;
  }
  return steps.length ? steps : null;
}

// ---------------------------------------------------------------------------------------------------------
// 주간 돌아보기

export interface WeeklyReview {
  headline: string;
  wins: string[];
  slipped: string[];
  patterns: string[];
  suggestions: { title: string; asTask: boolean }[];
}

export function reviewSchema(): AiSchema<WeeklyReview> {
  const json = obj({
    headline: str('One Korean sentence summing up the week.'),
    wins: arr(str()),
    slipped: arr(str()),
    patterns: arr(str()),
    suggestions: arr(obj({ title: str(), as_task: { type: 'boolean' } })),
  });
  return { json, rootKey: 'headline', parse: parseReview };
}

const sentences = (value: unknown, max: number) =>
  list(value).map(prose).filter((item): item is string => !!item).slice(0, max);

export function parseReview(raw: unknown): WeeklyReview | null {
  if (!isRecord(raw)) return null;
  const headline = prose(raw.headline);
  if (!headline) return null;
  const suggestions = list(raw.suggestions).filter(isRecord).flatMap((item) => {
    const title = item.as_task === true ? cleanText(item.title, 500) : prose(item.title);
    return title ? [{ title, asTask: item.as_task === true }] : [];
  }).slice(0, 5);
  return {
    headline, wins: sentences(raw.wins, 6), slipped: sentences(raw.slipped, 6), patterns: sentences(raw.patterns, 5), suggestions,
  };
}

// ---------------------------------------------------------------------------------------------------------
// 자유 부탁

export const CORE_COMMAND_KINDS = [
  // Tasks / Subtasks
  'add_task',
  'update_task',
  'complete_task',
  'reopen_task',
  'skip_task_occurrence',
  'promote_subtask',
  'reschedule_overdue',
  'delete_task',
  // Lists (Projects)
  'add_list',
  'update_list',
  'delete_list',
  // Sections
  'add_section',
  'update_section',
  'delete_section',
  // Tags
  'add_tag',
  'update_tag',
  'delete_tag',
  // Habits
  'add_habit',
  'update_habit',
  'log_habit',
  'archive_habit',
  'unarchive_habit',
  'delete_habit',
  'set_habit_reminder',
  // Day kinds (출근/쉬는 날)
  'set_day_kind',
  'set_weekday_kind',
  // App settings
  'update_setting',
  // Interleaved Pomodoro rotations (교차 뽀모도로)
  'add_rotation',
  'update_rotation',
  'delete_rotation',
  // Ordering (습관 · 오늘 순서)
  'reorder_habits',
  'reorder_today',
  // Diary & Insights (관찰일기 · 깨달음/다짐)
  'add_diary',
  'add_insight',
  'add_free_note',
] as const;

export const COMMAND_KINDS = [...CORE_COMMAND_KINDS, ...WORKSPACE_KINDS, ...stepKinds] as const;
export type CommandActionKind = typeof COMMAND_KINDS[number];

export const AI_SETTING_KEYS = [
  'meditation_duration_minutes', 'meditation_interval_bell_minutes', 'meditation_fade_after_minutes', 'meditation_end_bell', 'meditation_sound',
  'meditation_sound_volume', 'meditation_bell_volume', 'meditation_completion_target',
  // Appearance
  'theme_mode',
  'accent',
  'density',
  'completion_effect',
  // Time & Today
  ...planningKeys,
  'day_start_hour',
  'start_of_week',
  'time_format',
  'today_habits_position',
  'today_badge_mode',
  'startup_tab',
  'quick_add_keep_open',
  'quick_add_default_project',
  // Focus & Long Break & Blocking
  'focus_minutes',
  'short_break_minutes',
  'long_break_minutes',
  'rounds_before_long_break',
  'timer_minutes',
  'auto_next_focus',
  'focus_daily_goal_minutes',
  'focus_keep_awake',
  'focus_quiet',
  'focus_quiet_breaks',
  'focus_quiet_until_routines_done',
  'focus_block_until_routines_done',
  'focus_sound',
  'focus_overlay',
  // Reminders
  'reminders_enabled',
  'reminders_lead_minutes',
  'reminders_all_day_hour',
  'reminders_briefing_hour',
  // Gestures & AI
  'haptics_enabled',
  'swipe_left',
  'swipe_right_primary',
  'swipe_right_secondary',
  'ai_auto_reset_days',
  // Views, quick add and the rest
  ...VIEW_SETTING_KEYS,
  'new_task_date',
  'quick_add_presets',
  'single_key_shortcuts',
  'focus_mode',
  'plan_day_window',
] as const;

export type AiSettingKey = typeof AI_SETTING_KEYS[number];
type SimpleSetting = Exclude<AiSettingKey, `meditation_${string}`>;

export const COMMAND_PARAM_KEYS = [
  ...READING_PARAMS, 'step_id', 'after_id', 'checked', 'offset',
  ...programParams,
  'title',
  'parent_task_id',
  'date',
  'time',
  'recurrence_rule',
  'recurrence_mode',
  'duration_minutes',
  'priority',
  'list',
  'project_id',
  'section_id',
  'notes',
  'subtask',
  'add_tag',
  'remove_tag',
  'is_mit',
  'is_evening',
  'task_kind',
  'task_app',
  'task_after',
  'reminder_minutes',
  'list_color',
  'list_icon',
  'list_checklist_mode',
  'list_pinned',
  'list_check_only_default',
  'list_show_progress',
  'habit_cadence',
  'habit_target',
  'habit_reminder',
  'habit_reminder_time',
  'habit_time_of_day',
  'habit_after',
  'habit_days',
  'habit_weekdays',
  'habit_minutes',
  'habit_pomodoro',
  'habit_pomodoro_subjects',
  'habit_app',
  'habit_emoji',
  'habit_quote',
  'habit_log_status',
  'habit_log_count',
  'day_kind',
  'day_icon',
  'day_weekdays',
  'setting_key',
  'setting_value',
  'rotation_name',
  'rotation_subjects',
  'rotation_focus',
  'rotation_rest',
  'rotation_repeat_mode',
  'rotation_cycles',
  'ordered_ids',
  'diary_date',
  'diary_content',
  'diary_mode',
  'insight_kind',
  'insight_text',
  'note_title',
  'note_text',
  'focus_mode', 'pinned', 'mistake_text', 'fix_plan', 'reviewed', 'query', 'quick_filters',
  // E: planning roles
  'planning_role', 'clear_binding',
  ...ROUTINE_PARAMS, ...SKIN_PARAMS,
  ...WRITING_PARAMS,
] as const;

export type CommandParamKey = typeof COMMAND_PARAM_KEYS[number];

export const COMMAND_LIST_ICONS = [
  'hash',
  'briefcase',
  'home',
  'heart',
  'book',
  'shopping-bag',
  'code',
  'compass',
  'star',
  'zap',
] as const;

export type CommandListIcon = typeof COMMAND_LIST_ICONS[number];
export type CommandHabitTimeOfDay = 'morning' | 'afternoon' | 'evening' | 'anytime';
export type CommandHabitDays = 'all' | DayKind | readonly DayKind[];
export type CommandTaskAfter = TaskLink | 'none';
export type CommandHabitLogStatus = 'completed' | 'skipped' | 'frozen' | 'clear';
export type CommandDayKind = 'work' | 'rest' | 'default' | (string & {});
export type CommandDiaryMode = 'append' | 'replace';
export type CommandInsightKind = 'insight' | 'commitment';
export interface CommandHabitApp { app: string; appLabel: string }
export interface CommandInstalledApp { package: string; label: string }
export interface CommandCustomDayKind { id: string; label: string; shortLabel?: string; builtin?: boolean }

export interface CommandAction {
  /** Proposed in a turn that stays on this phone. So does all that is said about it later. */
  localOnly?: true;
  stepProposal?: Proposal;
  operation?: WorkspaceOperation;
  kind: CommandActionKind;
  taskId: string | null;
  habitId: string | null;
  /** Of a habit to delete: when it was archived, or null in use, as the assistant was asked. */
  habitArchivedAt?: string | null;
  projectId: string | null;
  sectionId: string | 'clear' | null;
  tagId: string | null;
  parentTaskId: string | null;
  title: string | null;
  /** YYYY-MM-DD, 'clear' (update_task only), or null. */
  date: string | 'clear' | null;
  /** Minutes after midnight, 'clear' (update_task only), or null. */
  minutes: number | 'clear' | null;
  /** Validated RRULE string, 'clear' (update_task only), or null. */
  recurrenceRule: string | 'clear' | null;
  recurrenceMode: 'schedule' | 'completion' | null;
  /** 1..1440, 'clear' (update_task only, from 0 or 'clear'), or null. */
  durationMinutes: number | 'clear' | null;
  priority: 1 | 2 | 3 | 4 | null;
  /** Matched list name (existing or same-batch add_list), 'inbox' (미분류), or null. */
  list: string | 'inbox' | null;
  /** Notes text, 'clear' (update_task only), or null. */
  notes: string | 'clear' | null;
  /** update_task: the notes this change was written for. Newer ones are never replaced unseen. */
  notesBefore?: string;
  subtasks: string[];
  addTags: string[];
  removeTags: string[];
  isMit: boolean | null;
  isEvening: boolean | null;
  taskKind?: TaskKind;
  taskApp?: CommandHabitApp | 'clear';
  listCheckOnlyDefault?: boolean;
  /** Task dependency: { kind: 'task' | 'habit', id }, 'none' (update_task only), or null. */
  taskAfter: CommandTaskAfter | null;
  /** Lead minutes (0..43200), 'off' (from -1 or 'off'), or null. */
  reminderMinutes: number | 'off' | null;
  listColor: ListColorId | null;
  listIcon: CommandListIcon | null;
  listChecklistMode: boolean | null;
  listPinned: boolean | null;
  listShowProgress: boolean | null;
  habitCadence: 'daily' | 'weekly' | null;
  habitTarget: number | null;
  /** Normalized 24-hour HH:MM, 'off', or null. */
  habitReminderTime: string | 'off' | null;
  habitTimeOfDay: CommandHabitTimeOfDay | null;
  /** 'wake', an existing habit id, 'new:<earlier add_habit title>', 'none' (update_habit only), or null. */
  habitAfter: string | 'none' | null;
  /** Single day kind id, multi-select array of 2+ ids, 'all' (update_habit only to clear), or null. */
  habitDays: CommandHabitDays | null;
  /** Sorted ISO weekdays 1..7, 'clear' (update_habit only, from [], 'clear', or all 7), or null. */
  habitWeekdays: number[] | 'clear' | null;
  /** Routine duration 1..480, 'clear' (update_habit only, from 0 or 'clear'), or null. */
  habitMinutes: number | 'clear' | null;
  /** Pomodoro step (including multi-subject subjects when paired), 'clear' (update_habit only), or null. */
  habitPomodoro: PomodoroStep | 'clear' | null;
  /** Multi-subject pomodoro override or 'clear' (update_habit only), or null. */
  habitPomodoroSubjects: PomodoroSubject[] | 'clear' | null;
  /** Matched installed app, 'clear' (update_habit only), or null. */
  habitApp: CommandHabitApp | 'clear' | null;
  /** Single emoji (max 8 chars), 'clear' (update_habit only), or null. */
  habitEmoji: string | 'clear' | null;
  /** Habit motivational quote (max 200 chars), 'clear' (update_habit only), or null. */
  habitQuote: string | 'clear' | null;
  habitLogStatus: CommandHabitLogStatus | null;
  /** Integer 1..100 when habitLogStatus === 'completed', else null. */
  habitLogCount: number | null;
  /** Active day-kind id or 'default' (set_day_kind), or active day-kind id (set_weekday_kind). */
  dayKind: CommandDayKind | null;
  /** Non-empty sorted unique ISO weekdays 1..7 for set_weekday_kind. */
  dayWeekdays: number[] | null;
  /** Whitelisted setting key for update_setting. */
  settingKey: SimpleSetting | null;
  /** Validated normalized setting value for update_setting. */
  settingValue: string | null;
  /** Target rotation group ID for update_rotation / delete_rotation. */
  rotationId: string | null;
  /** Name for add_rotation / update_rotation (1..60 chars). */
  rotationName: string | null;
  /** Subjects (2..12 items) for add_rotation / update_rotation. */
  rotationSubjects: PomodoroSubject[] | null;
  /** Focus minutes (1..480) for add_rotation / update_rotation. */
  rotationFocus: number | null;
  /** Rest minutes (0..120) for add_rotation / update_rotation. */
  rotationRest: number | null;
  /** Repeat mode ('loop' | 'cycles') for add_rotation / update_rotation. */
  rotationRepeatMode: RotationRepeatMode | null;
  /** Cycle count (1..12) when rotationRepeatMode === 'cycles'. */
  rotationCycles: number | null;
  /** Validated deduplicated IDs for reorder_habits (habit IDs) or reorder_today (task IDs / 'habit:<id>'). */
  orderedIds: string[];
  /** YYYY-MM-DD for add_diary. */
  diaryDate: string | null;
  /** Diary entry content for add_diary, whole. diaryWritesFit decides whether the day has room. */
  diaryContent: string | null;
  /** 'append' | 'replace' for add_diary. */
  diaryMode: CommandDiaryMode | null;
  /** 'insight' | 'commitment' for add_insight. */
  insightKind: CommandInsightKind | null;
  /** Insight/commitment text (1..MAX_INSIGHT_CHARS) for add_insight. */
  insightText: string | null;
  /** One line and the whole text for add_free_note. One of them can be empty, never both. */
  noteTitle: string | null;
  noteText: string | null;
}

export interface CommandReply {
  autoAdd?: true;
  reply: string;
  /** The lines of `reply` that say what was left out, for where the rest of it is not shown. */
  notice?: string;
  actions: CommandAction[];
}

/** A task's stored notes at the request. `whole`: the assistant was shown all of them. */
export interface SeenNotes { text: string; whole: boolean }

export interface CommandContext {
  taskNotes?: ReadonlyMap<string, SeenNotes>;
  steps?: StepContext;
  stepHabitIds?: ReadonlySet<string>;
  workspace?: Workspace;
  listNames: string[];
  taskIds: string[];
  habitIds: string[];
  /** When each habit was archived, null for one in use. */
  habitArchivedAt?: ReadonlyMap<string, string | null>;
  /** Archived ones shown by name alone: only to be restored or deleted. */
  bareHabitIds?: readonly string[];
  today: Temporal.PlainDate;
  completedTaskIds?: string[];
  projectIds?: string[];
  sectionIds?: string[];
  sectionProjectMap?: Readonly<Record<string, string>>;
  tagIds?: string[];
  tagNames?: string[];
  rotationIds?: readonly string[];
  installedApps?: readonly CommandInstalledApp[];
  taskLinks?: Readonly<Record<string, TaskLink>>;
  dayKinds?: readonly CommandCustomDayKind[];
  hiddenBuiltins?: readonly BuiltinDayKind[];
}

/** True when the notes were edited after the assistant proposed to change them. */
export const notesMoved = (action: Pick<CommandAction, 'notes' | 'notesBefore'>, now: string | null | undefined) =>
  action.notes !== null && action.notesBefore !== undefined && action.notesBefore !== (now ?? '');

export const MAX_COMMAND_ACTIONS = 40;
/** The same as the notes field of the task screen and the server. */
const MAX_TASK_NOTES = 10_000;
const MAX_REMINDER_MINUTES = 43_200;

const COMMAND_KIND_SET = new Set<string>(COMMAND_KINDS);
const AI_SETTING_KEY_SET = new Set<string>(AI_SETTING_KEYS);
const COMMAND_PARAM_KEY_SET = new Set<string>(COMMAND_PARAM_KEYS);
const HABIT_TIME_OF_DAY_VALUES: readonly CommandHabitTimeOfDay[] = ['morning', 'afternoon', 'evening', 'anytime'];
const LIST_COLOR_ID_SET = new Set<string>(LIST_COLORS.map((color) => color.id));
const LIST_ICON_SET = new Set<string>(COMMAND_LIST_ICONS);
const HABIT_LOG_STATUS_SET = new Set<string>(['completed', 'skipped', 'frozen', 'clear']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ADD_TASK_ALLOWED_PARAMS = new Set<CommandParamKey>([
  'title', 'parent_task_id', 'date', 'time', 'recurrence_rule', 'recurrence_mode',
  'duration_minutes', 'priority', 'list', 'project_id', 'section_id', 'notes',
  'subtask', 'add_tag', 'is_mit', 'is_evening', 'task_kind', 'task_app', 'task_after', 'reminder_minutes',
]);

const ADD_HABIT_ALLOWED_PARAMS = new Set<CommandParamKey>([
  'title', 'priority', 'habit_cadence', 'habit_target', 'habit_reminder', 'habit_reminder_time', 'habit_time_of_day',
  'habit_after', 'habit_days', 'habit_weekdays', 'habit_minutes', 'habit_pomodoro',
  'habit_pomodoro_subjects', 'habit_app', 'habit_emoji', 'habit_quote',
]);

type IdResolver = (value: unknown) => string | null;

function createIdResolver(ids: readonly string[] | undefined): IdResolver {
  const exact = new Map<string, string>();
  const uuidLower = new Map<string, string>();
  if (ids) {
    for (const raw of ids) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      if (!exact.has(trimmed)) exact.set(trimmed, trimmed);
      if (UUID_RE.test(trimmed)) {
        const lower = trimmed.toLowerCase();
        if (!uuidLower.has(lower)) uuidLower.set(lower, trimmed);
      }
    }
  }
  return (value: unknown): string | null => {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    const direct = exact.get(trimmed);
    if (direct !== undefined) return direct;
    if (UUID_RE.test(trimmed)) return uuidLower.get(trimmed.toLowerCase()) ?? null;
    return null;
  };
}

function isCommandKind(value: unknown): value is CommandActionKind {
  return typeof value === 'string' && COMMAND_KIND_SET.has(value);
}

function hasNonEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function parseCommandNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || !/^-?\d+(?:\.\d+)?$/.test(trimmed)) return null;
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

function parseCommandInt(value: unknown, min: number, max: number, strictInteger = false): number | null {
  const num = parseCommandNumber(value);
  if (num === null) return null;
  if (strictInteger && !Number.isInteger(num)) return null;
  const rounded = strictInteger ? num : Math.round(num);
  return rounded >= min && rounded <= max ? rounded : null;
}

function parseCommandBool(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'true') return true;
    if (lower === 'false') return false;
  }
  return null;
}

function parseCommandNotes(value: unknown, allowClear: boolean): string | 'clear' | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase() === 'clear') return allowClear ? 'clear' : null;
  return trimmed.slice(0, MAX_TASK_NOTES);
}

function parseCommandDate(value: unknown, allowClear: boolean): string | 'clear' | null {
  if (allowClear && typeof value === 'string' && value.trim().toLowerCase() === 'clear') return 'clear';
  return parseIsoDate(value)?.toString() ?? null;
}

function parseCommandTime(value: unknown, allowClear: boolean): number | 'clear' | null {
  if (allowClear && typeof value === 'string' && value.trim().toLowerCase() === 'clear') return 'clear';
  return parseHHMM(value);
}

// Mirrors `recurrence()` in supabase/functions/api/schedule.ts so schemas.ts stays runnable under node:test in apps/mobile.
const RECURRENCE_PATTERN =
  /^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(?:;INTERVAL=([1-9]|[1-4][0-9]|5[0-2]))?(?:;BYDAY=((?:MO|TU|WE|TH|FR|SA|SU)(?:,(?:MO|TU|WE|TH|FR|SA|SU)){0,6})|(;BYMONTHDAY=-1))?$/;

function isValidRecurrenceRule(rule: string): boolean {
  const match = RECURRENCE_PATTERN.exec(rule);
  if (!match || (match[3] && match[1] !== 'WEEKLY') || (match[4] && match[1] !== 'MONTHLY')) return false;
  if (match[3]) {
    const weekdays = match[3].split(',');
    if (new Set(weekdays).size !== weekdays.length) return false;
  }
  return true;
}

function parseCommandRecurrenceRule(value: unknown, allowClear: boolean): string | 'clear' | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase() === 'clear') return allowClear ? 'clear' : null;
  const normalized = trimmed.replace(/^RRULE:/i, '').replace(/\s+/g, '').toUpperCase();
  return isValidRecurrenceRule(normalized) ? normalized : null;
}

function parseCommandRecurrenceMode(value: unknown): 'schedule' | 'completion' | null {
  if (typeof value !== 'string') return null;
  const lower = value.trim().toLowerCase();
  return lower === 'schedule' || lower === 'completion' ? lower : null;
}

function parseCommandDuration(value: unknown, allowClear: boolean): number | 'clear' | null {
  if (typeof value === 'string' && value.trim().toLowerCase() === 'clear') return allowClear ? 'clear' : null;
  const num = parseCommandNumber(value);
  if (num === null) return null;
  const rounded = Math.round(num);
  if (rounded === 0) return allowClear ? 'clear' : null;
  return rounded >= 1 && rounded <= 24 * 60 ? rounded : null;
}

function parseCommandList(value: unknown, listNames: readonly string[]): string | 'inbox' | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase() === 'inbox' || sameText(trimmed, '미분류')) return 'inbox';
  return listNames.find((name) => sameText(name, trimmed)) ?? null;
}

function parseCommandReminder(value: unknown): number | 'off' | null {
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (!lower) return null;
    if (lower === 'off') return 'off';
  }
  const num = parseCommandNumber(value);
  if (num === null) return null;
  const rounded = Math.round(num);
  if (rounded === -1) return 'off';
  return rounded >= 0 && rounded <= MAX_REMINDER_MINUTES ? rounded : null;
}

function parseListColor(value: unknown): ListColorId | null {
  if (typeof value !== 'string') return null;
  const lower = value.trim().toLowerCase();
  return LIST_COLOR_ID_SET.has(lower) ? (lower as ListColorId) : null;
}

function parseListIcon(value: unknown): CommandListIcon | null {
  if (typeof value !== 'string') return null;
  const lower = value.trim().toLowerCase();
  return LIST_ICON_SET.has(lower) ? (lower as CommandListIcon) : null;
}

function cleanTagName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/\s+/g, ' ').trim().replace(/^@+/, '').trim();
  return cleaned && !isHiddenTag(cleaned) ? cleaned.slice(0, 120) : null;
}

function parseTagValues(rawValues: readonly unknown[], canonicalTags: readonly string[]): { tags: string[]; hadInvalid: boolean } {
  const tags: string[] = [];
  const seen = new Set<string>();
  let hadInvalid = false;

  const addOne = (piece: unknown) => {
    if (typeof piece !== 'string') {
      if (piece !== null && piece !== undefined) hadInvalid = true;
      return;
    }
    const trimmed = piece.trim();
    if (!trimmed) return;
    const cleaned = cleanTagName(trimmed);
    if (!cleaned) {
      hadInvalid = true;
      return;
    }
    const canonical = canonicalTags.find((existing) => sameText(existing, cleaned)) ?? cleaned;
    const key = canonical.toLowerCase();
    if (!seen.has(key) && tags.length < 20) {
      seen.add(key);
      tags.push(canonical);
    }
  };

  for (const raw of rawValues) {
    if (Array.isArray(raw)) {
      for (const entry of raw) {
        if (typeof entry === 'string') {
          for (const part of entry.split(',')) addOne(part);
        } else {
          addOne(entry);
        }
      }
    } else if (typeof raw === 'string') {
      for (const part of raw.split(',')) addOne(part);
    } else if (raw !== null && raw !== undefined) {
      hadInvalid = true;
    }
  }

  return { tags, hadInvalid };
}

function parseTaskAfter(
  value: unknown,
  resolveTaskId: IdResolver,
  resolveHabitId: IdResolver,
  allowNone: boolean,
  selfTaskId?: string | null,
): CommandTaskAfter | null {
  if (isRecord(value)) {
    if (value.kind === 'task') {
      const id = resolveTaskId(value.id);
      return id && id !== selfTaskId ? { kind: 'task', id } : null;
    }
    if (value.kind === 'habit') {
      const id = resolveHabitId(value.id);
      return id ? { kind: 'habit', id } : null;
    }
    return null;
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === 'none' || lower === 'clear') return allowNone ? 'none' : null;
  const taskMatch = /^task:(.+)$/i.exec(trimmed);
  if (taskMatch) {
    const id = resolveTaskId(taskMatch[1]);
    return id && id !== selfTaskId ? { kind: 'task', id } : null;
  }
  const habitMatch = /^habit:(.+)$/i.exec(trimmed);
  if (habitMatch) {
    const id = resolveHabitId(habitMatch[1]);
    return id ? { kind: 'habit', id } : null;
  }
  return null;
}

function parseHabitReminder(value: unknown, allowOff: boolean): string | 'off' | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (allowOff && (lower === 'off' || lower === 'clear')) return 'off';
  const minutes = parseHHMM(trimmed);
  return minutes !== null ? formatHHMM(minutes) : null;
}

function parseHabitTimeOfDay(value: unknown): CommandHabitTimeOfDay | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  return (HABIT_TIME_OF_DAY_VALUES as readonly string[]).includes(trimmed) ? (trimmed as CommandHabitTimeOfDay) : null;
}

function parseHabitAfter(
  value: unknown,
  resolveHabitId: IdResolver,
  earlierNewHabitTitles: readonly string[],
  allowNone: boolean,
  selfId?: string | null,
): string | 'none' | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === 'none') return allowNone ? 'none' : null;
  if (lower === 'wake') return 'wake';
  const newMatch = /^new:(.+)$/i.exec(trimmed);
  if (newMatch) {
    const targetName = cleanText(newMatch[1], 120);
    if (!targetName) return null;
    const matched = earlierNewHabitTitles.find((title) => sameText(title, targetName));
    return matched ? `new:${matched}` : null;
  }
  const resolved = resolveHabitId(trimmed);
  if (resolved && resolved !== selfId) return resolved;
  return null;
}

interface ActiveDayKindEntry {
  id: DayKind;
  labels: string[];
}

const BUILTIN_DAY_KIND_ENTRIES: readonly ActiveDayKindEntry[] = [
  { id: 'work', labels: ['출근하는 날', '출근'] },
  { id: 'rest', labels: ['쉬는 날'] },
];

/**
 * Resolves the active day kinds allowed for this request:
 * - If `dayKinds` carries `DayKindOption` metadata (`builtin: boolean`), it is treated as the complete active set.
 * - Otherwise, built-in `work` and `rest` (excluding any in `hiddenBuiltins`) are included alongside `dayKinds`.
 */
function resolveActiveDayKinds(
  dayKinds?: readonly CommandCustomDayKind[],
  hiddenBuiltins?: readonly BuiltinDayKind[],
): ActiveDayKindEntry[] {
  const hidden = new Set<string>(hiddenBuiltins ?? []);
  const hasExplicitFullList = Boolean(dayKinds?.some((item) => typeof item.builtin === 'boolean'));
  const byId = new Map<string, ActiveDayKindEntry>();

  if (!hasExplicitFullList) {
    for (const builtin of BUILTIN_DAY_KIND_ENTRIES) {
      if (!hidden.has(builtin.id)) {
        byId.set(builtin.id, { id: builtin.id, labels: [...builtin.labels] });
      }
    }
  }

  for (const item of dayKinds ?? []) {
    const id = item.id.trim();
    if (!id || hidden.has(id)) continue;
    const labels: string[] = [];
    if (item.label.trim()) labels.push(item.label.trim());
    if (item.shortLabel?.trim() && !labels.includes(item.shortLabel.trim())) labels.push(item.shortLabel.trim());
    if (id === 'work') {
      if (!labels.includes('출근하는 날')) labels.push('출근하는 날');
      if (!labels.includes('출근')) labels.push('출근');
    } else if (id === 'rest') {
      if (!labels.includes('쉬는 날')) labels.push('쉬는 날');
    }
    byId.set(id, { id, labels });
  }

  return [...byId.values()];
}

function resolveOneDayKind(raw: string, active: readonly ActiveDayKindEntry[]): DayKind | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  const byId = active.find((item) => item.id.toLowerCase() === lower);
  if (byId) return byId.id;
  const byLabel = active.find((item) => item.labels.some((label) => sameText(label, trimmed)));
  return byLabel ? byLabel.id : null;
}

function extractHabitDayTokens(value: unknown): { tokens: string[]; hadInvalid: boolean; isAll: boolean } | null {
  if (Array.isArray(value)) {
    if (value.length === 0) return { tokens: [], hadInvalid: true, isAll: false };
    const tokens: string[] = [];
    let hadInvalid = false;
    for (const entry of value) {
      if (typeof entry !== 'string') {
        hadInvalid = true;
        continue;
      }
      const trimmed = entry.trim();
      if (!trimmed) {
        hadInvalid = true;
        continue;
      }
      if (trimmed.toLowerCase() === 'all' || sameText(trimmed, '모든날')) {
        return { tokens: [], hadInvalid, isAll: true };
      }
      tokens.push(trimmed);
    }
    return { tokens, hadInvalid, isAll: false };
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === 'all' || sameText(trimmed, '모든날')) {
    return { tokens: [], hadInvalid: false, isAll: true };
  }
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return extractHabitDayTokens(parsed);
    } catch {
      // Fall through to lenient bracket/comma parsing (e.g. "[c_jjang, c_day]").
    }
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return { tokens: [], hadInvalid: true, isAll: false };
    const pieces = inner.split(/[,·]+/).map((p) => p.trim().replace(/^["']|["']$/g, '').trim());
    const tokens = pieces.filter(Boolean);
    return { tokens, hadInvalid: tokens.length !== pieces.length, isAll: false };
  }
  if (trimmed.includes(',') || trimmed.includes('·')) {
    const pieces = trimmed.split(/[,·]+/).map((p) => p.trim());
    const tokens = pieces.filter(Boolean);
    return { tokens, hadInvalid: tokens.length === 0 || tokens.length !== pieces.length, isAll: false };
  }
  return { tokens: [trimmed], hadInvalid: false, isAll: false };
}

function parseHabitDays(
  value: unknown,
  allowAll: boolean,
  active: readonly ActiveDayKindEntry[],
): { result: CommandHabitDays | null; hadInvalid: boolean } {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
    return { result: null, hadInvalid: false };
  }
  const extracted = extractHabitDayTokens(value);
  if (!extracted) return { result: null, hadInvalid: true };
  if (extracted.isAll) return { result: allowAll ? 'all' : null, hadInvalid: extracted.hadInvalid };
  if (extracted.tokens.length === 0) return { result: null, hadInvalid: true };

  const resolved: DayKind[] = [];
  let hadInvalid = extracted.hadInvalid;
  for (const token of extracted.tokens) {
    const id = resolveOneDayKind(token, active);
    if (id) resolved.push(id);
    else hadInvalid = true;
  }
  if (resolved.length === 0) return { result: null, hadInvalid: true };

  const activeIds = active.map((entry) => entry.id);
  const normalized = normalizeHabitDays(resolved, activeIds);
  if (!normalized) {
    // Selecting every active day kind collapses to everyday ('all' on update_habit, unrestricted on add_habit).
    return { result: allowAll ? 'all' : null, hadInvalid };
  }
  return { result: normalized, hadInvalid };
}

interface ParsedWeekdayList {
  days: number[];
  hadInvalid: boolean;
  isEmptyExplicit: boolean;
}

function parseWeekdayList(value: unknown): ParsedWeekdayList | null {
  if (Array.isArray(value)) {
    if (value.length === 0) return { days: [], hadInvalid: false, isEmptyExplicit: true };
    const valid: number[] = [];
    let hadInvalid = false;
    for (const entry of value) {
      const day = parseCommandInt(entry, 1, 7, true);
      if (day !== null) valid.push(day);
      else hadInvalid = true;
    }
    return {
      days: [...new Set(valid)].sort((a, b) => a - b),
      hadInvalid,
      isEmptyExplicit: false,
    };
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const lower = trimmed.toLowerCase();
    if (lower === 'clear' || trimmed === '[]') return { days: [], hadInvalid: false, isEmptyExplicit: true };
    const inner = trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed.slice(1, -1).trim() : trimmed;
    if (!inner) return { days: [], hadInvalid: false, isEmptyExplicit: true };
    const tokens = inner.split(/[\s,·/]+/).filter(Boolean);
    const valid: number[] = [];
    let hadInvalid = false;
    for (const token of tokens) {
      if (/^[1-7]$/.test(token)) valid.push(Number(token));
      else hadInvalid = true;
    }
    return {
      days: [...new Set(valid)].sort((a, b) => a - b),
      hadInvalid,
      isEmptyExplicit: false,
    };
  }
  return null;
}

function parseHabitWeekdays(value: unknown, allowClear: boolean): { result: number[] | 'clear' | null; hadInvalid: boolean } {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
    return { result: null, hadInvalid: false };
  }
  const parsed = parseWeekdayList(value);
  if (!parsed) return { result: null, hadInvalid: true };
  if (parsed.isEmptyExplicit) return { result: allowClear ? 'clear' : null, hadInvalid: false };
  if (parsed.days.length === 0) return { result: null, hadInvalid: true };
  const normalized = normalizeWeekdays(parsed.days);
  if (!normalized) return { result: allowClear ? 'clear' : null, hadInvalid: parsed.hadInvalid };
  return { result: normalized, hadInvalid: parsed.hadInvalid };
}

function parseDayWeekdays(value: unknown): number[] | null {
  const parsed = parseWeekdayList(value);
  if (!parsed || parsed.isEmptyExplicit || parsed.hadInvalid || parsed.days.length === 0) return null;
  return parsed.days;
}

function parseHabitMinutes(value: unknown, allowClear: boolean): number | 'clear' | null {
  if (typeof value === 'string' && value.trim().toLowerCase() === 'clear') return allowClear ? 'clear' : null;
  const num = parseCommandNumber(value);
  if (num === null) return null;
  const rounded = Math.round(num);
  if (rounded === 0) return allowClear ? 'clear' : null;
  return rounded >= 1 && rounded <= 480 ? rounded : null;
}

function parseHabitPomodoro(value: unknown, allowClear: boolean): PomodoroStep | 'clear' | null {
  if (isRecord(value)) {
    const normalized = normalizePomodoro(value);
    if (!normalized) return null;
    if ('rounds' in value && value.rounds !== undefined && value.rounds !== null && normalized.rounds === undefined) return null;
    return normalized;
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase() === 'clear') return allowClear ? 'clear' : null;
  const match = /^(\d+)\s*\/\s*(\d+)(?:\s*\/\s*(\d+))?$/.exec(trimmed);
  if (!match) return null;
  const focus = Number(match[1]);
  const rest = Number(match[2]);
  const hasRounds = match[3] !== undefined;
  const rounds = hasRounds ? Number(match[3]) : undefined;
  const normalized = normalizePomodoro(hasRounds ? { focus, rest, rounds } : { focus, rest });
  if (!normalized) return null;
  if (hasRounds && normalized.rounds === undefined) return null;
  return normalized;
}

function parseHabitApp(
  value: unknown,
  installedApps: readonly CommandInstalledApp[] | undefined,
  allowClear: boolean,
): CommandHabitApp | 'clear' | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase() === 'clear') return allowClear ? 'clear' : null;
  if (!installedApps || installedApps.length === 0) return null;
  const byPackage = installedApps.find((entry) => entry.package === trimmed);
  if (byPackage) return { app: byPackage.package, appLabel: byPackage.label };
  const lower = trimmed.toLowerCase();
  const byLabel = installedApps.find((entry) => entry.label.trim().toLowerCase() === lower)
    ?? installedApps.find((entry) => sameText(entry.label, trimmed));
  return byLabel ? { app: byLabel.package, appLabel: byLabel.label } : null;
}

function parseHabitEmoji(value: unknown, allowClear: boolean): string | 'clear' | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase() === 'clear') return allowClear ? 'clear' : null;
  if (/\s/.test(trimmed) || trimmed.length > 8) return null;
  return trimmed;
}

function parseHabitQuote(value: unknown, allowClear: boolean): string | 'clear' | null {
  const cleaned = cleanText(value, 200);
  if (!cleaned) return null;
  if (cleaned.toLowerCase() === 'clear') return allowClear ? 'clear' : null;
  return cleaned;
}

function parseHabitLogStatus(value: unknown): CommandHabitLogStatus | null {
  if (typeof value !== 'string') return null;
  const lower = value.trim().toLowerCase();
  return HABIT_LOG_STATUS_SET.has(lower) ? (lower as CommandHabitLogStatus) : null;
}

function parseDayKind(
  value: unknown,
  allowDefault: boolean,
  active: readonly ActiveDayKindEntry[],
): CommandDayKind | null {
  if (typeof value !== 'string') return null;
  const lower = value.trim().toLowerCase();
  if (allowDefault && (lower === 'default' || lower === 'clear')) return 'default';
  return resolveOneDayKind(value, active);
}

/**
 * Parses comma-separated multi-subject Pomodoro entries: `"과목명"` or `"과목명|분"` (e.g. `"일본어 공부|25, 독서|25"`).
 * A third part links the subject's own app, by package or exact label (`"독서||com.books"`), or `clear` takes it away. `clear` as the minutes is 0: back to the common length.
 * Requires 2..12 valid subjects (each name 1..60 chars, optional integer minutes 1..480); returns null if malformed.
 */
export function parseSubjectsParam(raw: string, installedApps?: readonly CommandInstalledApp[]): PomodoroSubject[] | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(',');
  if (parts.length < 2 || parts.length > MAX_POMODORO_SUBJECTS) return null;
  const subjects: PomodoroSubject[] = [];
  for (const entry of parts) {
    const piece = entry.trim();
    if (!piece) return null;
    const segments = piece.split('|');
    if (segments.length > 3) return null;
    const name = segments[0].replace(/\s+/g, ' ').trim();
    if (!name || name.length > 60) return null;
    const subject: PomodoroSubject = { name };
    if (segments.length === 2 || segments[1]?.trim()) {
      const minutes = segments[1].trim().toLowerCase() === 'clear' ? 0 : parseCommandInt(segments[1], 1, 480, true);
      if (minutes === null) return null;
      subject.minutes = minutes;
    }
    if (segments.length === 3) {
      const app = parseHabitApp(segments[2], installedApps, true);
      if (!app) return null;
      Object.assign(subject, app === 'clear' ? { app } : app);
    }
    subjects.push(subject);
  }
  return subjects.length >= 2 ? subjects : null;
}

const SETTING_THEME_MODES = new Set(['system', 'light', 'dark']);
const SETTING_ACCENTS = new Set(['blue', 'indigo', 'teal', 'amber', 'mono']);
const SETTING_DENSITIES = new Set(['compact', 'default', 'comfortable']);
const SETTING_START_OF_WEEK = new Set(['monday', 'sunday']);
const SETTING_TIME_FORMATS = new Set(['12h', '24h']);
const SETTING_TODAY_HABITS_POSITIONS = new Set(['top', 'bottom', 'list', 'hidden']);
const SETTING_TODAY_BADGE_MODES = new Set(['overdue', 'off']);
const SETTING_STARTUP_TABS = new Set(['index', 'inbox', 'upcoming', 'habits', 'focus', 'growth', 'workout', 'diary', 'last']);
const SETTING_NEW_TASK_DATES = new Set(['today', 'none']);
const SETTING_FOCUS_MODES = new Set(['pomodoro', 'timer', 'stopwatch']);
const SETTING_FOCUS_QUIET = new Set(['hide', 'dnd', 'off']);
const SETTING_FOCUS_SOUND = new Set(['earphones', 'alert', 'off']);
const SETTING_REMINDER_LEADS = new Set([0, 5, 10, 15, 30, 60]);
const SETTING_SWIPE_ACTIONS = new Set(['complete', 'tomorrow', 'schedule', 'focus', 'none']);
const SETTING_SWIPE_RIGHT_SECONDARIES = new Set(['delete', 'schedule', 'tomorrow', 'focus', 'none']);
const SETTING_AI_AUTO_RESET_DAYS = new Set([0, 1, 7, 30]);

function isMeditationSetting(key: AiSettingKey): key is Exclude<AiSettingKey, SimpleSetting> {
  return key.startsWith('meditation_');
}

function parseSettingKey(value: unknown): AiSettingKey | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return AI_SETTING_KEY_SET.has(normalized) ? (normalized as AiSettingKey) : null;
}

function parseSettingEnum(value: unknown, allowed: ReadonlySet<string>): string | null {
  if (typeof value !== 'string') return null;
  const lower = value.trim().toLowerCase();
  return allowed.has(lower) ? lower : null;
}

function parseSettingBoolString(value: unknown): string | null {
  const bool = parseCommandBool(value);
  return bool === null ? null : String(bool);
}

function parseSettingIntString(value: unknown, min: number, max: number): string | null {
  const n = parseCommandInt(value, min, max, true);
  return n === null ? null : String(n);
}

function parseSettingIntSet(value: unknown, allowed: ReadonlySet<number>): string | null {
  const n = parseCommandInt(value, 0, 1000, true);
  return n !== null && allowed.has(n) ? String(n) : null;
}

function parseSettingValue(key: SimpleSetting, value: unknown, allowedListNames: readonly string[]): string | null {
  if (isViewSetting(key)) return parseViewSetting(key, value);
  switch (key) {
    case 'theme_mode':
      return parseSettingEnum(value, SETTING_THEME_MODES);
    case 'accent':
      return parseSettingEnum(value, SETTING_ACCENTS);
    case 'completion_effect':
      return parseSettingEnum(value, new Set(COMPLETION_EFFECTS));
    case 'density':
      return parseSettingEnum(value, SETTING_DENSITIES);
    case 'day_start_hour':
      return parseSettingIntString(value, 0, 5);
    case 'planning_enabled':
    case 'planning_open_on_boot':
    case 'planning_quiet_until_done':
      return parseSettingBoolString(value);
    case 'planning_cutoff_minutes':
      return parseSettingIntString(value, 1, 1439);
    case 'start_of_week':
      return parseSettingEnum(value, SETTING_START_OF_WEEK);
    case 'time_format':
      return parseSettingEnum(value, SETTING_TIME_FORMATS);
    case 'today_habits_position':
      return parseSettingEnum(value, SETTING_TODAY_HABITS_POSITIONS);
    case 'today_badge_mode':
      return parseSettingEnum(value, SETTING_TODAY_BADGE_MODES);
    case 'startup_tab':
      return parseSettingEnum(value, SETTING_STARTUP_TABS);
    case 'quick_add_keep_open':
      return parseSettingBoolString(value);
    case 'quick_add_default_project': {
      if (typeof value !== 'string') return null;
      const trimmed = value.trim();
      if (!trimmed) return null;
      const lower = trimmed.toLowerCase();
      if (lower === 'clear' || lower === 'inbox' || sameText(trimmed, '미분류')) return 'clear';
      return allowedListNames.find((name) => sameText(name, trimmed)) ?? null;
    }
    case 'focus_minutes':
    case 'timer_minutes':
      return parseSettingIntString(value, 1, 480);
    case 'short_break_minutes':
      return parseSettingIntString(value, 1, 60);
    case 'long_break_minutes':
      return parseSettingIntString(value, 1, 90);
    case 'rounds_before_long_break':
      return parseSettingIntString(value, 1, 12);
    case 'auto_next_focus':
      return parseSettingBoolString(value);
    case 'focus_daily_goal_minutes':
      return parseSettingIntString(value, 0, 600);
    case 'focus_keep_awake':
      return parseSettingBoolString(value);
    case 'focus_quiet':
      return parseSettingEnum(value, SETTING_FOCUS_QUIET);
    case 'focus_quiet_breaks':
    case 'focus_quiet_until_routines_done':
    case 'focus_block_until_routines_done':
      return parseSettingBoolString(value);
    case 'focus_sound':
      return parseSettingEnum(value, SETTING_FOCUS_SOUND);
    case 'focus_overlay':
      return parseSettingBoolString(value);
    case 'reminders_enabled':
      return parseSettingBoolString(value);
    case 'reminders_lead_minutes':
      return parseSettingIntSet(value, SETTING_REMINDER_LEADS);
    case 'reminders_all_day_hour':
    case 'reminders_briefing_hour': {
      if (typeof value === 'string') {
        const lower = value.trim().toLowerCase();
        if (lower === 'clear' || lower === 'off') return 'clear';
      }
      return parseSettingIntString(value, 0, 23);
    }
    case 'haptics_enabled':
      return parseSettingBoolString(value);
    case 'swipe_left':
    case 'swipe_right_primary':
      return parseSettingEnum(value, SETTING_SWIPE_ACTIONS);
    case 'swipe_right_secondary':
      return parseSettingEnum(value, SETTING_SWIPE_RIGHT_SECONDARIES);
    case 'ai_auto_reset_days':
      return parseSettingIntSet(value, SETTING_AI_AUTO_RESET_DAYS);
    case 'new_task_date':
      return parseSettingEnum(value, SETTING_NEW_TASK_DATES);
    case 'quick_add_presets':
      return parsePresets(value);
    case 'single_key_shortcuts':
      return parseSettingBoolString(value);
    case 'focus_mode':
      return parseSettingEnum(value, SETTING_FOCUS_MODES);
    case 'plan_day_window': {
      const window = windowOf(value);
      return window && windowText(window);
    }
    default: {
      const exhaustive: never = key;
      return exhaustive;
    }
  }
}

function parseRotationRepeatMode(value: unknown): RotationRepeatMode | null {
  if (typeof value !== 'string') return null;
  const lower = value.trim().toLowerCase();
  return lower === 'loop' || lower === 'cycles' ? lower : null;
}

function parseOrderedIdTokens(value: unknown): string[] | null {
  if (Array.isArray(value)) {
    const tokens = value
      .filter((entry): entry is string => typeof entry === 'string')
      .flatMap((entry) => entry.split(','))
      .map((token) => token.trim())
      .filter(Boolean);
    return tokens.length > 0 ? tokens : null;
  }
  if (typeof value === 'string') {
    const tokens = value.split(',').map((token) => token.trim()).filter(Boolean);
    return tokens.length > 0 ? tokens : null;
  }
  return null;
}

function parseMultilineText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return value.replace(/\r\n?/g, '\n').trim() || null;
}

/** What the reply says about a change left out because this part of it could not be read. */
const UNREAD = {
  subjects: (text: string) => `번갈아 집중 과목과 연결 앱 ‘${text}’ 형식을 읽지 못했어요. 이 변경은 제외했어요.`,
  pomodoro: (text: string) => `뽀모도로 시간 ‘${text}’ 값을 읽지 못했어요. 이 변경은 제외했어요.`,
};

const HABIT_CHANGES = new Set<unknown>(['update_habit', 'archive_habit', 'unarchive_habit', 'log_habit', 'set_habit_reminder',
  ...stepKinds.filter((kind) => kind !== 'list_habit_steps')]);

/** A text past what can be stored is left out whole, never cut, and the reply says so. */
const LEFT_OUT = {
  ...unseenCopy,
  tooMany: `에일리는 한 번에 ${MAX_COMMAND_ACTIONS}개까지만 제안할 수 있어 앞부분만 아래에 담고 나머지는 뺐어요. 이 제안부터 적용하고 남은 건 다시 말해 보세요.`,
  habitDelete: '에일리의 삭제 제안 중 어떤 습관인지 확실하지 않은 것은 뺐어요. 적용 전에 아래 목록을 확인해 보세요.',
  taskNotes: '에일리가 할 일 메모를 끝까지 보지 못해서 메모 수정 제안은 뺐어요. 할 일 화면에서 직접 수정해 보세요.',
  note: '에일리가 쓴 자유노트가 본문 50,000자 또는 제목 200자를 넘어 그 제안은 뺐어요. 더 짧게 써 달라고 다시 말해 보세요.',
  diary: '에일리가 쓴 일기가 너무 길어 그 제안은 뺐어요. 더 짧게 써 달라고 다시 말해 보세요.',
  longInsight: '에일리가 쓴 깨달음이 앱에 담기엔 너무 길어서 그 제안은 뺐어요. 더 짧게 써 달라고 다시 부탁해 보세요.',
};

function parseDiaryMode(value: unknown): CommandDiaryMode | null {
  if (typeof value !== 'string') return null;
  const lower = value.trim().toLowerCase();
  return lower === 'append' || lower === 'replace' ? lower : null;
}

function parseInsightKind(value: unknown): CommandInsightKind | null {
  if (typeof value !== 'string') return null;
  const lower = value.trim().toLowerCase();
  if (lower === 'insight') return 'insight';
  if (lower === 'commitment' || lower === 'resolve') return 'commitment';
  return null;
}

interface ExtractedActionInput {
  targetId: unknown;
  scalars: Map<CommandParamKey, unknown>;
  subtasks: unknown[];
  addTags: unknown[];
  removeTags: unknown[];
  hasUnknownParam: boolean;
  nonEmptyKeys: Set<CommandParamKey>;
}

/** Normalizes both `{ kind, target_id, params: [{ key, value }] }` and legacy flat action objects. */
function extractActionInput(item: Json): ExtractedActionInput {
  const scalars = new Map<CommandParamKey, unknown>();
  const subtasks: unknown[] = [];
  const addTags: unknown[] = [];
  const removeTags: unknown[] = [];
  const nonEmptyKeys = new Set<CommandParamKey>();
  let hasUnknownParam = false;

  if (Array.isArray(item.params)) {
    for (const entry of item.params) {
      if (!isRecord(entry) || typeof entry.key !== 'string') {
        hasUnknownParam = true;
        continue;
      }
      if (!COMMAND_PARAM_KEY_SET.has(entry.key)) {
        hasUnknownParam = true;
        continue;
      }
      const key = entry.key as CommandParamKey;
      const value = entry.value;
      if (key === 'subtask') {
        if (hasNonEmptyValue(value)) {
          subtasks.push(value);
          nonEmptyKeys.add(key);
        }
      } else if (key === 'add_tag') {
        if (hasNonEmptyValue(value)) {
          addTags.push(value);
          nonEmptyKeys.add(key);
        }
      } else if (key === 'remove_tag') {
        if (hasNonEmptyValue(value)) {
          removeTags.push(value);
          nonEmptyKeys.add(key);
        }
      } else if (hasNonEmptyValue(value)) {
        scalars.set(key, value);
        nonEmptyKeys.add(key);
      }
    }
  }

  // Legacy flat fields (only fill keys not already set from `params`).
  for (const key of COMMAND_PARAM_KEYS) {
    if (key === 'subtask' || key === 'add_tag' || key === 'remove_tag') continue;
    if (!scalars.has(key) && key in item && item[key] !== undefined && item[key] !== null) {
      if (key === 'habit_weekdays' && Array.isArray(item[key]) && item[key].length === 0) {
        scalars.set(key, item[key]);
      } else if (hasNonEmptyValue(item[key])) {
        scalars.set(key, item[key]);
        nonEmptyKeys.add(key);
      }
    }
  }

  if (subtasks.length === 0) {
    if (Array.isArray(item.subtasks) && item.subtasks.length > 0) {
      subtasks.push(...item.subtasks);
      nonEmptyKeys.add('subtask');
    } else if (hasNonEmptyValue(item.subtask)) {
      subtasks.push(item.subtask);
      nonEmptyKeys.add('subtask');
    }
  }
  if (addTags.length === 0) {
    if (hasNonEmptyValue(item.add_tags)) {
      addTags.push(item.add_tags);
      nonEmptyKeys.add('add_tag');
    } else if (hasNonEmptyValue(item.add_tag)) {
      addTags.push(item.add_tag);
      nonEmptyKeys.add('add_tag');
    }
  }
  if (removeTags.length === 0) {
    if (hasNonEmptyValue(item.remove_tags)) {
      removeTags.push(item.remove_tags);
      nonEmptyKeys.add('remove_tag');
    } else if (hasNonEmptyValue(item.remove_tag)) {
      removeTags.push(item.remove_tag);
      nonEmptyKeys.add('remove_tag');
    }
  }

  const targetId = hasNonEmptyValue(item.target_id) ? item.target_id : undefined;
  return { targetId, scalars, subtasks, addTags, removeTags, hasUnknownParam, nonEmptyKeys };
}

function emptyCommandAction(kind: CommandActionKind): CommandAction {
  return {
    kind,
    taskId: null,
    habitId: null,
    projectId: null,
    sectionId: null,
    tagId: null,
    parentTaskId: null,
    title: null,
    date: null,
    minutes: null,
    recurrenceRule: null,
    recurrenceMode: null,
    durationMinutes: null,
    priority: null,
    list: null,
    notes: null,
    subtasks: [],
    addTags: [],
    removeTags: [],
    isMit: null,
    isEvening: null,
    taskAfter: null,
    reminderMinutes: null,
    listColor: null,
    listIcon: null,
    listChecklistMode: null,
    listPinned: null,
    listShowProgress: null,
    habitCadence: null,
    habitTarget: null,
    habitReminderTime: null,
    habitTimeOfDay: null,
    habitAfter: null,
    habitDays: null,
    habitWeekdays: null,
    habitMinutes: null,
    habitPomodoro: null,
    habitPomodoroSubjects: null,
    habitApp: null,
    habitEmoji: null,
    habitQuote: null,
    habitLogStatus: null,
    habitLogCount: null,
    dayKind: null,
    dayWeekdays: null,
    settingKey: null,
    settingValue: null,
    rotationId: null,
    rotationName: null,
    rotationSubjects: null,
    rotationFocus: null,
    rotationRest: null,
    rotationRepeatMode: null,
    rotationCycles: null,
    orderedIds: [],
    diaryDate: null,
    diaryContent: null,
    diaryMode: null,
    insightKind: null,
    insightText: null,
    noteTitle: null,
    noteText: null,
  };
}

function canChainHabit(id: string, parentId: string, links: Readonly<Record<string, string | undefined>>): boolean {
  const seen = new Set<string>([id]);
  let cursor: string | undefined = parentId;
  while (cursor) {
    if (seen.has(cursor)) return false;
    seen.add(cursor);
    cursor = links[cursor];
  }
  return true;
}

const COMMAND_JSON = obj({
  intent: {
    type: 'string',
    enum: ['answer', 'clarify', 'suggest', 'apply'],
    description: 'Use apply when asked to carry out a request and ready, suggest for a proposed plan, clarify if details are missing or ambiguous, answer for informational questions.',
  },
  reply: str('Short, natural Korean reply in 해요체 summarizing what was prepared or answering the question.'),
  actions: arr(obj({
    kind: { type: 'string', enum: [...COMMAND_KINDS] },
    target_id: str('Existing entity ID from context (<tasks>, <completed_tasks>, <lists>, <sections>, <tags>, <habits>, <rotations>, <screen_guide>, <screen_state>, <insights>), or empty string "" when not targeting an existing entity.'),
    params: arr(obj({
      key: { type: 'string', enum: [...COMMAND_PARAM_KEYS] },
      value: str('String value for the parameter (e.g. "2026-11-25", "15:00", "2", "true", "1,3,5", "c_jjang,c_day", "25/5/2", "일본어|25, 독서|25", "clear", "off").'),
    })),
  })),
});

/**
 * Structured output schema for AI 자유 부탁.
 * Uses Anthropic's key-value array pattern with ZERO optional parameters and ZERO `anyOf` unions
 * so the compiled grammar never hits Anthropic's 24-optional / 16-union complexity ceiling.
 */
export function commandSchema(context: CommandContext): AiSchema<CommandReply> {
  const normalizedContext: CommandContext = {
    ...context,
    listNames: [...new Set(context.listNames.map((name) => name.trim()).filter(Boolean))],
    taskIds: [...new Set(context.taskIds.map((id) => id.trim()).filter(Boolean))],
    habitIds: [...new Set(context.habitIds.map((id) => id.trim()).filter(Boolean))],
    ...(context.completedTaskIds ? { completedTaskIds: [...new Set(context.completedTaskIds.map((id) => id.trim()).filter(Boolean))] } : {}),
    ...(context.projectIds ? { projectIds: [...new Set(context.projectIds.map((id) => id.trim()).filter(Boolean))] } : {}),
    ...(context.sectionIds ? { sectionIds: [...new Set(context.sectionIds.map((id) => id.trim()).filter(Boolean))] } : {}),
    ...(context.tagIds ? { tagIds: [...new Set(context.tagIds.map((id) => id.trim()).filter(Boolean))] } : {}),
    ...(context.tagNames ? { tagNames: [...new Set(context.tagNames.map((name) => name.trim()).filter(Boolean))] } : {}),
    ...(context.rotationIds ? { rotationIds: [...new Set(context.rotationIds.map((id) => id.trim()).filter(Boolean))] } : {}),
  };

  return {
    json: COMMAND_JSON,
    rootKey: 'actions',
    parse: (raw) => parseCommandReply(raw, normalizedContext),
  };
}

export function parseCommandReply(raw: unknown, context: CommandContext): CommandReply | null {
  if (!isRecord(raw) || !Array.isArray(raw.actions)) return null;

  const {
    listNames,
    taskIds,
    habitIds,
    today,
    completedTaskIds,
    projectIds,
    sectionIds,
    sectionProjectMap,
    tagIds,
    tagNames,
    rotationIds,
    installedApps,
    taskLinks,
  } = context;

  const activeDayKinds = resolveActiveDayKinds(context.dayKinds, context.hiddenBuiltins);
  const todayIso = today.toString();
  const resolveOpenTaskId = createIdResolver(taskIds);
  const resolveCompletedTaskId = createIdResolver(completedTaskIds);
  const bareHabits = new Set(context.bareHabitIds);
  const resolveHabitId = createIdResolver(habitIds.filter((id) => !bareHabits.has(id)));
  const resolveAnyHabitId = createIdResolver(habitIds);
  const resolveProjectId = createIdResolver(projectIds);
  const effectiveSectionIds = sectionIds ?? (sectionProjectMap ? Object.keys(sectionProjectMap) : undefined);
  const resolveSectionId = createIdResolver(effectiveSectionIds);
  const resolveTagId = createIdResolver(tagIds);
  const resolveRotationId = createIdResolver(rotationIds);
  const canonicalTags = tagNames ?? [];

  // Normalize section -> project mapping to canonical IDs.
  const normalizedSectionProject = new Map<string, string>();
  if (sectionProjectMap) {
    for (const [secRaw, projRaw] of Object.entries(sectionProjectMap)) {
      const secId = resolveSectionId(secRaw);
      const projId = resolveProjectId(projRaw) ?? (projectIds === undefined && projRaw.trim() ? projRaw.trim() : null);
      if (secId && projId) normalizedSectionProject.set(secId, projId);
    }
  }

  // First pass: collect valid same-batch `add_list` titles so `add_task`, `update_task`, and `add_section`
  // can reference lists created earlier/in the same reply while still rejecting hallucinated list names.
  const existingListNames = [...new Set(listNames.map((name) => name.trim()).filter(Boolean))];
  const allowedListNames = [...existingListNames];
  for (const item of raw.actions) {
    if (!isRecord(item) || item.kind !== 'add_list') continue;
    const input = extractActionInput(item);
    const title = cleanText(input.scalars.get('title'), 120);
    if (!title || title.toLowerCase() === 'inbox' || sameText(title, '미분류')) continue;
    if (!allowedListNames.some((existing) => sameText(existing, title))) {
      allowedListNames.push(title);
    }
  }

  const workingTaskLinks: Record<string, TaskLink | undefined> = {};
  if (taskLinks) {
    for (const [taskIdRaw, link] of Object.entries(taskLinks)) {
      const fromId = resolveOpenTaskId(taskIdRaw);
      if (!fromId || !link) continue;
      if (link.kind === 'task') {
        const toId = resolveOpenTaskId(link.id);
        if (toId && toId !== fromId) workingTaskLinks[fromId] = { kind: 'task', id: toId };
      } else if (link.kind === 'habit') {
        const toId = resolveHabitId(link.id);
        if (toId) workingTaskLinks[fromId] = { kind: 'habit', id: toId };
      }
    }
  }
  const workingHabitAfter: Record<string, string | undefined> = {};
  const earlierNewHabitTitles: string[] = [];

  const actions: CommandAction[] = [];
  let allAutoAddActionsValid = true;
  const leftOut = new Set<keyof typeof LEFT_OUT>();
  // A change with a part that cannot be read is left out whole, and the reply says which part.
  const unread: string[] = [];
  const leaveOut = (what: keyof typeof UNREAD, value: unknown) => {
    allAutoAddActionsValid = false;
    unread.push(UNREAD[what](String(value).replace(/\s+/g, ' ').trim().slice(0, 200)));
  };

  // Changed and deleted in one reply is a mistake, and only the delete cannot be taken back. Looked for in the whole
  // reply, also in what is left out below.
  const changedHabits = new Set(raw.actions.flatMap((item) => (isRecord(item) && HABIT_CHANGES.has(item.kind)
    ? [resolveAnyHabitId(item.target_id), resolveAnyHabitId(item.habit_id)] : [])));

  for (const item of raw.actions) {
    if (!isRecord(item) || !isCommandKind(item.kind)) continue;
    // Never cut off in silence: the owner would take the first ones for all of them.
    if (actions.length >= MAX_COMMAND_ACTIONS) {
      leftOut.add('tooMany');
      break;
    }
    const { kind } = item;
    // A reading attachment cannot turn a quota into tasks, habits or unrelated writes.
    if (context.workspace?.attachment?.reading && !isReadingKind(kind) && kind !== 'open_screen') continue;
    // Never copy an attached program into an unrelated action or its history.
    if (context.workspace?.attachment?.program && (kind !== 'set_workout_program' || raw.actions.length !== 1)) continue;
    const meditation = (kind === 'update_setting' || kind.endsWith('_focus')) && (
      (Array.isArray(item.params) && item.params.some(p => isRecord(p) && (p.value === 'meditation' ||
        (typeof p.value === 'string' && p.value.startsWith('meditation_'))))) ||
      (!!context.workspace?.meditation?.running && kind.endsWith('_focus')));
    if (meditation && raw.actions.length !== 1) { actions.length = 0; break; }
    if ((meditation || kind === 'set_workout_program') && (!Array.isArray(item.params) ||
      Object.keys(item).some(k => !['kind', 'target_id', 'params'].includes(k)) ||
      item.params.some(p => !isRecord(p) || typeof p.value !== 'string' || !p.value.trim()
        || Object.keys(p).some(k => k !== 'key' && k !== 'value')) ||
      new Set(item.params.map(p => p.key)).size !== item.params.length)) continue;
    const input = extractActionInput(item);
    const getRaw = (key: CommandParamKey) => input.scalars.get(key);
    /** Only a template takes several values under one key among the workspace commands. */
    const repeated = ([['subtask', input.subtasks], ['add_tag', input.addTags]] as const).filter(([, values]) => values.length);
    const base = emptyCommandAction(kind);
    if (kind === 'add_task' || kind === 'update_task') {
      const value = getRaw('task_kind');
      if (value === 'focus' || value === 'check') base.taskKind = value;
      else if (hasNonEmptyValue(value)) continue;
      const app = parseHabitApp(getRaw('task_app'), installedApps, kind === 'update_task');
      if (app) base.taskApp = app;
      else if (kind === 'add_task' && hasNonEmptyValue(getRaw('task_app'))) allAutoAddActionsValid = false;
    }
    if (kind === 'add_list' || kind === 'update_list') {
      const value = getRaw('list_check_only_default');
      const flag = parseCommandBool(value);
      if (flag !== null) base.listCheckOnlyDefault = flag;
      else if (hasNonEmptyValue(value)) continue;
    }

    if ((stepKinds as readonly string[]).includes(kind)) {
      if (!context.steps || typeof item.target_id !== 'string' || !(context.stepHabitIds?.has(item.target_id) ?? habitIds.includes(item.target_id))) continue;
      const op = parseStepOperation(item, context.steps);
      if (!op) continue;
      actions.push({ ...base, habitId: op.habit, date: op.date, stepProposal: op });
    } else if (!input.hasUnknownParam && input.nonEmptyKeys.size === input.scalars.size + (kind === 'add_template' ? repeated.length : 0) && context.workspace
      && (WORKSPACE_KINDS as readonly string[]).includes(kind)) {
      // One reading of the ID for the check and for the change itself.
      const targetId = typeof input.targetId === 'string' ? input.targetId.trim() : input.targetId;
      const unseen = unseenText(kind, targetId, input.scalars, context.workspace, todayIso);
      if (unseen) {
        leftOut.add(unseen);
        continue;
      }
      const operation = parseWorkspaceOperation(kind, targetId,
        repeated.length ? new Map<string, unknown>([...input.scalars, ...repeated]) : input.scalars, context.workspace, todayIso);
      if (operation && 'meditation' in operation && !meditation) continue;
      if (!operation) {
        // The reply may already speak of it as prepared.
        const left = kind === 'delete_focus_record' ? recordCopy.focusMissing : recordCopy.leftOut;
        if (isRecordKind(kind) && !unread.includes(left)) unread.push(left);
        continue;
      }
      if (kind === 'complete_planning' && actions.some(a => a.kind === kind)) continue;
      // E: one planning transition per request, and a day-type undo is submitted alone like a merge.
      const planningStep = (key: string) => ['complete_planning', 'skip_planning', 'accept_planning_draft'].includes(key);
      if (planningStep(kind) && actions.some(a => planningStep(a.kind))) continue;
      if ((kind === 'undo_day_type_change' || kind === 'accept_planning_draft') && raw.actions.length !== 1) continue;
      if ((kind === 'save_planning_draft' || kind === 'set_schedule_feedback') && actions.some(a => a.kind === kind)) continue;
      // Each binding is previewed against the roles as they are now: one change per role, never a swap in one step.
      if (operation.kind === 'bind_planning_habit' && actions.some(a => a.operation?.kind === 'bind_planning_habit'
        && (a.operation.role === operation.role || (!!operation.habitId && a.operation.habitId === operation.habitId)))) continue;
      // Only one foreground destination and one live timer transition make sense per request.
      const destination = (key: string) => key.startsWith('open_') || key === 'search_tasks';
      if (actions.some(a => a.operation && ((destination(kind) && destination(a.kind))
        || (kind.endsWith('_focus') && a.kind.endsWith('_focus'))))) continue;
      actions.push({ ...base, operation });
    } else if (kind === 'add_task') {
      const title = cleanText(getRaw('title'));
      if (!title) continue;

      const rawParent = getRaw('parent_task_id');
      let parentTaskId: string | null = null;
      if (hasNonEmptyValue(rawParent)) {
        parentTaskId = resolveOpenTaskId(rawParent);
        if (!parentTaskId) continue;
      }

      let paramsValid = !input.hasUnknownParam;
      for (const key of input.nonEmptyKeys) {
        if (!ADD_TASK_ALLOWED_PARAMS.has(key)) paramsValid = false;
      }

      const rawTime = getRaw('time');
      const minutes = parseCommandTime(rawTime, false);
      if (hasNonEmptyValue(rawTime) && minutes === null) paramsValid = false;

      const rawRecurrenceRule = getRaw('recurrence_rule');
      const recurrenceRule = parseCommandRecurrenceRule(rawRecurrenceRule, false);
      if (hasNonEmptyValue(rawRecurrenceRule) && recurrenceRule === null) paramsValid = false;

      const rawRecurrenceMode = getRaw('recurrence_mode');
      const recurrenceMode = parseCommandRecurrenceMode(rawRecurrenceMode);
      if (hasNonEmptyValue(rawRecurrenceMode) && recurrenceMode === null) paramsValid = false;

      const rawDate = getRaw('date');
      const parsedDate = parseCommandDate(rawDate, true);
      if (hasNonEmptyValue(rawDate) && parsedDate === null) paramsValid = false;
      const date = parsedDate === 'clear'
        ? (typeof minutes === 'number' || recurrenceRule !== null ? todayIso : null)
        : (parsedDate ?? todayIso);

      const rawDuration = getRaw('duration_minutes');
      const durationMinutes = parseCommandDuration(rawDuration, false);
      if (hasNonEmptyValue(rawDuration) && durationMinutes === null) paramsValid = false;

      const rawPriority = getRaw('priority');
      const priority = parseCommandInt(rawPriority, 1, 4, true) as 1 | 2 | 3 | 4 | null;
      if (hasNonEmptyValue(rawPriority) && priority === null) paramsValid = false;

      const rawList = getRaw('list');
      const listName = parseCommandList(rawList, allowedListNames);
      if (hasNonEmptyValue(rawList) && listName === null) paramsValid = false;

      const rawProjectId = getRaw('project_id');
      let projectId = listName === 'inbox' ? null : resolveProjectId(rawProjectId);
      if (hasNonEmptyValue(rawProjectId) && projectId === null) paramsValid = false;

      const rawSectionId = getRaw('section_id');
      let sectionId: string | null = null;
      if (hasNonEmptyValue(rawSectionId)) {
        const resolvedSection = resolveSectionId(rawSectionId);
        if (!resolvedSection || listName === 'inbox') {
          paramsValid = false;
        } else {
          const mappedProject = normalizedSectionProject.get(resolvedSection);
          if (projectId && mappedProject && mappedProject !== projectId) {
            paramsValid = false;
          } else {
            sectionId = resolvedSection;
            if (!projectId && listName === null && mappedProject) {
              projectId = mappedProject;
            }
          }
        }
      }

      const rawNotes = getRaw('notes');
      const notes = parseCommandNotes(rawNotes, false);
      if (hasNonEmptyValue(rawNotes) && notes === null) paramsValid = false;

      // A subtask is saved without its own subtasks, so the proposal must not show them.
      const wanted = input.subtasks.map((sub) => cleanText(sub)).filter((sub): sub is string => !!sub).slice(0, 20);
      const subtasks = parentTaskId ? [] : wanted;
      if (wanted.length > subtasks.length) paramsValid = false;
      const { tags: addTags, hadInvalid: badAddTags } = parseTagValues(input.addTags, canonicalTags);
      if (badAddTags) paramsValid = false;

      const rawMit = getRaw('is_mit');
      const isMit = parseCommandBool(rawMit);
      if (hasNonEmptyValue(rawMit) && isMit === null) paramsValid = false;

      const rawEvening = getRaw('is_evening');
      const isEvening = parseCommandBool(rawEvening);
      if (hasNonEmptyValue(rawEvening) && isEvening === null) paramsValid = false;

      const rawTaskAfter = getRaw('task_after');
      const taskAfter = parseTaskAfter(rawTaskAfter, resolveOpenTaskId, resolveHabitId, false);
      if (hasNonEmptyValue(rawTaskAfter) && taskAfter === null) {
        const lower = typeof rawTaskAfter === 'string' ? rawTaskAfter.trim().toLowerCase() : '';
        if (lower !== 'none') paramsValid = false;
      }

      const rawReminder = getRaw('reminder_minutes');
      const reminderMinutes = parseCommandReminder(rawReminder);
      if (hasNonEmptyValue(rawReminder) && reminderMinutes === null) paramsValid = false;

      if (!paramsValid) allAutoAddActionsValid = false;

      actions.push({
        ...base,
        parentTaskId,
        title,
        date,
        minutes,
        recurrenceRule,
        recurrenceMode,
        durationMinutes,
        priority,
        list: listName,
        projectId,
        sectionId,
        notes,
        subtasks,
        addTags,
        isMit,
        isEvening,
        taskAfter,
        reminderMinutes,
      });
    } else if (kind === 'update_task') {
      const taskId = resolveOpenTaskId(input.targetId ?? item.task_id);
      if (!taskId) continue;

      const title = cleanText(getRaw('title'));
      const date = parseCommandDate(getRaw('date'), true);
      const minutes = date === 'clear' ? null : parseCommandTime(getRaw('time'), true);
      const recurrenceRule = parseCommandRecurrenceRule(getRaw('recurrence_rule'), true);
      const recurrenceMode = parseCommandRecurrenceMode(getRaw('recurrence_mode'));
      const durationMinutes = parseCommandDuration(getRaw('duration_minutes'), true);
      const priority = parseCommandInt(getRaw('priority'), 1, 4, true) as 1 | 2 | 3 | 4 | null;
      const listName = parseCommandList(getRaw('list'), allowedListNames);
      let projectId = listName === 'inbox' ? null : resolveProjectId(getRaw('project_id'));

      const rawSection = getRaw('section_id');
      let sectionId: string | 'clear' | null = null;
      if (typeof rawSection === 'string' && rawSection.trim().toLowerCase() === 'clear') {
        sectionId = 'clear';
      } else if (listName !== 'inbox' && hasNonEmptyValue(rawSection)) {
        const resolvedSection = resolveSectionId(rawSection);
        if (resolvedSection) {
          const mappedProject = normalizedSectionProject.get(resolvedSection);
          if (!projectId || !mappedProject || mappedProject === projectId) {
            sectionId = resolvedSection;
            if (!projectId && listName === null && mappedProject) {
              projectId = mappedProject;
            }
          }
        }
      }

      const notes = parseCommandNotes(getRaw('notes'), true);
      const seenNotes = notes === null ? undefined : context.taskNotes?.get(taskId);
      if (seenNotes && !seenNotes.whole && notes !== 'clear') {
        leftOut.add('taskNotes');
        continue;
      }
      const subtasks = input.subtasks.map((sub) => cleanText(sub)).filter((sub): sub is string => !!sub).slice(0, 20);
      const { tags: addTags } = parseTagValues(input.addTags, canonicalTags);
      const { tags: removeTags } = parseTagValues(input.removeTags, canonicalTags);
      const isMit = parseCommandBool(getRaw('is_mit'));
      const isEvening = parseCommandBool(getRaw('is_evening'));

      let taskAfter = parseTaskAfter(getRaw('task_after'), resolveOpenTaskId, resolveHabitId, true, taskId);
      if (taskAfter && taskAfter !== 'none' && taskAfter.kind === 'task') {
        if (!canFollowTask(taskId, taskAfter.id, workingTaskLinks)) {
          taskAfter = null;
        }
      }

      const reminderMinutes = parseCommandReminder(getRaw('reminder_minutes'));

      const hasChange = title !== null || date !== null || minutes !== null || recurrenceRule !== null
        || recurrenceMode !== null || durationMinutes !== null || priority !== null || listName !== null
        || projectId !== null || sectionId !== null || notes !== null || subtasks.length > 0
        || addTags.length > 0 || removeTags.length > 0 || isMit !== null || isEvening !== null
        || taskAfter !== null || reminderMinutes !== null || base.taskKind !== undefined
        || base.taskApp !== undefined;
      if (!hasChange) continue;

      if (taskAfter === 'none') delete workingTaskLinks[taskId];
      else if (taskAfter) workingTaskLinks[taskId] = taskAfter;

      actions.push({
        ...base,
        taskId,
        title,
        date,
        minutes,
        recurrenceRule,
        recurrenceMode,
        durationMinutes,
        priority,
        list: listName,
        projectId,
        sectionId,
        notes,
        ...(seenNotes ? { notesBefore: seenNotes.text } : {}),
        subtasks,
        addTags,
        removeTags,
        isMit,
        isEvening,
        taskAfter,
        reminderMinutes,
      });
    } else if (kind === 'complete_task' || kind === 'skip_task_occurrence' || kind === 'promote_subtask') {
      const taskId = resolveOpenTaskId(input.targetId ?? item.task_id);
      if (!taskId) continue;
      actions.push({ ...base, taskId });
    } else if (kind === 'reopen_task') {
      const taskId = resolveCompletedTaskId(input.targetId ?? item.task_id);
      if (!taskId) continue;
      actions.push({ ...base, taskId });
    } else if (kind === 'reschedule_overdue') {
      actions.push({ ...base });
    } else if (kind === 'delete_task') {
      const rawTarget = input.targetId ?? item.task_id;
      const taskId = resolveOpenTaskId(rawTarget) ?? resolveCompletedTaskId(rawTarget);
      if (!taskId) continue;
      actions.push({ ...base, taskId });
    } else if (kind === 'add_list') {
      const title = cleanText(getRaw('title'), 120);
      if (!title || title.toLowerCase() === 'inbox' || sameText(title, '미분류')) continue;
      actions.push({
        ...base,
        title,
        listColor: parseListColor(getRaw('list_color')),
        listIcon: parseListIcon(getRaw('list_icon')),
        listChecklistMode: parseCommandBool(getRaw('list_checklist_mode')),
        listPinned: parseCommandBool(getRaw('list_pinned')),
        listShowProgress: parseCommandBool(getRaw('list_show_progress')),
      });
    } else if (kind === 'update_list') {
      const projectId = resolveProjectId(input.targetId ?? getRaw('project_id') ?? item.project_id);
      if (!projectId) continue;
      const rawTitle = cleanText(getRaw('title'), 120);
      const title = rawTitle && rawTitle.toLowerCase() !== 'inbox' && !sameText(rawTitle, '미분류') ? rawTitle : null;
      const listColor = parseListColor(getRaw('list_color'));
      const listIcon = parseListIcon(getRaw('list_icon'));
      const listChecklistMode = parseCommandBool(getRaw('list_checklist_mode'));
      const listPinned = parseCommandBool(getRaw('list_pinned'));
      const listShowProgress = parseCommandBool(getRaw('list_show_progress'));
      const hasChange = title !== null || listColor !== null || listIcon !== null
        || listChecklistMode !== null || listPinned !== null || listShowProgress !== null || base.listCheckOnlyDefault !== undefined;
      if (!hasChange) continue;
      actions.push({
        ...base,
        projectId,
        title,
        listColor,
        listIcon,
        listChecklistMode,
        listPinned,
        listShowProgress,
      });
    } else if (kind === 'delete_list') {
      const projectId = resolveProjectId(input.targetId ?? getRaw('project_id') ?? item.project_id);
      if (!projectId) continue;
      actions.push({ ...base, projectId });
    } else if (kind === 'add_section') {
      const title = cleanText(getRaw('title'), 120);
      if (!title) continue;
      const projectId = resolveProjectId(input.targetId ?? getRaw('project_id') ?? item.project_id);
      const parsedList = parseCommandList(getRaw('list'), allowedListNames);
      const listName = parsedList && parsedList !== 'inbox' ? parsedList : null;
      if (!projectId && !listName) continue;
      actions.push({
        ...base,
        projectId,
        list: listName,
        title,
      });
    } else if (kind === 'update_section') {
      const sectionId = resolveSectionId(input.targetId ?? getRaw('section_id') ?? item.section_id);
      const title = cleanText(getRaw('title'), 120);
      if (!sectionId || !title) continue;
      actions.push({ ...base, sectionId, title });
    } else if (kind === 'delete_section') {
      const sectionId = resolveSectionId(input.targetId ?? getRaw('section_id') ?? item.section_id);
      if (!sectionId) continue;
      actions.push({ ...base, sectionId });
    } else if (kind === 'add_tag') {
      const title = cleanTagName(getRaw('title'));
      if (!title) continue;
      actions.push({ ...base, title });
    } else if (kind === 'update_tag') {
      const tagId = resolveTagId(input.targetId ?? item.tag_id);
      const title = cleanTagName(getRaw('title'));
      if (!tagId || !title) continue;
      actions.push({ ...base, tagId, title });
    } else if (kind === 'delete_tag') {
      const tagId = resolveTagId(input.targetId ?? item.tag_id);
      if (!tagId) continue;
      actions.push({ ...base, tagId });
    } else if (kind === 'add_habit') {
      const title = cleanText(getRaw('title'), 120);
      if (!title) continue;

      let paramsValid = !input.hasUnknownParam;
      for (const key of input.nonEmptyKeys) {
        if (!ADD_HABIT_ALLOWED_PARAMS.has(key)) paramsValid = false;
      }

      const rawCadence = getRaw('habit_cadence');
      const cadenceLower = typeof rawCadence === 'string' ? rawCadence.trim().toLowerCase() : '';
      if (hasNonEmptyValue(rawCadence) && cadenceLower !== 'daily' && cadenceLower !== 'weekly') {
        paramsValid = false;
      }
      const habitCadence: 'daily' | 'weekly' = cadenceLower === 'weekly' ? 'weekly' : 'daily';
      const maxTarget = habitCadence === 'weekly' ? 7 : 20;

      const rawTarget = getRaw('habit_target');
      const habitTarget = parseCommandInt(rawTarget, 1, maxTarget, true);
      if (hasNonEmptyValue(rawTarget) && habitTarget === null) paramsValid = false;

      const rawReminder = hasNonEmptyValue(getRaw('habit_reminder')) ? getRaw('habit_reminder') : getRaw('habit_reminder_time');
      const habitReminderTime = parseHabitReminder(rawReminder, false);
      if (hasNonEmptyValue(rawReminder) && habitReminderTime === null) {
        const lower = typeof rawReminder === 'string' ? rawReminder.trim().toLowerCase() : '';
        if (lower !== 'clear' && lower !== 'off') paramsValid = false;
      }

      const rawTimeOfDay = getRaw('habit_time_of_day');
      const habitTimeOfDay = parseHabitTimeOfDay(rawTimeOfDay);
      if (hasNonEmptyValue(rawTimeOfDay) && habitTimeOfDay === null) paramsValid = false;

      const rawAfter = getRaw('habit_after');
      const habitAfter = parseHabitAfter(rawAfter, resolveHabitId, earlierNewHabitTitles, false);
      if (hasNonEmptyValue(rawAfter) && habitAfter === null) {
        const lower = typeof rawAfter === 'string' ? rawAfter.trim().toLowerCase() : '';
        if (lower !== 'none') paramsValid = false;
      }

      const rawDays = getRaw('habit_days');
      const { result: habitDays, hadInvalid: badHabitDays } = parseHabitDays(rawDays, false, activeDayKinds);
      if (badHabitDays) paramsValid = false;

      const rawPriority = getRaw('priority');
      const priority = parseCommandInt(rawPriority, 1, 4, true) as CommandAction['priority'];
      if (hasNonEmptyValue(rawPriority) && priority === null) paramsValid = false;

      const rawWeekdays = getRaw('habit_weekdays');
      const { result: habitWeekdays, hadInvalid: badWeekdays } = parseHabitWeekdays(rawWeekdays, false);
      if (badWeekdays) paramsValid = false;

      const rawMinutes = getRaw('habit_minutes');
      const habitMinutes = parseHabitMinutes(rawMinutes, false);
      if (hasNonEmptyValue(rawMinutes) && habitMinutes === null) paramsValid = false;

      const rawPomodoro = getRaw('habit_pomodoro');
      let habitPomodoro = parseHabitPomodoro(rawPomodoro, false);
      if (hasNonEmptyValue(rawPomodoro) && habitPomodoro === null) paramsValid = false;

      const rawPomodoroSubjects = getRaw('habit_pomodoro_subjects');
      let habitPomodoroSubjects: PomodoroSubject[] | null = null;
      if (hasNonEmptyValue(rawPomodoroSubjects)) {
        const lower = typeof rawPomodoroSubjects === 'string' ? rawPomodoroSubjects.trim().toLowerCase() : '';
        if (lower !== 'clear') {
          const parsedSubjects = typeof rawPomodoroSubjects === 'string' ? parseSubjectsParam(rawPomodoroSubjects, installedApps) : null;
          if (!parsedSubjects) {
            leaveOut('subjects', rawPomodoroSubjects);
            continue;
          } else {
            habitPomodoroSubjects = parsedSubjects;
            const basePomo = habitPomodoro && habitPomodoro !== 'clear' ? habitPomodoro : { focus: 25, rest: 5 };
            habitPomodoro = normalizePomodoro({ ...basePomo, subjects: parsedSubjects }) ?? { ...basePomo, subjects: parsedSubjects };
          }
        }
      }

      const rawApp = getRaw('habit_app');
      const habitApp = parseHabitApp(rawApp, installedApps, false);
      if (hasNonEmptyValue(rawApp) && habitApp === null) paramsValid = false;

      const rawEmoji = getRaw('habit_emoji');
      const habitEmoji = parseHabitEmoji(rawEmoji, false);
      if (hasNonEmptyValue(rawEmoji) && habitEmoji === null) paramsValid = false;

      const rawQuote = getRaw('habit_quote');
      const habitQuote = parseHabitQuote(rawQuote, false);
      if (hasNonEmptyValue(rawQuote) && habitQuote === null) paramsValid = false;

      if (!paramsValid) allAutoAddActionsValid = false;

      earlierNewHabitTitles.push(title);
      actions.push({
        ...base,
        title,
        habitCadence,
        habitTarget,
        habitReminderTime,
        habitTimeOfDay,
        habitAfter,
        habitDays,
        habitWeekdays,
        priority,
        habitMinutes,
        habitPomodoro,
        habitPomodoroSubjects,
        habitApp,
        habitEmoji,
        habitQuote,
      });
    } else if (kind === 'update_habit') {
      const habitId = resolveHabitId(input.targetId ?? item.habit_id);
      if (!habitId) continue;

      const title = cleanText(getRaw('title'), 120);
      const rawCadence = getRaw('habit_cadence');
      const cadenceLower = typeof rawCadence === 'string' ? rawCadence.trim().toLowerCase() : '';
      const habitCadence: 'daily' | 'weekly' | null = cadenceLower === 'daily' || cadenceLower === 'weekly' ? cadenceLower : null;
      const habitTarget = parseCommandInt(getRaw('habit_target'), 1, habitCadence === 'weekly' ? 7 : 20, true);
      const habitTimeOfDay = parseHabitTimeOfDay(getRaw('habit_time_of_day'));
      let habitAfter = parseHabitAfter(getRaw('habit_after'), resolveHabitId, earlierNewHabitTitles, true, habitId);
      if (habitAfter && habitAfter !== 'none' && habitAfter !== 'wake' && !habitAfter.startsWith('new:')) {
        if (!canChainHabit(habitId, habitAfter, workingHabitAfter)) {
          habitAfter = null;
        }
      }
      const { result: habitDays } = parseHabitDays(getRaw('habit_days'), true, activeDayKinds);
      const priority = parseCommandInt(getRaw('priority'), 1, 4, true) as CommandAction['priority'];
      const { result: habitWeekdays } = parseHabitWeekdays(getRaw('habit_weekdays'), true);
      const habitMinutes = parseHabitMinutes(getRaw('habit_minutes'), true);
      // Without habit_pomodoro the lengths the habit has stay, and without subjects its subjects do: see nextPomodoro.
      const rawPomodoro = getRaw('habit_pomodoro');
      const habitPomodoro = parseHabitPomodoro(rawPomodoro, true);
      if (hasNonEmptyValue(rawPomodoro) && !habitPomodoro) {
        leaveOut('pomodoro', rawPomodoro);
        continue;
      }
      const rawPomodoroSubjects = getRaw('habit_pomodoro_subjects');
      let habitPomodoroSubjects: PomodoroSubject[] | 'clear' | null = null;
      if (typeof rawPomodoroSubjects === 'string' && rawPomodoroSubjects.trim()) {
        if (rawPomodoroSubjects.trim().toLowerCase() === 'clear') {
          habitPomodoroSubjects = 'clear';
        } else {
          habitPomodoroSubjects = parseSubjectsParam(rawPomodoroSubjects, installedApps);
          if (!habitPomodoroSubjects) {
            leaveOut('subjects', rawPomodoroSubjects);
            continue;
          }
        }
      }
      const habitApp = parseHabitApp(getRaw('habit_app'), installedApps, true);
      const habitEmoji = parseHabitEmoji(getRaw('habit_emoji'), true);
      const habitQuote = parseHabitQuote(getRaw('habit_quote'), true);
      const rawReminder = hasNonEmptyValue(getRaw('habit_reminder')) ? getRaw('habit_reminder') : getRaw('habit_reminder_time');
      const habitReminderTime = parseHabitReminder(rawReminder, true);

      const hasChange = title !== null || priority !== null || habitCadence !== null || habitTarget !== null || habitTimeOfDay !== null
        || habitAfter !== null || habitDays !== null || habitWeekdays !== null || habitMinutes !== null
        || habitPomodoro !== null || habitPomodoroSubjects !== null || habitApp !== null || habitEmoji !== null
        || habitQuote !== null || habitReminderTime !== null;
      if (!hasChange) continue;

      if (habitAfter === 'none' || habitAfter === 'wake') delete workingHabitAfter[habitId];
      else if (habitAfter && !habitAfter.startsWith('new:')) workingHabitAfter[habitId] = habitAfter;

      actions.push({
        ...base,
        habitId,
        title,
        habitCadence,
        habitTarget,
        habitTimeOfDay,
        habitAfter,
        habitDays,
        habitWeekdays,
        priority,
        habitMinutes,
        habitPomodoro,
        habitPomodoroSubjects,
        habitApp,
        habitEmoji,
        habitQuote,
        habitReminderTime,
      });
    } else if (kind === 'log_habit') {
      const habitId = resolveHabitId(input.targetId ?? item.habit_id);
      const habitLogStatus = parseHabitLogStatus(getRaw('habit_log_status'));
      if (!habitId || !habitLogStatus) continue;

      const rawDate = getRaw('date');
      let date = todayIso;
      if (hasNonEmptyValue(rawDate)) {
        const parsed = parseIsoDate(rawDate)?.toString() ?? null;
        if (!parsed || parsed > todayIso) continue;
        date = parsed;
      }

      const habitLogCount = habitLogStatus === 'completed'
        ? parseCommandInt(getRaw('habit_log_count'), 1, 100, true)
        : null;

      actions.push({
        ...base,
        habitId,
        date,
        habitLogStatus,
        habitLogCount,
      });
    } else if (kind === 'delete_habit') {
      const habitId = resolveAnyHabitId(input.targetId ?? item.habit_id);
      // Named twice, one of the two was meant for another habit.
      if (!habitId || changedHabits.has(habitId) || actions.some((action) => action.kind === kind && action.habitId === habitId)) {
        leftOut.add('habitDelete');
        continue;
      }
      const archivedAt = context.habitArchivedAt?.get(habitId);
      actions.push({ ...base, habitId, ...(archivedAt !== undefined ? { habitArchivedAt: archivedAt } : {}) });
    } else if (kind === 'archive_habit' || kind === 'unarchive_habit') {
      const habitId = (kind === 'archive_habit' ? resolveHabitId : resolveAnyHabitId)(input.targetId ?? item.habit_id);
      if (!habitId) continue;
      actions.push({ ...base, habitId });
    } else if (kind === 'set_habit_reminder') {
      const habitId = resolveHabitId(input.targetId ?? item.habit_id);
      const rawReminder = hasNonEmptyValue(getRaw('habit_reminder')) ? getRaw('habit_reminder') : getRaw('habit_reminder_time');
      const habitReminderTime = parseHabitReminder(rawReminder, true);
      if (!habitId || !habitReminderTime) continue;
      actions.push({
        ...base,
        habitId,
        habitReminderTime,
      });
    } else if (kind === 'set_day_kind') {
      const dayKind = parseDayKind(getRaw('day_kind'), true, activeDayKinds);
      if (!dayKind) continue;
      const rawDate = getRaw('date');
      let date = todayIso;
      if (hasNonEmptyValue(rawDate)) {
        const parsed = parseIsoDate(rawDate)?.toString() ?? null;
        if (!parsed) continue;
        date = parsed;
      }
      actions.push({ ...base, date, dayKind });
    } else if (kind === 'set_weekday_kind') {
      const dayKind = parseDayKind(getRaw('day_kind'), false, activeDayKinds);
      const rawWeekdays = hasNonEmptyValue(getRaw('day_weekdays')) ? getRaw('day_weekdays') : getRaw('habit_weekdays');
      const dayWeekdays = parseDayWeekdays(rawWeekdays);
      if (!dayKind || !dayWeekdays) continue;
      actions.push({ ...base, dayKind, dayWeekdays });
    } else if (kind === 'update_setting') {
      const settingKey = parseSettingKey(getRaw('setting_key'));
      if (!settingKey) continue;
      if (isMeditationSetting(settingKey)) {
        if (!meditation || !context.workspace || input.hasUnknownParam || input.nonEmptyKeys.size !== 2 ||
          (input.targetId !== undefined && typeof input.targetId !== 'string')) continue;
        const operation = parseMeditation(kind, input.targetId ?? '', input.scalars, context.workspace);
        if (operation) actions.push({ ...base, operation });
        continue;
      }
      const settingValue = parseSettingValue(settingKey, getRaw('setting_value'), allowedListNames);
      if (settingValue === null) continue;
      if (settingKey.startsWith('planning_')) {
        const planning = context.workspace?.planning;
        if (!planning || input.targetId || input.hasUnknownParam || input.nonEmptyKeys.size !== 2 ||
          actions.some(a => a.settingKey === settingKey)) continue;
        if (settingKey === 'planning_cutoff_minutes' && !validCutoff(Number(settingValue), planning.hour)) continue;
      }
      actions.push({ ...base, settingKey, settingValue });
    } else if (kind === 'add_rotation') {
      const rotationName = cleanText(getRaw('rotation_name') ?? getRaw('title'), 60);
      const rawSubjects = getRaw('rotation_subjects');
      const rotationSubjects = typeof rawSubjects === 'string' ? parseSubjectsParam(rawSubjects, installedApps) : null;
      if (hasNonEmptyValue(rawSubjects) && !rotationSubjects) leaveOut('subjects', rawSubjects);
      if (!rotationName || !rotationSubjects) continue;

      const rawFocus = getRaw('rotation_focus');
      const parsedFocus = parseCommandInt(rawFocus, 1, 480, true);
      if (hasNonEmptyValue(rawFocus) && parsedFocus === null) continue;
      const rotationFocus = parsedFocus ?? 25;

      const rawRest = getRaw('rotation_rest');
      const parsedRest = parseCommandInt(rawRest, 0, 120, true);
      if (hasNonEmptyValue(rawRest) && parsedRest === null) continue;
      const rotationRest = parsedRest ?? 5;

      const rawRepeatMode = getRaw('rotation_repeat_mode');
      const parsedRepeatMode = parseRotationRepeatMode(rawRepeatMode);
      if (hasNonEmptyValue(rawRepeatMode) && parsedRepeatMode === null) continue;

      const rawCycles = getRaw('rotation_cycles');
      const parsedCycles = parseCommandInt(rawCycles, 1, 12, true);
      if (hasNonEmptyValue(rawCycles) && parsedCycles === null) continue;

      const rotationRepeatMode: RotationRepeatMode = parsedRepeatMode ?? (parsedCycles !== null ? 'cycles' : 'loop');
      const rotationCycles = rotationRepeatMode === 'cycles' ? (parsedCycles ?? 1) : null;
      actions.push({
        ...base,
        rotationName,
        rotationSubjects,
        rotationFocus,
        rotationRest,
        rotationRepeatMode,
        rotationCycles,
      });
    } else if (kind === 'update_rotation') {
      const rotationId = resolveRotationId(input.targetId ?? item.rotation_id);
      if (!rotationId) continue;

      const rotationName = cleanText(getRaw('rotation_name') ?? getRaw('title'), 60);
      const rawSubjects = getRaw('rotation_subjects');
      const rotationSubjects = typeof rawSubjects === 'string' ? parseSubjectsParam(rawSubjects, installedApps) : null;
      if (hasNonEmptyValue(rawSubjects) && !rotationSubjects) {
        leaveOut('subjects', rawSubjects);
        continue;
      }
      const rotationFocus = parseCommandInt(getRaw('rotation_focus'), 1, 480, true);
      const rotationRest = parseCommandInt(getRaw('rotation_rest'), 0, 120, true);
      const rotationRepeatMode = parseRotationRepeatMode(getRaw('rotation_repeat_mode'));
      const rotationCycles = rotationRepeatMode === 'loop' ? null : parseCommandInt(getRaw('rotation_cycles'), 1, 12, true);

      const hasChange = rotationName !== null || rotationSubjects !== null || rotationFocus !== null
        || rotationRest !== null || rotationRepeatMode !== null || rotationCycles !== null;
      if (!hasChange) continue;

      actions.push({
        ...base,
        rotationId,
        rotationName,
        rotationSubjects,
        rotationFocus,
        rotationRest,
        rotationRepeatMode,
        rotationCycles,
      });
    } else if (kind === 'delete_rotation') {
      const rotationId = resolveRotationId(input.targetId ?? item.rotation_id);
      if (!rotationId) continue;
      actions.push({ ...base, rotationId });
    } else if (kind === 'reorder_habits') {
      const tokens = parseOrderedIdTokens(getRaw('ordered_ids'));
      if (!tokens) continue;
      const orderedIds: string[] = [];
      const seen = new Set<string>();
      for (const token of tokens) {
        const id = resolveHabitId(token);
        if (id && !seen.has(id)) {
          seen.add(id);
          orderedIds.push(id);
        }
      }
      if (orderedIds.length < 2) continue;
      actions.push({ ...base, orderedIds });
    } else if (kind === 'reorder_today') {
      const tokens = parseOrderedIdTokens(getRaw('ordered_ids'));
      if (!tokens) continue;
      const orderedIds: string[] = [];
      const seen = new Set<string>();
      for (const token of tokens) {
        const habitMatch = /^habit:(.+)$/i.exec(token);
        let key: string | null = null;
        if (habitMatch) {
          const habitId = resolveHabitId(habitMatch[1]);
          if (habitId) key = `habit:${habitId}`;
        } else {
          key = resolveOpenTaskId(token);
        }
        if (key && !seen.has(key)) {
          seen.add(key);
          orderedIds.push(key);
        }
      }
      if (orderedIds.length < 2) continue;
      actions.push({ ...base, orderedIds });
    } else if (kind === 'add_diary') {
      const diaryContent = parseMultilineText(getRaw('diary_content'));
      if (!diaryContent) continue;
      if (diaryContent.length > MAX_DIARY_CHARS) {
        leftOut.add('diary');
        continue;
      }
      const rawDiaryDate = hasNonEmptyValue(getRaw('diary_date')) ? getRaw('diary_date') : getRaw('date');
      let diaryDate = todayIso;
      if (hasNonEmptyValue(rawDiaryDate)) {
        const parsed = parseIsoDate(rawDiaryDate)?.toString() ?? null;
        if (!parsed) continue;
        diaryDate = parsed;
      }
      const rawMode = getRaw('diary_mode');
      const parsedMode = parseDiaryMode(rawMode);
      if (hasNonEmptyValue(rawMode) && parsedMode === null) continue;
      const diaryMode: CommandDiaryMode = parsedMode ?? 'append';
      actions.push({ ...base, diaryDate, diaryContent, diaryMode });
    } else if (kind === 'add_insight') {
      const insightText = parseMultilineText(getRaw('insight_text'));
      if (!insightText) continue;
      if (insightText.length > MAX_INSIGHT_CHARS) {
        leftOut.add('longInsight');
        continue;
      }
      const rawKind = getRaw('insight_kind');
      const parsedKind = parseInsightKind(rawKind);
      if (hasNonEmptyValue(rawKind) && parsedKind === null) continue;
      const insightKind: CommandInsightKind = parsedKind ?? 'insight';
      actions.push({ ...base, insightKind, insightText });
    } else if (kind === 'add_free_note') {
      const noteText = parseMultilineText(getRaw('note_text')), title = parseMultilineText(getRaw('note_title'));
      const noteTitle = title && (cleanNoteText(title).replace(/\s+/g, ' ').trim() || null);
      if (!noteText && !noteTitle) continue;
      if ((noteText?.length ?? 0) > NOTE_LIMITS.text || (noteTitle?.length ?? 0) > NOTE_LIMITS.title) {
        leftOut.add('note');
        continue;
      }
      actions.push({ ...base, noteTitle, noteText: noteText && cleanNoteText(noteText) });
    }
  }

  const notice = [...[...leftOut].map(kind => LEFT_OUT[kind]), ...unread].join('\n');
  const reply = [prose(raw.reply), notice].filter(Boolean).join('\n') || null;
  if (!reply && actions.length === 0) return null;
  if (raw.intent === 'clarify' || raw.intent === 'answer') return reply ? { reply, actions: [] } : null;

  // STRICT SAFETY INVARIANT: autoAdd is ONLY allowed for unambiguous add_task / add_habit actions
  // when every raw action was accepted with all provided parameters valid.
  const readyToAdd = raw.intent === 'apply'
    && !context.workspace?.planningAssist?.feedback?.some(day => day.text)
    && actions.length > 0
    && actions.length === raw.actions.length
    && allAutoAddActionsValid
    && actions.every((action) => action.kind === 'add_task' || action.kind === 'add_habit');

  return { reply: reply ?? '요청하신 내용을 정리했어요.', actions, ...(notice ? { notice } : {}), ...(readyToAdd ? { autoAdd: true as const } : {}) };
}

// ---------------------------------------------------------------------------------------------------------
// 관찰일기 주제 추천

export interface DiaryPromptsReply {
  prompts: string[];
}

export function diaryPromptSchema(): AiSchema<DiaryPromptsReply> {
  const json = obj({
    prompts: arr(str('One gentle, thought-provoking diary question in natural Korean (해요체).')),
  });
  return { json, rootKey: 'prompts', parse: parseDiaryPrompts };
}

export function parseDiaryPrompts(raw: unknown): DiaryPromptsReply | null {
  if (!isRecord(raw) || !Array.isArray(raw.prompts)) return null;
  const seen = new Set<string>();
  const prompts: string[] = [];
  for (const item of raw.prompts) {
    const cleaned = cleanText(item, 300);
    if (!cleaned) continue;
    const key = cleaned.replace(/\s+/g, '').toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    prompts.push(cleaned);
    if (prompts.length >= 5) break;
  }
  return prompts.length > 0 ? { prompts } : null;
}

/** What was said in 관찰일기, without the filler. Checked against the words themselves in features/voice/tidy. */
export function diaryDictationSchema(): AiSchema<{ text: string }> {
  return {
    json: obj({ text: str('The entry as the writer would have typed it, and nothing else.') }),
    rootKey: 'text',
    parse: (raw) => isRecord(raw) && typeof raw.text === 'string' && raw.text.trim() ? { text: raw.text.trim() } : null,
  };
}

// ---------------------------------------------------------------------------------------------------------
// 실수노트 토요일 복습 정리 (Claude Sonnet)

export interface OrganizedMistakeItem {
  id: string;
  order: number;
  summary: string;
  category: string;
  repeated: boolean;
  repeatNote: string | null;
  rawPart: string | null;
}

export interface OrganizedMistakeWeek {
  weeklyInsight: string | null;
  items: OrganizedMistakeItem[];
}

/** One raw note can be split into at most this many separate mistakes. */
export const MAX_MISTAKES_PER_NOTE = 6;

const MISTAKE_ORGANIZE_JSON = obj({
  weekly_insight: nullable(str('One calm, encouraging Korean sentence summarizing the week\'s key mistake pattern.')),
  items: arr(obj({
    id: str('Entry id from <week_mistakes>.'),
    order: int('Unique 1-based review order (1, 2, 3...).'),
    summary: str('One factual Korean sentence about ONE mistake, one line, at most 40 characters. No list or numbering.'),
    raw_part: str('The part of the raw note this single mistake comes from, quoted in the owner\'s own words.'),
    category: str('Short Korean pattern word, 2–6 characters (e.g. 시간관리, 소통, 집중).'),
    repeated: {
      type: 'boolean',
      description: 'True when the same or closely similar mistake appears in prior_weeks or repeats within week_mistakes.',
    },
    repeat_note: nullable(str('Short factual note about the repetition when repeated is true, else null.')),
  })),
});

/** Static JSON schema (avoids per-request UUID enum grammar recompilation); parseOrganizedMistakeWeek validates ids. */
export function mistakeOrganizeSchema(entryIds: string[]): AiSchema<OrganizedMistakeWeek> {
  const validIds = [...new Set(entryIds.filter((id) => id.trim()))];
  return {
    json: MISTAKE_ORGANIZE_JSON,
    rootKey: 'items',
    parse: (raw) => parseOrganizedMistakeWeek(raw, validIds),
  };
}

export function parseOrganizedMistakeWeek(raw: unknown, validEntryIds: string[]): OrganizedMistakeWeek | null {
  if (!isRecord(raw) || !Array.isArray(raw.items)) return null;
  const allowed = new Set(validEntryIds);
  const perIdCount = new Map<string, number>();
  const seenSummaries = new Set<string>();
  const items: OrganizedMistakeItem[] = [];

  for (const item of raw.items) {
    if (!isRecord(item) || typeof item.id !== 'string') continue;
    if (!allowed.has(item.id)) continue;
    const perId = perIdCount.get(item.id) ?? 0;
    if (perId >= MAX_MISTAKES_PER_NOTE) continue;
    if (typeof item.summary !== 'string') continue;
    const sentence = item.summary.trim().split(/[\r\n]/, 1)[0]
      .replace(/^(?:[-*•]|\d+\s*[.)])\s*/, '').replace(/\s+/g, ' ').trim().replace(/([.!?。])\s+.*$/, '$1');
    const identity = item.id + '\n' + sentence;
    if (!sentence || seenSummaries.has(identity)) continue;
    // The 40-character prompt is a writing target. Keep the sentence up to the store limit.
    const summary = sentence.slice(0, MAX_MISTAKE_SUMMARY_CHARS).replace(/[\uD800-\uDBFF]$/, '');
    const order = wholeIn(item.order, 1, Math.max(validEntryIds.length * MAX_MISTAKES_PER_NOTE, 100)) ?? (items.length + 1);
    const category = cleanText(item.category, 40) ?? '기록';
    const repeated = item.repeated === true;
    const repeatNote = repeated ? cleanText(item.repeat_note, 200) : null;
    perIdCount.set(item.id, perId + 1);
    seenSummaries.add(identity);
    items.push({ id: item.id, order, summary, category, repeated, repeatNote, rawPart: cleanText(item.raw_part, 2000) });
  }

  if (validEntryIds.length > 0 && items.length === 0) return null;
  items.sort((a, b) => a.order - b.order);
  return {
    weeklyInsight: cleanText(raw.weekly_insight, 300),
    items: items.map((item, idx) => ({ ...item, order: idx + 1 })),
  };
}

export interface OrganizedMistakeMemo {
  memo: string;
}

export const MAX_ORGANIZED_MEMO_CHARS = 20_000;

export function mistakeMemoOrganizeSchema(): AiSchema<OrganizedMistakeMemo> {
  return {
    json: obj({
      organized_memo: str(
        'Condensed Korean memo. One short • bullet per distinct point, merging duplicate plans and rules. No headings or padding.',
      ),
    }),
    rootKey: 'organized_memo',
    parse: parseOrganizedMistakeMemo,
  };
}

export function parseOrganizedMistakeMemo(raw: unknown): OrganizedMistakeMemo | null {
  if (!isRecord(raw) || typeof raw.organized_memo !== 'string') return null;
  const lines = raw.organized_memo.split(/[\r\n]+/)
    .map(line => line.trim().replace(/^(?:[-*•]|\d+[.)])\s+/, '').trim())
    .filter(Boolean);
  const memo = [...new Set(lines)].map(line => '• ' + line).join('\n');
  if (!memo) return null;
  // Never cut: this replaces what the owner wrote. The organizer refuses a longer answer.
  return { memo };
}
