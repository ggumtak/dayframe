# Action parity: app, 에일리 and MCP

This is the engineering matrix behind "everything the owner can do in the app, 에일리 and a connected MCP client can
do too", apart from the hard boundaries. The Korean, user-facing overview is `docs/ai-mcp-coverage.md`. Two tests keep
this file honest, and `packages/shared/operations.ts` holds the same decisions as data (`tests/operations-parity.test.ts`): `tests/action-parity.test.ts` (every MCP tool and area) and
`apps/mobile/src/features/ai/parity.test.ts` (every 에일리 command and every synced record key).

Statuses:

- `implemented`: the phone, 에일리 and MCP each have a path (or the missing side is excluded on purpose, with the reason in the row).
- `next`: one side still lacks a path. The gap is named in the row and the item is in the next batch below.
- `phone-only`: needs the phone itself (a live timer, Android permissions, device state). 에일리 runs on the phone and may drive it; MCP never does.
- `excluded`: deliberately outside both assistants. The reason is in the row.

Columns: action ID, phone entry, mobile mutation, 에일리 command, MCP tool and params, permission (MCP personal-record
sharing), preview, confirmation, undo, offline behaviour, verification test, status. "E" marks what this batch added.

## Matrix

|ID|Phone entry|Mobile mutation|에일리|MCP|Permission|Preview|Confirmation|Undo|Offline|Test|Status|
|---|---|---|---|---|---|---|---|---|---|---|---|
|T1 add task|Quick add|task queue|`add_task` with `task_kind`|`add_task` with `kind`|none|yes (unambiguous adds may auto-apply)|no|app toast|queued|ai.test, mcp.test|implemented|
|T2 edit task|Task detail|task queue|`update_task` with `task_kind`|`update_task` with `kind`|none|yes|no|app toast|queued|ai.test, mcp.test|implemented|
|T3 task tags|Task detail tags|task tag queue|`update_task` add_tag/remove_tag|`update_task` add_tags/remove_tags (E)|none|yes|no|app toast|queued|mcp.test "tag only update works"|implemented|
|T4 complete or reopen|Checkbox, completed list|task queue|`complete_task`, `reopen_task`|`complete_task` (subtasks as in the app, counted in the answer), `reopen_task`|none|yes|no|app toast|queued|mcp.test, complete-task.test|implemented|
|T5 skip one occurrence|Swipe, detail|task queue|`skip_task_occurrence`|`update_task` skip_occurrence, guarded by the due value it skips|none|yes|no|app toast|queued|ai.test, task-details.test|implemented|
|T6 subtasks and promote|Detail|task queue|`add_task` parent, `promote_subtask`|`add_task` parent; `add_task` copy_of + top_level, then `delete_task` for the original|none|yes|deleting the original: exact title + token|app toast; MCP none|queued|ai.test, copy-task.test|implemented|
|T7 overdue to today|Today banner|task queue|`reschedule_overdue`|`move_overdue_to_today`|none|yes|no|app toast, MCP recovery RPC|queued|mcp.test|implemented|
|T8 delete task|Swipe, detail|task delete, then its start conditions, reminder, priorities and Today order|`delete_task` (confirm dialog, completed warning)|`delete_task` preview_only, expected, confirm_delete (E)|none|yes, MCP preview first (E)|yes, MCP needs exact title + preview token + confirm_delete (E)|app toast for open tasks; none for completed|online only|mcp.test "delete preview cannot mutate", "changed expected name refuses delete"|implemented|
|T9 오늘의 핵심 and 오늘 저녁|Today, detail|`dayframe-daily-focus-v1`|`update_task` is_mit/is_evening|`edit_item` area daily_focus (E)|personal|yes|no|app toast|record sync|mcp.test "stale revision cannot overwrite"|implemented|
|T10 Today order, and order in a list|Drag|`dayframe-today-order-v1`; task position|`reorder_today`, `reorder_tasks`|`edit_item` area today_order (E); `update_task` position; applies only under manual sort (`applies_when`); the sort itself is a synced setting|personal|yes|no|app toast|record sync|mcp.test "Today order keeps every unlisted key"|implemented|
|T11 start conditions|Detail|`dayframe-task-links-v1`|`update_task` task_after|`add_task`, `update_task` start_after|none|yes|no|app toast|record sync|ai.test, task-details.test|implemented|
|T12 per-task reminders|Detail|`dayframe-reminder-overrides`|`update_task` reminder_minutes|`add_task`, `update_task` reminder|none|yes|no|app toast|record sync|ai.test, task-details.test|implemented|
|T13 checklist templates|List menu|`dayframe-checklist-templates`|`add_template`, `delete_template`; every request lists them|`list_projects` view templates, `edit_item` area `templates` (add), `delete_task` area `templates`|none|yes; MCP delete preview|delete confirms; MCP exact name + token|app toast; MCP none|record sync|items.test, itemCommands.test|implemented|
|T14 saved filters|Filter sheet|`dayframe-saved-filters-v1`|`open_filter`, `add_filter`, `update_filter`, `delete_filter`|`list_projects` view filters, `edit_item` area `filters` (add, change), `delete_task` area `filters`|none|yes|delete confirms; MCP exact name + token|app toast; MCP delete none|record sync|workspaceCommands.test, items.test|implemented|
|T15 search|Search screen|`dayframe-recent-searches-v1` (device history)|`search_tasks`|`list_tasks` filters|none|yes|no|—|local|workspaceCommands.test|implemented|
|T16 task run|Today run bar|focus runtime|`start_run_focus`, `advance_run_focus`, `stop_run_focus`|queue preparation only: `edit_item` daily_focus/today_order (E); the timer itself is phone-only|personal|yes|no|no (timer)|local timer|workspaceCommands.test|implemented|
|T17 hidden completions|Completed list|`dayframe-dismissed-completions-v1`|none|none|—|—|—|—|record sync|—|excluded: display preference for the completed list, no meaning outside it|
|T18 folded Today groups|Today|`dayframe-today-folded`|none|none|—|—|—|—|record sync|—|excluded: view state of one screen|
|T19 app a task opens|Detail, task menu, Today row|`dayframe-task-apps-v1`|`add_task`, `update_task` task_app|`add_task`, `update_task` app: only an app the owner's records already link; `list_habits` view run_setup lists them|personal|yes|no|app toast; MCP none|record sync|appLink.test, storage.test, habit-details.test|implemented|
|T20 a task's own 뽀모도로|Detail, 집중, Today row|`dayframe-task-pomodoro-v1`|none yet|none yet|none|—|no|no|record sync|taskPomo.test, storage.test, appLink.test|next|
|T22 complete all overdue|할 일, 예정 · 모두 완료|completes the overdue tasks shown, with their open subtasks, as of yesterday|none|none|—|—|one tap|app toast, 10 s|queued|overdueDelete.test|excluded: one tap for the rows on this screen; each task can be completed by T4 commands|
|T21 overdue delete|할 일, 예정 and 일정 분산 · 모두 삭제, 선택 삭제|delete selected trees or skip missed occurrences|none|none|—|—|one tap or confirm the selection|app toast, 10 s|queued|overdueDelete.test|excluded: screen only, the owner chooses which overdue items to remove|
|L1 lists|Sidebar|project queue, `dayframe-project-meta-v1`|`add_list`, `update_list`, `delete_list`, `reorder_lists`|`list_projects`, `edit_item` projects (create, rename, position), `project_meta` (colour, icon, pin, checklist mode, progress, check_only_default)|none|yes|delete confirms|app toast; delete none|queued; order online|ai.test, mcp.test, itemCommands.test|next|
|L2 sections|List screen|section queue|`add_section`, `update_section`, `delete_section`, `reorder_sections`|`edit_item` sections (create, rename, position), `delete_task` area `sections`|none|yes|delete confirms; MCP exact name + token|delete none|queued; order online|ai.test, mcp.test, items.test, itemCommands.test|implemented|
|L3 tags|Tag screen|tag queue|`add_tag`, `update_tag`, `delete_tag`|`edit_item` tags (create, rename), `delete_task` area `tags`|none|yes|delete confirms; MCP exact name + token|delete none|queued|ai.test, mcp.test, items.test|implemented|
|H1 habit create and edit|Habit tab|habit queue, `dayframe-habit-meta-v1`|`add_habit`, `update_habit`|`add_habit`, `list_habits`, `edit_item` habits (rename and H7; not the goal, which moves the logs to a new habit and needs a server change)|none|yes|cadence/target change warns|app toast|queued|ai.test, mcp.test|next|
|H2 log habit|Habit row|habit log queue|`log_habit`|`log_habit` (clear on a legacy server needs the delete confirmation, E)|none|yes|legacy clear confirms (E)|app toast, MCP recovery RPC|queued|mcp.test "fallback only on missing migration"|implemented|
|H3 archive and restore habit|Habit detail|habit queue, `dayframe-habit-meta-v1` links|`archive_habit`, `unarchive_habit`|`remove_habit` archive, `edit_item` habits archive (relinks followers; their place in the manual Today order stays)|none|yes|no|app toast|queued|mcp.test|implemented|
|H4 delete habit|Habit detail|habit delete, then its meta, reminder, order and start conditions|`delete_habit` (irreversible confirm)|`remove_habit` delete with preview_only, expected, confirm_delete (E)|none|yes, MCP preview first (E)|yes, MCP exact name + preview token + confirm_delete (E)|none|online only|mcp.test "existing archive calls retain the habit"|implemented|
|H5 habit reminders|Habit detail|`dayframe-reminder-overrides`|`set_habit_reminder`|`add_habit`, `edit_item` area `habits` reminder (HH:MM or off)|none|yes|no|app toast; MCP none|record sync|ai.test, habit-details.test|implemented|
|H6 habit order|Drag on habit tab|`dayframe-habit-order-v1`|`reorder_habits`|`edit_item` habits position|personal|yes|no|app toast|record sync|mcp.test|implemented|
|H7 habit schedule and extras (priority, days, weekdays, time of day, start after, the habit's own app, emoji, quote, run length, pomodoro)|Habit detail|`dayframe-habit-meta-v1` (`dayframe-routine-apps-v1` is the allow-list for every run, `dayframe-routine-durations-v1` the run lengths)|`update_habit` params; `add_run_length`, `remove_run_length`|`add_habit`, `edit_item` areas `habits`, `run_lengths`; read in `list_habits`, also view run_setup|none; apps need personal|yes|no|app toast; MCP none|record sync|ai.test, itemCommands.test, habit-details.test|implemented|
|H8 routine steps|Today, habits, detail and runner|`dayframe-habit-steps-v1`, `dayframe-habit-step-checks-v1` by day|`list_habit_steps`, `add_habit_step`, `rename_habit_step`, `move_habit_step`, `delete_habit_step`, `set_habit_step`|`list_habits` include_steps, `edit_item` area `habit_steps`, `remove_habit` delete_step|none|yes|delete preview and token|app toast|record sync|habitSteps.test, mcp.test|implemented|
|D1 set a day's or a weekday's type|Day chip, week pattern|`dayframe-day-type-v1`|`set_day_kind`, `set_weekday_kind`|`edit_item` area `day_types` set_date (up to 62 dates in one call), set_weekday|none|yes|no|app toast|record sync|ai.test, dayTypeEdits.test|implemented|
|D2 merge or delete a day type|하루 유형 관리|RPC dayframe_save_day_types|`merge_day_type`, `delete_day_type`|`get_day_types`, `merge_day_type`, `delete_day_type` with preview_only (E)|none|yes, MCP dry run (E)|merge confirms|day-type recovery frames|online only|mcp.test "day type dry runs save nothing"|implemented|
|D3 undo the latest day-type change|하루 유형 관리|RPC dayframe_save_day_types, `dayframe-day-previous-v1`|`undo_day_type_change` (E)|`merge_day_type` undo with the current revisions|none|yes|no|it is the undo|online only|workspaceCommands.test "E: day-type undo", dayTypeEdits.test|implemented|
|D4 custom day types (create, rename, icon, order, restore a built-in)|하루 유형 관리|`dayframe-day-type-v1`|`add_day_type`, `update_day_type`, `reorder_day_types`, `restore_day_type`|`edit_item` area `day_types` add, update, reorder, restore|none|yes|no|app toast|record sync|dayTypeEdits.test, dayTypeCommands.test|implemented|
|P1 planning settings|Settings → 하루 계획|planning book|`update_setting` planning_*|`edit_item` planning_settings|personal|yes|no|—|planning book sync|mcp.test|implemented|
|P2 morning planning done or skip|Morning plan screen|bound habit log, then planning day|`complete_planning`, `skip_planning` (E: through the bound habit)|`edit_item` planning_day (E: bound habit logged once, then the day settles)|personal|yes|no|no|habit queue + planning book|mcp.test "planning uses logical date and absolute count", workspaceCommands.test "E: planning roles"|implemented|
|P3 evening planning done or skip|Evening review|bound evening habit log|`complete_planning`/`skip_planning` planning_role evening (E)|`edit_item` planning_day role evening (E)|personal|yes|no|no|habit queue|mcp.test, workspaceCommands.test|implemented|
|P4 bind or unbind planning habits|Settings → 계획 습관|planning extras book|`bind_planning_habit` (E)|`edit_item` planning_bindings (E)|personal|yes|no|rebind|planning extras sync|mcp.test "planning bindings", workspaceCommands.test "E: binding"|implemented|
|P5 save tomorrow's draft|Evening review|planning drafts book|`save_planning_draft` (E)|`edit_item` planning_draft (E)|personal|yes|no|save again|planning drafts sync|mcp.test "a planning draft is a proposal", workspaceCommands.test "E: a draft"|implemented|
|P6 accept last night's draft|Morning confirm|day kind, priorities, then morning finish|`accept_planning_draft` (E, only drafts that need no choice)|excluded by plan: acceptance needs the phone's review choices and the native release|personal|yes|no|no|stores + planning book|workspaceCommands.test "E: a draft"|implemented|
|P7 quiet mode, enrollment and permissions|Settings, Android|native module|none|none|—|—|—|—|device|—|phone-only|
|P8 release quiet mode today|Morning plan screen|native module|none|none|—|—|—|—|device|—|phone-only|
|P9 스케줄 피드백|Today below 할 일, evening review|`dayframe-schedule-feedback-v1` by day|`set_schedule_feedback` (write or clear, both keep the old text under 다른 기록; clear needs the delete confirm)|`get_personal_record` and `edit_item` area schedule_feedback|personal; 에일리 reads it only with that request's 일기·피드백 switch|yes|clear confirms|none|record sync|sync/feedback.test, workspaceCommands.test, mcp.test|implemented|
|F1 focus timer|Focus tab|focus runtime, `dayframe-focus-session-mod`, `dayframe-focus-rest-v1`|`start_focus`, `pause_focus`, `resume_focus`, `finish_focus`|none (live timer)|—|yes|no|no|local|workspaceCommands.test|phone-only|
|F2 focus guard and blocking|Focus settings|`dayframe-focus-guard-v1` (the blocked apps and when, synced), Android access (per device)|`update_setting` for when it holds; the apps themselves none|none: an outside assistant must not weaken the guard|—|—|—|—|record sync; access per device|—|phone-only|
|F3 focus history and stats|Focus tab|`dayframe-focus-meta-v1`|recent records in context, `delete_focus_record`|`list_history` focus, `delete_task` area `focus_sessions`|none|yes; MCP delete preview|delete confirms; MCP exact start time + token|none: a deleted record is gone|online only|mcp.test, record-deletes.test, recordCommands.test|implemented|
|F4 interleaved pomodoro|Focus tab|`dayframe-pomodoro-rotations-v1`, `dayframe-pomodoro-progress-v1`|`add_rotation`, `update_rotation`, `delete_rotation`, with an app per subject|`list_habits` view run_setup, `edit_item` area `rotations`, `delete_task` area `rotations`|none; apps need personal|yes; MCP delete preview|delete confirms; MCP exact name + token|app toast; MCP none|record sync|ai.test, subjectApps.test, habit-details.test|implemented|
|F5 break ideas|Focus break|`dayframe-break-ideas-v1`|`add_break_idea`, `delete_break_idea`; every request lists them|`list_habits` view run_setup, `edit_item` area `break_ideas` (add), `delete_task` area `break_ideas`|none|yes; MCP delete preview|delete confirms; MCP exact text + token|app toast; MCP none|record sync|itemCommands.test, habit-details.test|implemented|
|W1 thought diary|Diary tab|diary record|`add_diary`, `delete_diary`, read via attachment|`get_personal_record` thought (one date or a range), `edit_item` thought append (no revision) or replace (revision, older text kept), `delete_task` area thought|personal|yes|delete confirms (token)|app toast; replaced text stays under 다른 기록|record sync|ai.test, writing.test|implemented|
|W2 rewrite diary (우정잉 일기)|Diary tab|rewrite record|none (`open_screen` only)|none|—|—|—|—|record sync|—|excluded: private writing, never shared with an assistant|
|W3 insights and commitments|Growth|`dayframe-insights-v1`, `dayframe-active-resolution-v1`|`add_insight`, `update_insight`, `delete_insight`, `choose_resolution`, `clear_resolution`|`get_personal_record` insights, `edit_item` insights (also active for 하루의 다짐), `delete_task` area insights|personal|yes|delete confirms (token)|app toast|record sync|ai.test, writingCommands.test, writing.test|implemented|
|W3b where an insight was met and what it means|Insight composer and sheet, `/resolution/capture`|`moment`, `meaning`, `link` in `dayframe-insights-v1`|`capture_insight` (new), `update_insight`; words only with 일기·돌아보기|none yet|personal|yes|no|app toast|record sync; an older app keeps the fields but leaves them out of its own backup file|insights/model.test, writingCommands.test|next|
|W11 오늘의 한 줄 and 이번 주의 말|하루의 다짐 card, `/resolution/evening`, `/resolution/sunday`|`dayframe-resolution-lines-v1` by day|`set_resolution_line`, `delete_resolution_line`; words only with 일기·돌아보기|none yet|personal|yes|delete and a clear confirm|app toast|record sync|insights/resolutionSync.test, resolutionLines.test, writingCommands.test|next|
|W4 mistakes|Diary → 실수노트|`dayframe-mistake-notes-v1`, mistake memo|`add_mistake`, `update_mistake`, `delete_mistake`, `set_week_commitment`, `link_mistake_task`|`get_personal_record` mistakes, `edit_item` mistakes, `delete_task` area mistakes. The AI summaries stay the app's own|personal|yes|delete confirms (token)|app toast|record sync|workspaceCommands.test, writingCommands.test, writing.test|implemented|
|W5 weekly memo|Diary → 주간 메모|weekly memo record|`set_weekly_memo`|`set_weekly_memo`|personal|yes|no|older text kept|online only|mcp.test|implemented|
|W6 bucket list and practices|Growth|growth records|`add_wish`, `add_practice` without an attachment; `update_wish`, `reorder_wishes`, `delete_wish`, `update_practice`, `log_practice`, `update_practice_log`, `delete_practice_log`, `set_practice_pledge`, `delete_practice_pledge` on what the attachment shows|`get_personal_record` and `edit_item` bucket, practices, practice_day, practice_week; `delete_task` for all but practices, which are archived|personal|yes|delete confirms (token)|app toast except for deletes; other versions stay with their item|record sync|writingCommands.test, writingRuntime.test, writing.test|implemented|
|W7 legacy memo copies|none (archive)|legacy record|none|none|—|—|—|—|record sync|—|excluded: read-only archive of an old format|
|W8 AI review notes|Review screen|`dayframe-ai-review-v1`|none|none|—|—|—|—|record sync|—|excluded: produced by the in-app review itself|
|W10 free notes (자유노트, 독후감)|Diary → 자유노트, Reading → a book|one record per note, `dayframe-note-v1-`|`add_free_note` (a new note only), read via attachment|`get_personal_record` free_notes, `edit_item` free_notes (add, update, append; deleting and restoring stay in the app)|personal|yes|—|replaced text kept in the note|online only|mcp.test|next|
|W9 에일리 chat|Ask screen|ask chat record|none|none|—|—|—|—|record sync|—|excluded: the assistant's own conversation|
|R1 reading|Reading tab|reading book|`set_reading_goal`, `add_reading_book`, `log_reading`, `update_reading_book` (reopen too), `remove_reading_book`|`get_personal_record` reading, `edit_item` reading, `list_history` reading, `delete_task` area `reading`|personal|yes|removing a book confirms; MCP exact title + token|app toast for a removed book; MCP none|record sync|mcp.test, record-deletes.test, recordCommands.test|implemented|
|K1 skincare routine and checks|Skin tab|skin records|`edit_skin_routine` (one line or one half day each), `check_skin` (today, as in the app)|`get_skincare_routine`, `set_skincare_routine`, `get_personal_record` skin_checks, `edit_item` skin_checks (today)|personal for checks; the routine none|yes|no|app toast; older text kept|record sync|mcp.test, routineEdits.test, writingCommands.test, writing.test|implemented|
|X1 workout routines|Workout tab|workout book|`edit_workout_routine`, `add_workout_routine`, `delete_workout_routine`, `reorder_workout_routines`, `restore_workout_routines`, `delete_workout_record`|`get_workout_routines`, `set_workout_routines`, `delete_task` area `workouts`|routines none; a workout record personal|yes|deletes confirm; MCP exact name + token|app toast; previous copy|record sync; restoring online only|mcp.test, record-deletes.test, routineEdits.test, recordCommands.test|implemented|
|X2 workout memos and tips|Workout session|workout book|`set_workout_memo`, `set_workout_tip`|`get_personal_record` workout_month, workout_memos, workout_tips, `set_workout_routines` memo, tip|personal|yes|no|older text kept|record sync|workspaceCommands.test, mcp.test|implemented|
|X3 workout program|Program screen|program pages|`set_workout_program`|`get_personal_record` workout_program, workout_readiness, workout_1rm, workout_sets, `set_workout_routines` program|personal|yes|no|revision guard|online only|workspaceCommands.test, mcp.test|implemented|
|X4 default workout rest|Workout tab → 운동 추가|settings synced per field with the account, `dayframe-workout-rest` (seconds, 90 when absent)|none yet|none yet|none|—|no|no|settings sync|register.test, routineDrafts.test|next|
|A1 navigation|Every screen|router|`open_screen`, `open_task`, `open_list`, `open_habit`|none|—|yes|no|—|local|workspaceCommands.test|phone-only|
|A2 tab bar|Settings → 탭|settings synced per field with the account (`dayframe-last-tab-v1` stays on the device)|`hide_tab`, `show_tab`, `reorder_tabs`|`edit_item` settings `tab_order`, `hidden_tabs`|personal|yes|no|app toast|settings sync|workspaceCommands.test, settings.test|implemented|
|A3 app settings, views and sorts|Settings, screen menus|settings synced per field with the account, `new_task_date` on the profile|`update_setting`|`get_personal_record` settings, `edit_item` settings with its version; the day start and the focus guard are read-only there|personal|yes|no|app toast|settings sync, checked by a read after the write|ai.test, moreSettings.test, settings.test|implemented|
|A4 onboarding hints|First run|`dayframe-onboarding-dismissed-v1`|none|none|—|—|—|—|record sync|—|excluded: one-time hint state|
|A5 history and stats|History screens|—|context|`list_history`|reading needs personal|—|—|—|—|mcp.test|implemented|
|A6 backup, account and sign-in|Settings|files, auth|none|none|—|—|—|—|—|—|excluded: credentials and whole-account files stay with the owner|

## 에일리 command inventory

Every command, with its matrix row.

|Command|Row|
|---|---|
|`add_task`|T1, T6, T19|
|`update_task`|T2, T3, T9, T11, T12, T19|
|`complete_task`, `reopen_task`|T4|
|`skip_task_occurrence`|T5|
|`promote_subtask`|T6|
|`reschedule_overdue`|T7|
|`delete_task`|T8|
|`reorder_today`|T10|
|`reorder_tasks`|T10|
|`duplicate_task`|T6|
|`add_template`, `delete_template`|T13|
|`add_break_idea`, `delete_break_idea`|F5|
|`add_run_length`, `remove_run_length`|H7|
|`open_filter`, `add_filter`, `update_filter`, `delete_filter`|T14|
|`search_tasks`|T15|
|`start_run_focus`, `advance_run_focus`, `stop_run_focus`|T16|
|`add_list`, `update_list`, `delete_list`, `reorder_lists`|L1|
|`add_section`, `update_section`, `delete_section`, `reorder_sections`|L2|
|`add_tag`, `update_tag`, `delete_tag`|L3|
|`add_habit`, `update_habit`|H1, H7|
|`log_habit`|H2|
|`archive_habit`, `unarchive_habit`|H3|
|`delete_habit`|H4|
|`set_habit_reminder`|H5|
|`reorder_habits`|H6|
|`set_day_kind`, `set_weekday_kind`|D1|
|`add_day_type`, `restore_day_type`, `update_day_type`, `reorder_day_types`|D4|
|`merge_day_type`, `delete_day_type`|D2|
|`undo_day_type_change`|D3 (E)|
|`update_setting`|A3, P1|
|`complete_planning`, `skip_planning`|P2, P3 (E)|
|`bind_planning_habit`|P4 (E)|
|`save_planning_draft`|P5 (E)|
|`accept_planning_draft`|P6 (E)|
|`set_schedule_feedback`|P9|
|`start_focus`, `pause_focus`, `resume_focus`, `finish_focus`|F1|
|`add_rotation`, `update_rotation`, `delete_rotation`|F4|
|`add_diary`, `delete_diary`|W1|
|`add_insight`, `update_insight`, `delete_insight`, `choose_resolution`, `clear_resolution`|W3|
|`capture_insight`|W3b|
|`set_resolution_line`, `delete_resolution_line`|W11|
|`add_free_note`|W10|
|`add_mistake`, `update_mistake`, `delete_mistake`, `set_week_commitment`, `link_mistake_task`|W4|
|`add_wish`, `update_wish`, `reorder_wishes`, `delete_wish`, `add_practice`, `update_practice`, `log_practice`, `update_practice_log`, `delete_practice_log`, `set_practice_pledge`, `delete_practice_pledge`|W6|
|`check_skin`|K1|
|`set_weekly_memo`|W5|
|`set_reading_goal`, `add_reading_book`, `log_reading`, `update_reading_book`, `remove_reading_book`|R1|
|`delete_focus_record`|F3|
|`edit_skin_routine`|K1|
|`edit_workout_routine`, `add_workout_routine`, `delete_workout_routine`, `reorder_workout_routines`, `restore_workout_routines`, `delete_workout_record`|X1|
|`set_workout_memo`, `set_workout_tip`|X2|
|`set_workout_program`|X3|
|`open_screen`, `open_task`, `open_list`, `open_habit`|A1|
|`hide_tab`, `show_tab`, `reorder_tabs`|A2|

## MCP tool inventory

The 23 tool names and their order are frozen (connector caches depend on them). New capability arrives only as optional
params or new `area` values.

|Tool|Rows|
|---|---|
|`get_personal_record`|T9, T10, P1–P5, W1, W3, W4, W6, W10, R1, K1, X2, X3|
|`set_weekly_memo`|W5|
|`list_history`|F3, A5, R1|
|`get_day_types`|D2, D3, H7|
|`merge_day_type`, `delete_day_type`|D2|
|`get_skincare_routine`, `set_skincare_routine`|K1|
|`get_workout_routines`, `set_workout_routines`|X1|
|`list_tasks`|T15|
|`add_task`|T1, T6, T11, T12, T19|
|`update_task`|T2, T3, T5, T11, T12, T19|
|`complete_task`, `reopen_task`|T4|
|`delete_task`|T8, L2, L3, T13, T14, F3, F4, F5, R1, X1|
|`move_overdue_to_today`|T7|
|`list_projects`|L1, T13, T14|
|`list_habits`, `add_habit`|H1, H5, H7, F4, F5|
|`log_habit`|H2|
|`remove_habit`|H3, H4|
|`edit_item`|L1–L3, T13, T14, H1, H3, H5–H7, F4, F5, D1, D4, P1–P5, T9, T10, R1, W10, A2, A3|

Areas: `thought`, `mistakes`, `weekly_memo`, `insights`, `bucket`, `practices`, `practice_day`, `practice_week`,
`skin_checks`, `workout_month`, `workout_memos`, `workout_tips`, `workout_program`, `workout_readiness`, `workout_1rm`,
`workout_sets`, `reading`, `free_notes`, `meditation_settings`, `planning_settings`, `planning_day`, `planning_bindings` (E), `planning_draft` (E),
`schedule_feedback`, `daily_focus` (E), `today_order` (E), `settings`; history areas `focus`, `completions`, `completed`, `habit`; edit areas
`projects`, `project_meta`, `sections`, `tags`, `filters`, `templates`, `habits`, `rotations`, `break_ideas`, `run_lengths`, `day_types`; delete areas
`focus_sessions`, `workouts`.

## Synced record inventory

Every generic mirrored record key (`recordKeys`) and the row that covers it. Planning, drafts, bindings and program
pages live in their own books and are covered by rows P1–P6 and X3.

|Record|Row|
|---|---|
|`dayframe-diary-entries-v1`|W1|
|`dayframe-diary-rewrites-v1`|W2|
|`dayframe-mistake-memo-v1`|W4|
|`dayframe-mistake-weekly-memos-v1`|W5|
|`dayframe-schedule-feedback-v1`|P9|
|`dayframe-resolution-lines-v1`|W11|
|`dayframe-mistake-memo-copies-v1`|W7|
|`dayframe-ask-chat-v1`|W9|
|`dayframe-mistake-notes-v1`|W4|
|`dayframe-habit-meta-v1`|H5, H7, D2|
|`dayframe-project-meta-v1`|L1|
|`dayframe-checklist-templates`|T13|
|`dayframe-reminder-overrides`|T12, H5|
|`dayframe-recent-searches-v1`|T15 (device history, not offered to assistants)|
|`dayframe-ai-review-v1`|W8|
|`dayframe-saved-filters-v1`|T14|
|`dayframe-dismissed-completions-v1`|T17|
|`dayframe-daily-focus-v1`|T9|
|`dayframe-today-folded`|T18|
|`dayframe-today-order-v1`|T10|
|`dayframe-focus-guard-v1`|F2|
|`dayframe-focus-meta-v1`|F3|
|`dayframe-focus-session-mod`|F1|
|`dayframe-focus-rest-v1`|F1|
|`dayframe-onboarding-dismissed-v1`|A4|
|`dayframe-last-tab-v1`|A2|
|`dayframe-habit-order-v1`|H6|
|`dayframe-task-links-v1`|T11|
|`dayframe-task-apps-v1`|T19 (package names: account sync only, never in a backup file)|
|`dayframe-task-pomodoro-v1`|T20|
|`dayframe-day-type-v1`|D1, D2, D4|
|`dayframe-routine-apps-v1`|H7|
|`dayframe-insights-v1`|W3|
|`dayframe-active-resolution-v1`|W3 (하루의 다짐 selection, read with insights)|
|`dayframe-break-ideas-v1`|F5|
|`dayframe-routine-durations-v1`|H7|
|`dayframe-pomodoro-rotations-v1`|F4|
|`dayframe-pomodoro-progress-v1`|F4|

## Hard confirmation for permanent deletes

- MCP `delete_task` and `remove_habit` (mode delete): an ID alone returns a preview (title or name, subtasks, completed
  and repeat state, history) with a `confirm_token`, and deletes nothing. Deleting needs `expected` equal to the current
  exact name, that `confirm_token` and `confirm_delete: true`. A call without the token only previews. The token is a
  digest of the previewed state (name, last change, subtask counts, completion, habit history); if it no longer matches,
  the call returns a fresh preview with `refused` and deletes nothing. The delete itself is also conditional on the name.
  `preview_only: true` always previews. Subtask counts walk every parent and are capped at 2000, shown as "N+".
- MCP `log_habit` clear: when the recovery migration is missing, the permanent fallback follows the same contract
  (preview with `confirm_token`, then `expected` habit name, token and `confirm_delete: true`).
- 에일리: every delete already opens the confirmation dialog, with the completed-task warning for permanent ones.

## Next batch (P1)

The same gaps, one line each, are the `todo` entries of `packages/shared/operations.ts`.

1. Deleting a whole list through MCP (L1) waits for the owner's answer: it removes every task in it for good.
2. A habit's goal through MCP (H1): the app moves the logs to a new habit, so it needs a server change.
3. A task's own 뽀모도로 (T20) for 에일리 and MCP.
4. Changing an existing free note through 에일리, and deleting one through an assistant (W10). 에일리 only adds a new one.
5. The default workout rest (X4) for 에일리 and MCP. MCP needs a server change.
6. Where an insight was met and what it means (W3b), and 오늘의 한 줄 (W11), through MCP. Both need a server change.
