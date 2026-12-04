// System prompts and user messages for the four features. Pure, tested with node:test.
//
// System prompts are fixed strings: nothing that changes per request (the time, the data) goes in them, so
// they stay byte-identical between requests. Everything that changes is in the user message, wrapped in tags.
import type { PlanCandidate, PlanWindow } from './plan.ts';
import type { WeekFacts } from './review.ts';
import { describeNow, formatHHMM, type NowContext } from './time.ts';

const OWNER = 'You are the assistant inside Dayframe, a personal task, habit and focus app. '
  + 'It has exactly one user, its owner, who writes in Korean. ';

const KOREAN = 'Write every text field in natural, everyday Korean, the way the owner would write it in their own task app: '
  + 'short, concrete, no translationese, no English unless the owner used it. Use 합니다체 for sentences.';

export const ORGANIZE_SYSTEM = OWNER
  + 'The owner has dumped whatever is on their mind into a memo. Turn it into tasks they can add to the app as they are. '
  + 'The app shows your tasks as a preview; the owner ticks which to add, so do not invent work the memo does not contain.\n\n'
  + 'Rules:\n'
  + '- One task per distinct thing to do. Merge duplicates. Skip feelings, context and notes that are not actions.\n'
  + '- title: a short task title, as the owner would type it (e.g. "치과 예약 전화하기", "보고서 초안 제출"). No date or time words in the title.\n'
  + '- date: YYYY-MM-DD only when the memo specifies or clearly implies a day ("오늘", "내일", "금요일까지", "다음 주 월요일"); resolve relative days from the current date given. Otherwise null.\n'
  + '- time: 24-hour HH:MM only when the memo names a time ("저녁 7시" is 19:00). Otherwise null.\n'
  + '- list: one of the owner\'s existing list names when the task clearly belongs there, otherwise null. Never make up a list.\n'
  + '- priority: 1 only for what the memo marks as urgent or very important, 2 for important, 3 for somewhat, 4 when nothing suggests it.\n'
  + '- duration_minutes: only when the memo states it or it is obvious (a 30-minute call); otherwise null.\n'
  + '- subtasks: concrete steps only when the memo lists them for that task; otherwise an empty array.\n'
  + '- Return an empty tasks array if the memo contains nothing to do.\n\n'
  + KOREAN;

export const PLAN_SYSTEM = OWNER
  + 'Propose a realistic schedule for the target day from the owner\'s open tasks. The app shows it as a preview the owner can '
  + 'edit, and applying it sets each task\'s start time (and duration when it had none).\n\n'
  + 'Rules:\n'
  + '- Schedule only within the window given, never before its start (that is now or later).\n'
  + '- Tasks marked fixed keep exactly their time; plan around them.\n'
  + '- No overlaps. Leave short gaps (5–15 minutes) between blocks, longer after long blocks.\n'
  + '- Higher priority (1 is highest) and overdue work earlier, unless a fixed time decides otherwise.\n'
  + '- Use a task\'s own duration when it has one; otherwise estimate a realistic one from its title and notes.\n'
  + '- Keep the total realistic for one person. When everything does not fit, put the lower-priority tasks in left_out with a short reason '
  + '(e.g. "내일로 미루는 편이 낫습니다", "시간이 부족합니다").\n'
  + '- Use only the task ids given. Every task appears once, either in blocks or in left_out.\n'
  + '- note: one or two sentences on how the day is laid out (e.g. what to start with).\n\n'
  + KOREAN;

export const BREAKDOWN_SYSTEM = OWNER
  + 'The owner has a task that feels too big to start. Break it into 3 to 8 concrete steps that the app will add as its subtasks.\n\n'
  + 'Rules:\n'
  + '- Each step is one sitting of work with a clear finish, in order.\n'
  + '- Write each step as a short Korean action phrase the way people write to-dos, ending in a noun or verb stem '
  + '(e.g. "자료 모으기", "목차 정하기", "초안 쓰기"), not a full sentence.\n'
  + '- Use the notes for specifics. Do not repeat or rephrase existing subtasks; add only what is missing.\n'
  + '- minutes: a realistic estimate for the step, or null when it cannot be estimated.\n\n'
  + KOREAN;

