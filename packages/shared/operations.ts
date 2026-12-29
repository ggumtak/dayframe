/**
 * What the owner can do, and how each of the two assistants does it: 에일리 inside the app (`ai`) and an outside
 * assistant over MCP (`mcp`). One list, so a new command or area on one side cannot be added without deciding about the
 * other. `tests/operations-parity.test.ts` and the app's `features/ai/parity.test.ts` compare it with the real tools
 * and commands. Plain data: nothing here generates a schema or a prompt.
 */

/** `todo` names a gap that is still to be built; `none` a side that is left out on purpose. */
type Missing = { none: string } | { todo: string };
export type AiSide = { commands: readonly string[]; settings?: readonly string[] } | Missing;
export type McpTarget = {
  tool: string;
  area?: string;
  /** The value of the tool's own `action`, `step_action`, `mode` or `view`. */
  action?: string;
  fields?: readonly string[];
};
export type McpSide = McpTarget | Missing;

export type Operation = {
  id: string;
  risk: 'read' | 'write' | 'delete' | 'device';
  /** How a delete is guarded: a preview with a token, or an undo that needs none. */
  confirm: 'none' | 'token' | 'undo';
  /** Over MCP it needs 개인 기록 for that connection. */
  personal: boolean;
  ai: AiSide;
  mcp: McpSide;
};

const ai = (...commands: string[]): AiSide => ({ commands });
const setting = (...settings: string[]): AiSide => ({ commands: ['update_setting'], settings });
const none = (reason: string): Missing => ({ none: reason });
const todo = (reason: string): Missing => ({ todo: reason });
const at = (tool: string, area?: string, action?: string, ...fields: string[]): McpTarget =>
  ({ tool, ...(area && { area }), ...(action && { action }), ...(fields.length > 0 && { fields }) });
/** A tool without areas, and the fields that carry the operation. */
const by = (tool: string, ...fields: string[]): McpTarget => at(tool, undefined, undefined, ...fields);

type Options = { personal?: boolean; confirm?: Operation['confirm'] };
const make = (risk: Operation['risk']) => (id: string, aiSide: AiSide, mcpSide: McpSide, { personal = false, confirm = 'none' }: Options = {}): Operation =>
  ({ id, risk, confirm, personal, ai: aiSide, mcp: mcpSide });
const read = make('read'), write = make('write'), device = make('device');
const remove = (id: string, aiSide: AiSide, mcpSide: McpSide, options: Options = {}) =>
  make('delete')(id, aiSide, mcpSide, { confirm: 'token', ...options });

const personal: Options = { personal: true };
const INCLUDED = none('에일리 receives this with every request');
const NOTE_WRITING = todo('에일리 reads the attached notes and adds new ones, and cannot change one yet');
const NOTE_DELETE = none('deleting and restoring a note stay in the app, beside its trash');
const PHONE = none('phone-only: acts on the device in the owner’s hand');
const SCREEN = none('phone-only: opens a screen of the app');
const pomo = todo('a task’s own 뽀모도로 (focus, break, sets), kept in dayframe-task-pomodoro-v1 by task id; refused for a check-only task');
const defaultRest = todo('the default workout rest in seconds, kept in dayframe-workout-rest; MCP needs a server change');
const settings = at('edit_item', 'settings', undefined, 'settings', 'expected');

export const OPERATIONS: readonly Operation[] = [
  // Tasks
  read('task.list', ai('search_tasks'), by('list_tasks', 'view', 'project', 'kind', 'limit')),
  write('task.add', ai('add_task'), by('add_task', 'text', 'notes', 'parent_task_id', 'kind')),
  write('task.edit', ai('update_task'), by('update_task', 'title', 'notes', 'priority', 'schedule', 'clear_schedule', 'project', 'kind')),
  write('task.tags', ai('update_task'), by('update_task', 'add_tags', 'remove_tags')),
  write('task.complete', ai('complete_task'), by('complete_task')),
  write('task.reopen', ai('reopen_task'), by('reopen_task')),
  write('task.overdue_to_today', ai('reschedule_overdue'), by('move_overdue_to_today')),
  write('task.focus_and_evening', ai('update_task'), at('edit_item', 'daily_focus', undefined, 'mit_ids', 'evening_ids'), personal),
  write('task.today_order', ai('reorder_today'), at('edit_item', 'today_order', undefined, 'ordered_ids'), personal),
  read('task.read_order', INCLUDED, at('get_personal_record', 'today_order'), personal),
  read('task.read_focus', INCLUDED, at('get_personal_record', 'daily_focus'), personal),
  write('task.section', ai('update_task'), by('update_task', 'section')),
  write('task.duration', ai('update_task'), by('update_task', 'duration_minutes')),
  write('task.recurrence_mode', ai('update_task'), by('update_task', 'recurrence_mode')),
  write('task.reminder', ai('update_task'), by('update_task', 'reminder')),
  write('task.start_after', ai('update_task'), by('update_task', 'start_after')),
  write('task.skip_occurrence', ai('skip_task_occurrence'), by('update_task', 'skip_occurrence')),
  write('task.promote_subtask', ai('promote_subtask'), by('add_task', 'copy_of', 'top_level')),
  write('task.position', ai('reorder_tasks'), by('update_task', 'position')),
  write('task.duplicate', ai('duplicate_task'), by('add_task', 'copy_of')),
  write('task.app', ai('add_task', 'update_task'), by('update_task', 'app'), personal),
  write('task.pomodoro', pomo, pomo),
  remove('task.pomodoro_clear', pomo, pomo, { confirm: 'undo' }),
  remove('task.delete', ai('delete_task'), by('delete_task', 'preview_only', 'expected', 'confirm_token', 'confirm_delete')),

  // Lists, sections, tags, filters, templates
  read('list.read', INCLUDED, by('list_projects')),
  write('list.add_rename', ai('add_list', 'update_list'), at('edit_item', 'projects', undefined, 'name')),
  write('list.check_only', ai('add_list', 'update_list'), at('edit_item', 'project_meta', undefined, 'check_only_default')),
  write('list.look', ai('add_list', 'update_list'), at('edit_item', 'project_meta', undefined, 'color', 'icon', 'pinned', 'checklist_mode', 'show_progress')),
  write('list.position', ai('reorder_lists'), at('edit_item', 'projects', undefined, 'position')),
  remove('list.delete', ai('delete_list'), todo('waits for the owner’s answer: it removes every task in the list for good')),
  write('section.add_rename', ai('add_section', 'update_section'), at('edit_item', 'sections', undefined, 'name')),
  write('section.position', ai('reorder_sections'), at('edit_item', 'sections', undefined, 'position')),
  remove('section.delete', ai('delete_section'), at('delete_task', 'sections', undefined, 'preview_only', 'expected', 'confirm_token', 'confirm_delete')),
  write('tag.add_rename', ai('add_tag', 'update_tag'), at('edit_item', 'tags', undefined, 'name')),
  remove('tag.delete', ai('delete_tag'), at('delete_task', 'tags', undefined, 'preview_only', 'expected', 'confirm_token', 'confirm_delete')),
  read('filter.read', INCLUDED, at('list_projects', undefined, 'filters')),
  write('filter.edit', ai('add_filter', 'update_filter'), at('edit_item', 'filters', undefined, 'name', 'query', 'quick_filters', 'include_completed', 'pinned')),
  remove('filter.delete', ai('delete_filter'), at('delete_task', 'filters', undefined, 'preview_only', 'expected', 'confirm_token', 'confirm_delete')),
  read('template.read', INCLUDED, at('list_projects', undefined, 'templates')),
  write('template.add', ai('add_template'), at('edit_item', 'templates', undefined, 'name', 'items', 'notes', 'priority', 'duration_minutes', 'tags')),
  remove('template.delete', ai('delete_template'), at('delete_task', 'templates', undefined, 'preview_only', 'expected', 'confirm_token', 'confirm_delete')),

  // Habits
  read('habit.list', INCLUDED, by('list_habits', 'date')),
  write('habit.add', ai('add_habit'), by('add_habit', 'name', 'cadence', 'target_count')),
  write('habit.rename', ai('update_habit'), at('edit_item', 'habits', undefined, 'name')),
  write('habit.fields', ai('update_habit'), at('edit_item', 'habits', undefined, 'emoji', 'quote', 'priority', 'time_of_day', 'start_after', 'day_kinds', 'weekdays')),
  write('habit.run_length', ai('update_habit'), at('edit_item', 'habits', undefined, 'run_minutes', 'focus_minutes', 'rest_minutes', 'rounds', 'subjects', 'remove_subjects')),
  write('habit.goal', ai('update_habit'), todo('needs a server change: the app moves the logs to a new habit')),
  write('habit.app', ai('update_habit'), at('edit_item', 'habits', undefined, 'app'), personal),
  write('habit.reminder', ai('set_habit_reminder'), at('edit_item', 'habits', undefined, 'reminder')),
  write('habit.log', ai('log_habit'), by('log_habit', 'status', 'count', 'date')),
  write('habit.order', ai('reorder_habits'), at('edit_item', 'habits', undefined, 'position'), personal),
  write('habit.archive', ai('archive_habit'), at('remove_habit', undefined, 'archive')),
  write('habit.restore', ai('unarchive_habit'), at('edit_item', 'habits', undefined, 'archive')),
  remove('habit.delete', ai('delete_habit'), at('remove_habit', undefined, 'delete', 'expected', 'confirm_token', 'confirm_delete')),
  read('step.list', ai('list_habit_steps'), by('list_habits', 'include_steps')),
  write('step.add', ai('add_habit_step'), at('edit_item', 'habit_steps', 'add')),
  write('step.rename', ai('rename_habit_step'), at('edit_item', 'habit_steps', 'rename')),
  write('step.move', ai('move_habit_step'), at('edit_item', 'habit_steps', 'move')),
  write('step.check', ai('set_habit_step'), at('edit_item', 'habit_steps', 'set')),
  remove('step.delete', ai('delete_habit_step'), at('remove_habit', undefined, 'delete_step', 'expected', 'confirm_token')),
  read('run.read', INCLUDED, at('list_habits', undefined, 'run_setup')),
  write('rotation.edit', ai('add_rotation', 'update_rotation'), at('edit_item', 'rotations', undefined, 'name', 'subjects', 'remove_subjects', 'focus_minutes', 'rest_minutes', 'rounds')),
  remove('rotation.delete', ai('delete_rotation'), at('delete_task', 'rotations', undefined, 'preview_only', 'expected', 'confirm_token', 'confirm_delete')),
  write('run.lengths', ai('add_run_length', 'remove_run_length'), at('edit_item', 'run_lengths', undefined, 'add_minutes', 'remove_minutes')),

  // Day types
  read('day_type.read', INCLUDED, by('get_day_types')),
  write('day_type.add', ai('add_day_type'), at('edit_item', 'day_types', 'add', 'revision', 'name', 'icon')),
  write('day_type.restore', ai('restore_day_type'), at('edit_item', 'day_types', 'restore', 'revision', 'id')),
  write('day_type.edit', ai('update_day_type'), at('edit_item', 'day_types', 'update', 'revision', 'id', 'name', 'icon')),
  write('day_type.order', ai('reorder_day_types'), at('edit_item', 'day_types', 'reorder', 'revision', 'ordered_ids')),
  write('day_type.date', ai('set_day_kind'), at('edit_item', 'day_types', 'set_date', 'revision', 'dates', 'day_kind')),
  write('day_type.weekday', ai('set_weekday_kind'), at('edit_item', 'day_types', 'set_weekday', 'revision', 'weekday', 'day_kind')),
  write('day_type.merge', ai('merge_day_type'), by('merge_day_type', 'source', 'target', 'preview_only')),
  // Refused while anything uses the type, and undone in 하루 유형 관리 or by the undo below.
  remove('day_type.delete', ai('delete_day_type'), by('delete_day_type', 'source', 'preview_only'), { confirm: 'undo' }),
  write('day_type.undo', ai('undo_day_type_change'), by('merge_day_type', 'revisions', 'undo')),

  // Focus
  read('focus.history', INCLUDED, at('list_history', 'focus')),
  device('focus.timer', ai('start_focus', 'pause_focus', 'resume_focus', 'finish_focus'), PHONE),
  read('meditation.read_settings', INCLUDED, at('get_personal_record', 'meditation_settings'), personal),
  write('meditation.settings', setting('meditation_duration_minutes', 'meditation_interval_bell_minutes', 'meditation_fade_after_minutes',
    'meditation_end_bell', 'meditation_sound', 'meditation_sound_volume', 'meditation_bell_volume', 'meditation_completion_target'),
  at('edit_item', 'meditation_settings', undefined, 'duration_minutes', 'interval_bell_minutes', 'fade_after_minutes', 'end_bell',
    'sound_id', 'sound_volume', 'bell_volume', 'completion_target'), personal),
  device('focus.task_run', ai('start_run_focus', 'advance_run_focus', 'stop_run_focus'), PHONE),
  device('focus.blocked_apps', none('phone-only: the list of installed apps stays on the device'), none('phone-only: an outside assistant must not weaken the guard')),
  write('break_idea.edit', ai('add_break_idea'), at('edit_item', 'break_ideas', undefined, 'ideas')),
  remove('break_idea.delete', ai('delete_break_idea'), at('delete_task', 'break_ideas', undefined, 'preview_only', 'expected', 'confirm_token', 'confirm_delete')),
  remove('focus.delete_record', ai('delete_focus_record'), at('delete_task', 'focus_sessions', undefined, 'preview_only', 'expected', 'confirm_token', 'confirm_delete')),

  // Settings
  read('settings.read', INCLUDED, at('get_personal_record', 'settings'), personal),
  write('settings.tabs_shown', ai('hide_tab', 'show_tab'), settings, personal),
  write('settings.tabs_order', ai('reorder_tabs'), settings, personal),
  write('settings.start_screen', setting('startup_tab'), settings, personal),
  write('settings.today_view', setting('today_view', 'today_sort', 'today_group', 'today_done'), settings, personal),
  write('settings.list_view', setting('list_sort', 'list_done_window'), settings, personal),
  write('settings.plan_views', setting('upcoming_view', 'matrix_scope'), settings, personal),
  write('settings.look', setting('theme_mode', 'accent', 'density', 'completion_effect'), settings, personal),
  write('settings.today', setting('start_of_week', 'time_format', 'today_habits_position', 'today_badge_mode'), settings, personal),
  write('settings.quick_add', setting('new_task_date', 'quick_add_keep_open', 'quick_add_default_project', 'quick_add_presets'), settings, personal),
  write('settings.gestures', setting('swipe_left', 'swipe_right_primary', 'swipe_right_secondary', 'haptics_enabled'), settings, personal),
  write('settings.keyboard', setting('single_key_shortcuts'), settings, personal),
  write('settings.focus', setting('focus_mode', 'focus_minutes', 'short_break_minutes', 'long_break_minutes', 'rounds_before_long_break', 'timer_minutes',
    'auto_next_focus', 'focus_daily_goal_minutes', 'focus_keep_awake', 'focus_sound', 'focus_overlay'), settings, personal),
  write('settings.focus_guard', setting('focus_quiet', 'focus_quiet_breaks', 'focus_quiet_until_routines_done', 'focus_block_until_routines_done'),
    none('phone-only: an outside assistant must not weaken the guard')),
  write('settings.reminders', setting('reminders_enabled', 'reminders_lead_minutes', 'reminders_all_day_hour', 'reminders_briefing_hour'), settings, personal),
  write('settings.ai_window', setting('plan_day_window'), settings, personal),
  write('settings.chat_reset', setting('ai_auto_reset_days'), none('only about the conversation inside the app')),
  write('settings.day_start', setting('day_start_hour'), none('phone-only: moves what today means and can shift logs')),
  device('settings.ai_model', none('phone-only: the owner decides what a request costs'), none('phone-only: the owner decides what a request costs')),
  device('settings.account', none('phone-only: credentials, connections, time zone and backup stay with the owner'),
    none('phone-only: an assistant must not widen its own access')),
  device('app.open_screen', ai('open_screen', 'open_task', 'open_list', 'open_habit', 'open_filter'), SCREEN),

  // Planning
  read('planning.read_settings', INCLUDED, at('get_personal_record', 'planning_settings'), personal),
  write('planning.settings', setting('planning_enabled', 'planning_open_on_boot', 'planning_quiet_until_done', 'planning_cutoff_minutes'),
    at('edit_item', 'planning_settings', undefined, 'enabled', 'open_on_boot', 'quiet_until_done', 'cutoff_minutes'), personal),
  read('planning.read_day', INCLUDED, at('get_personal_record', 'planning_day'), personal),
  write('planning.finish', ai('complete_planning', 'skip_planning'), at('edit_item', 'planning_day', undefined, 'status', 'role'), personal),
  read('planning.read_habits', INCLUDED, at('get_personal_record', 'planning_bindings'), personal),
  write('planning.habits', ai('bind_planning_habit'), at('edit_item', 'planning_bindings', undefined, 'morning_habit_id', 'evening_habit_id'), personal),
  read('planning.read_draft', INCLUDED, at('get_personal_record', 'planning_draft'), personal),
  write('planning.draft', ai('save_planning_draft'), at('edit_item', 'planning_draft', undefined, 'day_kind', 'mit_ids'), personal),
  write('planning.accept_draft', ai('accept_planning_draft'), none('phone-only: the owner settles the differences'), personal),
  read('planning.read_feedback', INCLUDED, at('get_personal_record', 'schedule_feedback'), personal),
  write('planning.feedback', ai('set_schedule_feedback'), at('edit_item', 'schedule_feedback', undefined, 'content'), personal),

  // Writing and growth
  read('thought.read', INCLUDED, at('get_personal_record', 'thought'), personal),
  write('thought.write', ai('add_diary'), at('edit_item', 'thought', 'append', 'date', 'content'), personal),
  write('thought.replace', ai('add_diary'), at('edit_item', 'thought', 'replace', 'date', 'content', 'revision'), personal),
  remove('thought.delete', ai('delete_diary'), at('delete_task', 'thought', undefined, 'date', 'preview_only', 'expected', 'confirm_token', 'confirm_delete'), personal),
  read('insight.read', INCLUDED, at('get_personal_record', 'insights'), personal),
  write('insight.capture', ai('capture_insight', 'update_insight'),
    todo('moment and meaning beside an insight: get_personal_record insights does not show them and edit_item has no fields for them'), personal),
  write('resolution_line.write', ai('set_resolution_line'), todo('오늘의 한 줄 by date: no area of get_personal_record or edit_item holds dayframe-resolution-lines-v1'), personal),
  remove('resolution_line.delete', ai('delete_resolution_line'), todo('오늘의 한 줄 by date: no delete_task area holds it'), { ...personal, confirm: 'undo' }),
  write('insight.edit', ai('add_insight', 'update_insight'), at('edit_item', 'insights', undefined, 'content', 'insight_kind', 'pinned'), personal),
  write('insight.choose_resolution', ai('choose_resolution', 'clear_resolution'), at('edit_item', 'insights', undefined, 'active'), personal),
  remove('insight.delete', ai('delete_insight'), at('delete_task', 'insights', undefined, 'id', 'preview_only', 'expected', 'confirm_token', 'confirm_delete'), personal),
  read('mistake.read', INCLUDED, at('get_personal_record', 'mistakes'), personal),
  write('mistake.edit', ai('add_mistake', 'update_mistake'), at('edit_item', 'mistakes', undefined, 'content', 'fix_plan', 'reviewed'), personal),
  write('mistake.weekly_and_task', ai('set_week_commitment', 'link_mistake_task'), at('edit_item', 'mistakes', undefined, 'weekly_commitment', 'task_id', 'clear'), personal),
  remove('mistake.delete', ai('delete_mistake'), at('delete_task', 'mistakes', undefined, 'id', 'preview_only', 'expected', 'confirm_token', 'confirm_delete'), personal),
  read('memo.read', INCLUDED, at('get_personal_record', 'weekly_memo'), personal),
  write('memo.write', ai('set_weekly_memo'), by('set_weekly_memo', 'date', 'revision', 'content'), personal),
  read('bucket.read', INCLUDED, at('get_personal_record', 'bucket'), personal),
  write('bucket.edit', ai('add_wish', 'update_wish', 'reorder_wishes'), at('edit_item', 'bucket', undefined, 'name', 'done', 'position'), personal),
  remove('bucket.delete', ai('delete_wish'), at('delete_task', 'bucket', undefined, 'id', 'preview_only', 'expected', 'confirm_token', 'confirm_delete'), personal),
  read('practice.read', INCLUDED, at('get_personal_record', 'practices'), personal),
  read('practice.read_day', INCLUDED, at('get_personal_record', 'practice_day'), personal),
  read('practice.read_week', INCLUDED, at('get_personal_record', 'practice_week'), personal),
  write('practice.edit', ai('add_practice', 'update_practice'), at('edit_item', 'practices', undefined, 'name', 'goal', 'target_date', 'unit', 'bucket_id', 'pinned', 'state', 'habit_id', 'task_id', 'clear'), personal),
  write('practice.session', ai('log_practice', 'update_practice_log'), at('edit_item', 'practice_day', undefined, 'date', 'practice_id', 'did', 'next', 'minutes', 'value', 'unit'), personal),
  write('practice.pledge', ai('set_practice_pledge'), at('edit_item', 'practice_week', undefined, 'date', 'practice_id', 'content', 'result'), personal),
  remove('practice.delete_session', ai('delete_practice_log'), at('delete_task', 'practice_day', undefined, 'date', 'id', 'preview_only', 'expected', 'confirm_token', 'confirm_delete'), personal),
  remove('practice.delete_pledge', ai('delete_practice_pledge'), at('delete_task', 'practice_week', undefined, 'date', 'id', 'preview_only', 'expected', 'confirm_token', 'confirm_delete'), personal),

  read('notes.read', INCLUDED, at('get_personal_record', 'free_notes'), personal),
  write('notes.add', ai('add_free_note'), at('edit_item', 'free_notes', 'add_note'), personal),
  write('notes.edit', NOTE_WRITING, at('edit_item', 'free_notes', 'update_note'), personal),
  write('notes.append', NOTE_WRITING, at('edit_item', 'free_notes', 'append_note'), personal),
  remove('notes.delete', NOTE_WRITING, NOTE_DELETE, personal),
  // Skin, workout, reading
  read('skin.read', INCLUDED, by('get_skincare_routine')),
  write('skin.edit', ai('edit_skin_routine'), by('set_skincare_routine', 'document', 'section')),
  read('skin.read_checks', INCLUDED, at('get_personal_record', 'skin_checks'), personal),
  write('skin.check', ai('check_skin'), at('edit_item', 'skin_checks', undefined, 'date', 'step_id', 'half', 'checked', 'exercise'), personal),
  read('workout.read', INCLUDED, by('get_workout_routines')),
  read('workout.read_programs', INCLUDED, at('get_workout_routines', undefined, 'programs')),
  read('workout.read_program_day', INCLUDED, at('get_workout_routines', undefined, 'day')),
  write('workout.edit', ai('edit_workout_routine', 'add_workout_routine', 'delete_workout_routine', 'reorder_workout_routines'), by('set_workout_routines', 'routines')),
  write('workout.default_rest', defaultRest, defaultRest),
  write('workout.restore_previous', ai('restore_workout_routines'), by('set_workout_routines', 'restore_previous')),
  read('workout.read_month', INCLUDED, at('get_personal_record', 'workout_month'), personal),
  read('workout.read_memos', INCLUDED, at('get_personal_record', 'workout_memos'), personal),
  read('workout.read_tips', INCLUDED, at('get_personal_record', 'workout_tips'), personal),
  write('workout.memo', ai('set_workout_memo'), by('set_workout_routines', 'memo'), personal),
  write('workout.tip', ai('set_workout_tip'), by('set_workout_routines', 'tip'), personal),
  read('workout.read_program', INCLUDED, at('get_personal_record', 'workout_program'), personal),
  read('workout.read_readiness', INCLUDED, at('get_personal_record', 'workout_readiness'), personal),
  read('workout.read_1rm', INCLUDED, at('get_personal_record', 'workout_1rm'), personal),
  read('workout.read_sets', INCLUDED, at('get_personal_record', 'workout_sets'), personal),
  write('workout.program', ai('set_workout_program'), by('set_workout_routines', 'program'), personal),
  remove('workout.delete_record', ai('delete_workout_record'), at('delete_task', 'workouts', undefined, 'date', 'preview_only', 'expected', 'confirm_token', 'confirm_delete'), personal),
  device('workout.live', SCREEN, PHONE),
  read('reading.read', INCLUDED, at('get_personal_record', 'reading'), personal),
  read('reading.history', INCLUDED, at('list_history', 'reading'), personal),
  write('reading.goal', ai('set_reading_goal'), at('edit_item', 'reading', 'set_goal'), personal),
  write('reading.add', ai('add_reading_book'), at('edit_item', 'reading', 'add_book'), personal),
  write('reading.edit', ai('update_reading_book'), at('edit_item', 'reading', 'update_book'), personal),
  write('reading.log', ai('log_reading'), at('edit_item', 'reading', 'log'), personal),
  write('reading.finish', ai('log_reading'), at('edit_item', 'reading', 'finish'), personal),
  write('reading.pause', ai('update_reading_book'), at('edit_item', 'reading', 'pause'), personal),
  write('reading.resume', ai('update_reading_book'), at('edit_item', 'reading', 'resume'), personal),
  write('reading.reopen', ai('update_reading_book'), at('edit_item', 'reading', 'reopen'), personal),
  write('reading.order', ai('set_reading_goal'), at('edit_item', 'reading', 'reorder'), personal),
  remove('reading.remove', ai('remove_reading_book'), at('delete_task', 'reading', undefined, 'preview_only', 'expected', 'confirm_token', 'confirm_delete'), personal),

  // History
  read('history.completions', INCLUDED, at('list_history', 'completions')),
  read('history.completed', INCLUDED, at('list_history', 'completed')),
  read('history.habit', INCLUDED, at('list_history', 'habit')),
];