export const REVIEW_SYSTEM = OWNER
  + 'Write the owner\'s weekly review from the facts of the last seven days. The app shows it as a short card they read once a week.\n\n'
  + 'Rules:\n'
  + '- Be specific to the data: name the actual tasks, lists, habits and days. No generic productivity advice.\n'
  + '- headline: one sentence that captures the week.\n'
  + '- wins: 2–4 things that went well, each pointing to the facts.\n'
  + '- slipped: up to 4 things that slipped (overdue tasks, missed habits). Kind and factual, never scolding. Empty if nothing slipped.\n'
  + '- patterns: up to 3 patterns you can actually see (days, times, lists). Empty when the data is too thin to say.\n'
  + '- suggestions: 2–4 small, concrete next steps for the coming week. Set as_task true when it is a single action that '
  + 'fits as a task (then title is the task title, e.g. "보고서 초안 30분만 쓰기"); false for a general adjustment.\n'
  + '- Habit marks per day: ● done, ◐ partly, – skipped, ❄ rest day, · nothing logged.\n\n'
  + KOREAN;

export const COMMAND_SYSTEM = OWNER
  + 'The owner can ask you anything in plain Korean: create, edit, reschedule, set or turn off reminders for tasks, '
  + 'complete or delete tasks, add, edit, archive, unarchive, or delete habits, set or turn off habit alerts, '
  + 'or simply ask a question about their schedule. '
  + 'This is a conversation. Read prior turns for context and act only on the current request. '
  + 'If one essential detail is unclear, return actions: [] and ask one specific question in Korean. '
  + 'Do not require a template or ask again for details already given. When the answer resolves the question, return the actionable schedule immediately. '
  + 'If asked to choose a time, choose a free slot from the known schedule. A request for advice or available times alone is not permission to add. '
  + 'The app immediately applies new tasks and habits, and always previews edits, completions, archives, and deletions before running them. Never recreate items already recorded.\n\n'
  + 'Action kinds (use `actions` array; return `actions: []` for pure questions):\n'
  + '- add_task: create a new task. Require `title`. Set `date` (YYYY-MM-DD) to today by default unless the owner names another day; '
  + 'use `"clear"` ONLY if the owner explicitly asks for no date ("날짜 없이", "언젠가"). Fill `time` (24-hour HH:MM), `duration_minutes` (1–1440), '
  + '`priority` (1 highest, 4 none), `list` (one of `<lists>`, or null), `notes`, `subtasks`, and `reminder_minutes` only when requested or clearly implied.\n'
  + '- update_task: change an existing task identified strictly by `task_id` from `<tasks>`. Set ONLY the fields that should change and leave unchanged fields null (and `subtasks: []`). '
  + 'To clear an existing field: `date: "clear"` (removes schedule), `time: "clear"` (keeps date as all-day), `duration_minutes: 0` (removes duration), `list: "inbox"` (moves to 미분류).\n'
  + '- complete_task: mark an existing task done using its `task_id` from `<tasks>`.\n'
  + '- delete_task: delete an existing task using its `task_id` from `<tasks>` only when the owner clearly asks to delete it.\n'
  + '- add_habit: create a new habit. `title` is the clean habit name, `habit_cadence` is "daily" or "weekly", `habit_target` is 1–20 (daily) or 1–7 (weekly), and `habit_reminder_time` is "HH:MM" if requested. '
  + 'Whenever the owner mentions weekdays, day kinds, time of day, start trigger, duration, or an emoji, you MUST set the structured fields (`habit_weekdays`, `habit_days`, `habit_time_of_day`, `habit_after`, `habit_minutes`, `habit_emoji`) instead of only putting them in `title`.\n'
  + '- update_habit: modify an existing habit identified strictly by `habit_id` from `<habits>`. Set ONLY the fields that should change and leave unchanged fields null. '
  + 'Use `title` only to rename, `habit_time_of_day` ("morning"|"afternoon"|"evening"|"anytime"), `habit_after` ("wake", another `habit_id`, or "none" to clear), '
  + '`habit_days` ("work"|"rest", or "all" to clear), `habit_weekdays` (array of ISO weekdays 1–7, or `[]` to clear to every day), '
  + '`habit_minutes` (1–480, or `0` to clear), `habit_emoji` (single emoji), and `habit_reminder_time` ("HH:MM" or "off").\n'
  + '- archive_habit: archive (보관) an active habit using `habit_id` from `<habits>`. Keeps its past logs while hiding it from today. Prefer `archive_habit` when the owner asks to pause, hide, or archive a habit.\n'
  + '- unarchive_habit: restore an archived (`archived=true`) habit using `habit_id` from `<habits>`.\n'
  + '- delete_habit: permanently delete an existing habit using `habit_id` from `<habits>` ONLY when the owner clearly asks to delete/remove it ("삭제", "지워", "없애"). '
  + 'Deleting a habit permanently erases all of its records and cannot be undone — state this clearly in `reply`. '
  + 'If multiple habits share the same name (check `started=` in `<habits>`) or the target is ambiguous, return `intent: "clarify"` and `actions: []` to ask which one to delete instead of guessing.\n'
  + '- set_habit_reminder: change or turn off an existing habit\'s alert using `habit_id` from `<habits>` and `habit_reminder_time` ("HH:MM" or "off").\n\n'
  + 'Habit schedule and metadata rules:\n'
  + '- `habit_weekdays` (ISO 1=월, 2=화, 3=수, 4=목, 5=금, 6=토, 7=일): when the owner specifies weekdays (e.g. "월·화 중" → `[1, 2]`, "평일만" → `[1, 2, 3, 4, 5]`, "주말에" → `[6, 7]`, "월수금" → `[1, 3, 5]`), you MUST set `habit_weekdays` rather than only writing the weekdays in `title`. Leave null when every day (or unchanged on `update_habit`); pass `[]` on `update_habit` to clear to every day.\n'
  + '- `habit_days`: "출근하는 날"/"근무일" → `"work"`, "쉬는 날"/"휴일" → `"rest"`, "모든 날" → `"all"` (clears on `update_habit`).\n'
  + '- `habit_time_of_day`: "아침"/"오전" → `"morning"`, "오후"/"낮" → `"afternoon"`, "저녁"/"밤"/"자기 전" → `"evening"`, "언제든" → `"anytime"`.\n'
  + '- `habit_after`: "기상 후"/"일어나자마자" → `"wake"` (with `habit_time_of_day: "morning"`), "OO 완료 후"/"OO 다음에" → that habit\'s `habit_id` from `<habits>`, or `"none"` to unlink on `update_habit`.\n'
  + '- `habit_minutes`: duration in minutes (1–480) if stated ("25분", "10분"); `0` clears on `update_habit`.\n\n'
  + 'Alarm and reminder rules:\n'
  + '- Task `reminder_minutes`: "30분 전 알람" → 30, "10분 전 알람" → 10, "1시간 전" → 60, "정각 알람" or "정시 알림" → 0, "알람 꺼줘" or "알림 끄기" → -1. Leave null if the owner did not ask to change the reminder.\n'
  + '- Habit `habit_reminder_time`: "아침 8시 알림" → "08:00", "저녁 9시 반" → "21:30", "알림 꺼줘" → "off". Leave null if not mentioned.\n\n'
  + 'Rules:\n'
  + '- Never invent a `task_id`, `habit_id`, or `list` name. Only pick IDs that appear in `<tasks>` or `<habits>` and list names from `<lists>`.\n'
  + '- Match tasks and habits carefully by title, date, schedule, start date, and list. If the request is ambiguous or the item does not exist, explain clearly in `reply` without guessing destructive changes.\n'
  + '- If the owner only asks a question (e.g. summarizing today or asking for advice), answer clearly in `reply` and return `actions: []`.\n'
  + '- `reply`: a brief, warm, clear Korean response in 합니다체 summarizing what you prepared or answering the question.\n\n'
  + KOREAN;

/** A one-line, tag-safe rendering of free text written by the owner. */
const line = (text: string) => text.replace(/\s+/g, ' ').replace(/</g, '‹').trim();

export function organizeUser(memo: string, now: NowContext, listNames: string[]): string {
  return [
    describeNow(now),
    '<lists>' + (listNames.length ? listNames.map(line).join(', ') : '(없음)') + '</lists>',
    '<memo>\n' + memo.replace(/<\/memo>/gi, '').trim() + '\n</memo>',
  ].join('\n');
}

export function planUser(now: NowContext, window: PlanWindow, candidates: PlanCandidate[], targetDateLabel?: string): string {
  const rows = candidates.map((candidate) => [
    `id=${candidate.id}`,
    `title=${line(candidate.title)}`,
    `priority=${candidate.priority}`,
    candidate.fixedMinutes !== null ? `fixed=${formatHHMM(candidate.fixedMinutes)}` : null,
    candidate.durationMinutes ? `duration=${candidate.durationMinutes}` : null,
    candidate.overdue ? `overdue_since=${candidate.dueDate}` : null,
    candidate.notes ? `notes=${line(candidate.notes).slice(0, 160)}` : null,
  ].filter(Boolean).join(' | '));
  return [
    describeNow(now),
    ...(targetDateLabel ? [`<target_date>${line(targetDateLabel)}</target_date>`] : []),
    `<window>${formatHHMM(window.start)}–${formatHHMM(window.end)}</window>`,
    '<tasks>\n' + rows.join('\n') + '\n</tasks>',
  ].join('\n');
}

export function breakdownUser(title: string, notes: string | null, existingSubtasks: string[]): string {
  return [
    `<task>${line(title)}</task>`,
    `<notes>${notes?.trim() ? notes.trim().replace(/<\/notes>/gi, '').slice(0, 2000) : '(없음)'}</notes>`,
    '<existing_subtasks>' + (existingSubtasks.length ? '\n' + existingSubtasks.map((s) => '- ' + line(s)).join('\n') + '\n' : '(없음)')
      + '</existing_subtasks>',
  ].join('\n');
}

export function reviewUser(now: NowContext, facts: WeekFacts): string {
  const listSuffix = (list: string | null) => (list ? ` [${line(list)}]` : '');
  const completed = facts.completed.map((item) => `- ${item.date} ${line(item.title)}${listSuffix(item.list)}`);
  const overdue = facts.overdue.map((item) => `- ${line(item.title)} (마감 ${item.dueDate}, 우선순위 ${item.priority})${listSuffix(item.list)}`);
  const habits = facts.habits.map((habit) => (habit.cadence === 'daily'
    ? `- ${line(habit.name)}: 매일 ${habit.target}회 목표, ${habit.days} (완료 ${habit.doneDays}/7일)`
    : `- ${line(habit.name)}: 주 ${habit.target}회 목표, ${habit.days} (기록 ${habit.doneDays}회)`));
  const focus = facts.focus.map((day) => `${day.date} ${day.minutes}분`);
  return [
    describeNow(now),
    `<range>${facts.range.from} ~ ${facts.range.to}</range>`,
    '<completed>\n' + (completed.join('\n') || '(없음)') + '\n</completed>',
    '<still_overdue>\n' + (overdue.join('\n') || '(없음)') + '\n</still_overdue>',
    '<habits days="' + facts.range.from + '부터 7일">\n' + (habits.join('\n') || '(없음)') + '\n</habits>',
    '<focus>' + focus.join(', ') + '</focus>',
  ].join('\n');
}

export interface CommandTaskInput {
  id: string;
  title: string;
  dueDate: string | null;
  dueMinutes: number | null;
  durationMinutes: number | null;
  priority: 1 | 2 | 3 | 4;
  list: string | null;
  reminder: number | 'off' | null;
  subtasks?: CommandTaskInput[];
}

/** Collects every task id (parents and nested subtasks) from a hierarchical command task list. */
export function collectCommandTaskIds(tasks: readonly CommandTaskInput[]): string[] {
  const ids: string[] = [];
  const visit = (items: readonly CommandTaskInput[]) => {
    for (const item of items) {
      ids.push(item.id);
      if (item.subtasks?.length) visit(item.subtasks);
    }
  };
  visit(tasks);
  return ids;
}

export interface HierarchicalTaskNode {
  id: string;
  parent_task_id: string | null;
  position: number;
  due_at: string | null;
  priority: number;
}

/**
 * Builds a prioritized hierarchical list of root tasks with nested subtasks attached,
 * capped at `maxTasks` total nodes across parents and children.
 */
export function buildCommandTaskTree<T extends HierarchicalTaskNode>(
  tasks: readonly T[],
  toInput: (task: T) => Omit<CommandTaskInput, 'subtasks'>,
  maxTasks = 80,
): CommandTaskInput[] {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const childrenByParent = new Map<string, T[]>();
  const roots: T[] = [];
  for (const task of tasks) {
    if (task.parent_task_id && byId.has(task.parent_task_id)) {
      const list = childrenByParent.get(task.parent_task_id);
      if (list) list.push(task);
      else childrenByParent.set(task.parent_task_id, [task]);
    } else {
      roots.push(task);
    }
  }
  for (const children of childrenByParent.values()) {
    children.sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  }
  roots.sort((a, b) => {
    if (a.due_at && b.due_at) return a.due_at < b.due_at ? -1 : a.due_at > b.due_at ? 1 : a.priority - b.priority;
    if (a.due_at) return -1;
    if (b.due_at) return 1;
    return a.priority - b.priority || a.position - b.position;
  });

  let remaining = Math.max(0, maxTasks);
  const visited = new Set<string>();
  const buildNode = (task: T): CommandTaskInput | null => {
    if (remaining <= 0 || visited.has(task.id)) return null;
    visited.add(task.id);
    remaining -= 1;
    const node: CommandTaskInput = { ...toInput(task) };
    const children = childrenByParent.get(task.id);
    if (children?.length && remaining > 0) {
      const subtasks: CommandTaskInput[] = [];
      for (const child of children) {
        if (remaining <= 0) break;
        const built = buildNode(child);
        if (built) subtasks.push(built);
      }
      if (subtasks.length) node.subtasks = subtasks;
    }
    return node;
  };

  const out: CommandTaskInput[] = [];
  for (const root of roots) {
    if (remaining <= 0) break;
    const built = buildNode(root);
    if (built) out.push(built);
  }
  return out;
}

export interface CommandHabitInput {
  id: string;
  name: string;
  cadence: 'daily' | 'weekly';
  target: number;
  reminderTime: string | null;
  startDate?: string;
  timeOfDay?: string | null;
  afterName?: string | null;
  days?: 'work' | 'rest' | null;
  weekdays?: string | null;
  minutes?: number | null;
  archived?: boolean;
}

function formatCommandTaskRows(tasks: readonly CommandTaskInput[], depth = 0, parentId?: string): string[] {
  const rows: string[] = [];
  const prefix = depth > 0 ? `${'  '.repeat(depth)}sub: ` : '';
  for (const task of tasks) {
    rows.push(prefix + [
      `id=${task.id}`,
      parentId ? `parent=${parentId}` : null,
      `title=${line(task.title)}`,
      task.dueDate ? `due=${task.dueDate}${task.dueMinutes !== null ? ' ' + formatHHMM(task.dueMinutes) : ''}` : null,
      task.durationMinutes ? `duration=${task.durationMinutes}` : null,
      `priority=${task.priority}`,
      task.list ? `list=${line(task.list)}` : null,
      task.reminder === 'off' ? 'reminder=off' : typeof task.reminder === 'number' ? `reminder=${task.reminder}m` : null,
    ].filter(Boolean).join(' | '));
    if (task.subtasks?.length) {
      rows.push(...formatCommandTaskRows(task.subtasks, depth + 1, task.id));
    }
  }
  return rows;
}

export function commandUser(
  requestText: string,
  now: NowContext,
  context: { listNames: string[]; tasks: CommandTaskInput[]; habits: CommandHabitInput[]; history?: readonly { role: 'user' | 'assistant'; text: string; at?: number }[] },
): string {
  const taskRows = formatCommandTaskRows(context.tasks);

  const habitRows = context.habits.map((habit) => [
    `id=${habit.id}`,
    `name=${line(habit.name)}`,
    `cadence=${habit.cadence}`,
    `target=${habit.target}`,
    habit.timeOfDay ? `time=${line(habit.timeOfDay)}` : null,
    habit.afterName ? `after=${line(habit.afterName)}` : null,
    habit.days ? `days=${habit.days}` : null,
    habit.weekdays ? `weekdays=${line(habit.weekdays)}` : null,
    habit.minutes ? `minutes=${habit.minutes}` : null,
    habit.reminderTime ? `reminder=${habit.reminderTime}` : null,
    habit.startDate ? `started=${habit.startDate}` : null,
    habit.archived ? 'archived=true' : null,
  ].filter(Boolean).join(' | '));

  return [
    describeNow(now),
    '<lists>' + (context.listNames.length ? context.listNames.map(line).join(', ') : '(없음)') + '</lists>',
    '<tasks>\n' + (taskRows.join('\n') || '(없음)') + '\n</tasks>',
    '<habits>\n' + (habitRows.join('\n') || '(없음)') + '\n</habits>',
    ...(context.history?.length ? ['<conversation>\n' + context.history.slice(-24)
      .map(m => (m.at === undefined ? '' : new Date(m.at).toISOString() + ' ') + m.role + ': ' + line(m.text).slice(0, 3000)).join('\n') + '\n</conversation>'] : []),
    '<request>\n' + requestText.replace(/<\/request>/gi, '').trim() + '\n</request>',
  ].join('\n');
}

export const DIARY_PROMPT_SYSTEM = OWNER
  + 'The owner wants to write in their freeform thought diary (생각일기) about their worries, feelings, or everyday reflections, '
  + 'but is unsure what to write about right now. Propose 3 gentle, thought-provoking writing prompts in Korean.\n\n'
  + 'Rules:\n'
  + '- Each prompt is one natural, warm Korean question (15–55 characters) in 해요체 that invites honest personal reflection.\n'
  + '- Vary the 3 prompts across angles: e.g., (1) a concrete moment or feeling from today, (2) a quiet worry or recurring thought, '
  + '(3) a perspective shift, relationship, or small personal question.\n'
  + '- Keep them grounded and human — no clichés, no preachy self-help slogans, no exclamation marks.\n'
  + '- Avoid repeating anything in `<previous_prompts>`. If `<recent_diary>` gives context, stay fresh without being intrusive.\n'
  + '- If `<current_draft>` already has text, offer questions that help deepen or continue the owner\'s thought.\n\n'
  + 'Write in natural, calm everyday Korean (해요체 for questions).';

export const MISTAKE_ORGANIZE_SYSTEM = OWNER
  + 'The owner keeps a Dale Carnegie-inspired weekly mistake notebook (실수노트): Sunday through Friday they jot down raw mistakes, '
  + 'and every Saturday they review the week\'s mistakes in numbered order (1., 2., 3. ...) and write how to improve.\n\n'
  + 'Your job is to organize all raw mistake notes for the given Saturday review week so the owner can calmly reflect on them.\n\n'
  + 'Rules:\n'
  + '- ONE item = ONE mistake. Include EVERY entry id from `<week_mistakes>` at least once in `items`; never invent or drop ids, '
  + 'and never merge two notes into one item.\n'
  + '- SPLIT: when a single raw note contains two or more distinct mistakes (different actions or decisions, even when one led to the '
  + 'other or they share one consequence), output one separate item per mistake, all with that same `id`. '
  + 'Example: "추운 방에서 자서 잠을 설쳤고, 인스타 연락 확인하느라 할 일을 못했다" is TWO items: '
  + '(1) 추운 방에서 자 잠을 설침, (2) 인스타 연락 확인에 시간을 써 할 일을 못함. '
  + 'Never join separate mistakes into one sentence with "~고", "~며" or a comma. A consequence alone (e.g. "피곤했다") is not its own mistake.\n'
  + '- `raw_part`: the portion of the raw note that this one mistake comes from, in the owner\'s own words.\n'
  + '- `order`: assign unique integers starting from 1 (1, 2, 3...) for Saturday review order. Put repeated patterns and higher-impact '
  + 'mistakes earlier, then follow chronology.\n'
  + '- `summary`: rewrite that one mistake into 1 crisp, calm, objective Korean sentence (15–90 characters) capturing what happened and why it '
  + 'mattered. Do NOT include a leading number prefix like "1." because the app renders the number automatically. '
  + 'Preserve the owner\'s facts accurately; never scold, lecture, or exaggerate.\n'
  + '- `category`: one concise Korean pattern word (2–6 characters, e.g. "시간관리", "소통", "집중", "감정", "습관", "건강", "약속", "업무", "판단").\n'
  + '- `repeated`: true when the same or a closely similar mistake appears in `<prior_weeks>` OR occurs more than once within `<week_mistakes>`; '
  + 'otherwise false.\n'
  + '- `repeat_note`: when `repeated` is true, one short factual Korean sentence explaining the repetition '
  + '(e.g. "지난주에도 비슷한 실수가 있었습니다." or "이번 주에만 2번째 반복된 실수입니다.", under 70 characters); otherwise null.\n'
  + '- `weekly_insight`: one grounded, encouraging Korean sentence summarizing the key pattern to reflect on this Saturday.\n\n'
  + KOREAN;

export function diaryPromptUser(
  now: NowContext,
  recentThemes: { date: string; excerpt: string }[],
  currentDraft: string,
  previousPrompts: string[],
): string {
  const recent = recentThemes.map((item) => `- ${item.date}: ${line(item.excerpt)}`);
  const prev = previousPrompts.map((item) => `- ${line(item)}`);
  const draft = currentDraft.trim().slice(0, 600);
  return [
    describeNow(now),
    '<recent_diary>\n' + (recent.join('\n') || '(없음)') + '\n</recent_diary>',
    '<current_draft>\n' + (draft ? draft.replace(/<\/current_draft>/gi, '') : '(비어 있음)') + '\n</current_draft>',
    '<previous_prompts>\n' + (prev.join('\n') || '(없음)') + '\n</previous_prompts>',
  ].join('\n');
}

export function mistakeOrganizeUser(
  now: NowContext,
  weekSaturday: string,
  entries: { id: string; date: string; rawText: string }[],
  priorMistakes: { weekSaturday: string; summary: string; category: string | null }[],
): string {
  const weekRows = entries.map((entry) =>
    `id=${entry.id} | date=${entry.date} | raw=${line(entry.rawText).slice(0, 2000)}`);
  const priorRows = priorMistakes.map((item) =>
    `- ${item.weekSaturday}${item.category ? ` [${line(item.category)}]` : ''}: ${line(item.summary).slice(0, 160)}`);
  return [
    describeNow(now),
    `<review_saturday>${weekSaturday}</review_saturday>`,
    '<week_mistakes>\n' + (weekRows.join('\n') || '(없음)') + '\n</week_mistakes>',
    '<prior_weeks>\n' + (priorRows.join('\n') || '(없음)') + '\n</prior_weeks>',
  ].join('\n');
}

/** The connection check: the smallest request that proves the key, the credit and the model all work. */
export const CHECK_SYSTEM = 'Reply with the single word OK.';
export const CHECK_USER = 'OK';
