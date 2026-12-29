import { type MeditationContext, parseMeditation, safeMeditation } from '../meditation/assistant.ts';
import { kindCopy } from '../tasks/taskKindCopy.ts';
import { runCopy, runLabels } from '../taskRun/copy.ts';
import type { RunPreview } from '../taskRun/model.ts';
import { samePomo, type TaskPomo } from '../../../../../packages/shared/taskPomodoro.ts';
import { pomoCopy } from '../tasks/taskPomoCopy.ts';
import { resolveTaskFocusLaunch } from '../focus/focusLaunch.ts';
import { isQuickFilterKey, QUICK_FILTER_LABELS } from '../../lib/search.ts';
import { canFinishPlanning, type PlanningContext } from '../planning/assistant.ts';
import { dayTypeKinds, type DayTypeOperation, dayTypeLabels, parseDayTypeOperation } from './dayTypeCommands.ts';
import { type DayUndo, type PlanningAssist, type PlanningOperation, parsePlanningOperation, planningLabels, planningPrompt } from './planningCommands.ts';
import { planningAiFinish } from '../planning/copy.ts';
import type { NewSavedFilterInput, SavedFilter } from '../tasks/savedFiltersLogic.ts';
import { type DiaryEntry, MAX_FIX_PLAN_CHARS, MAX_MISTAKE_RAW_CHARS, type MistakeEntry } from '../diary/model.ts';
import { FOCUS_LIMITS, type FocusMode } from '../focus/model.ts';
import { type Insight, type InsightPatch, MAX_INSIGHT_CHARS } from '../insights/model.ts';
import { isReadingKind, parseReadingEdit, type ReadingEdit, type ReadingTargets } from '../reading/assistant.ts';
import { reading, readingLabels } from '../reading/copy.ts';
import { isMovableTab, MOVABLE_TABS, type MovableTab, TAB_LABELS, type TabBarConfig } from '../settings/tabBar.ts';

import { type GuideEntry, guidePrompt, type ScreenOrigin } from './appGuide.ts';
import { isItemKind, type ItemOperation, type ItemOrder, parseItemOperation } from './itemCommands.ts';
import { itemLabels } from './itemCopy.ts';
import { parseIsoDate } from './time.ts';
import type { WorkoutEdit, WorkoutTargets } from './workoutWriting.ts';
import { programAi } from '../workout/program/copy.ts';
import { previewProgram, type ProgramEdit, type ProgramTargets } from './programWriting.ts';

import { type FocusRecord, focusRecordView } from './recordCommands.ts';
import { isRecordKind, recordCopy, recordLabels } from './recordCopy.ts';
import { parseRoutineEdit, type RoutineEdit, type RoutineTargets } from './routineEditing.ts';
import { parseSkinEdit, type SkinEdit, type SkinTargets } from './skinEditing.ts';
import { type unseenCopy, writingCopy, writingLabels } from './writingCopy.ts';
import { dayLines, type ResolutionLines } from '../../../../../packages/shared/resolutionLines.ts';
import { cutText, extrasPatch, isWritingKind, parseWritingOperation, type WritingContext, type WritingOperation, type WritingTargets } from './writingCommands.ts';

import { memoChange } from '../../../../../packages/shared/personalRecords.ts';
import { parseRecordDate, reviewSaturdayKey } from '../../../../../packages/shared/recordDate.ts';
import { validWriting } from '../../../../../packages/shared/workout.ts';
import type { BreakIdea } from '../../../../../packages/shared/breakIdeas.ts';
import type { ChecklistTemplate } from '../../../../../packages/shared/templates.ts';
import { changeDays, dayView, describeMove, type DayData, type Removal } from '../../../../../packages/shared/dayChanges.ts';

export const WORKSPACE_LABELS = {
  ...readingLabels, ...runLabels, ...itemLabels, ...recordLabels, ...writingLabels,
  complete_planning: planningAiFinish,
  ...planningLabels,
  set_workout_program: programAi.label,
  set_weekly_memo: '주간 메모 저장',
  set_workout_memo: '운동 한 줄 메모', set_workout_tip: '운동 팁',
  merge_day_type: '하루 유형 합치기', delete_day_type: '하루 유형 삭제',
  ...dayTypeLabels,
  open_screen: '화면 열기', open_task: '할 일 열기', open_list: '목록 열기', open_habit: '습관 열기',
  search_tasks: '할 일 검색', open_filter: '필터 열기', add_filter: '필터 추가', update_filter: '필터 수정', delete_filter: '필터 삭제',
  hide_tab: '탭 숨기기', show_tab: '탭 표시', reorder_tabs: '탭 순서 바꾸기',
  start_focus: '집중 시작', pause_focus: '일시정지', resume_focus: '이어하기', finish_focus: '집중 완료',
  delete_diary: '일기 삭제', update_insight: '깨달음·다짐 수정', delete_insight: '깨달음·다짐 삭제',
  add_mistake: '실수 추가', update_mistake: '실수 수정', delete_mistake: '실수 삭제',
} as const;
export type WorkspaceKind = keyof typeof WORKSPACE_LABELS;
export const WORKSPACE_KINDS = Object.keys(WORKSPACE_LABELS) as WorkspaceKind[];

interface Named { id: string; name: string }
export interface Workspace {
  meditation?: MeditationContext;
  planning?: PlanningContext;
  /** E: planning roles, tomorrow's draft and today's draft. Absent on screens that never built it. */
  planningAssist?: PlanningAssist;
  /** E: whether the latest day-type change can be undone, by the same replay check the save runs. */
  dayUndo?: DayUndo;
  guide: readonly GuideEntry[];
  origin: ScreenOrigin;
  tabs: TabBarConfig;
  tasks: (Named & { checkOnly?: boolean; duration_minutes?: number | null; pomodoro?: TaskPomo })[];
  taskRun?: RunPreview;
  habits: (Named & { archived?: boolean })[];
  dayData?: DayData;
  directory?: ReturnType<typeof dayDirectory>;
  dayRevisions?: number[];
  attachment?: { area: string; date: string; record: unknown; revision?: number; prior?: unknown; workout?: WorkoutTargets;
    program?: ProgramTargets; reading?: ReadingTargets; routine?: RoutineTargets; skin?: SkinTargets;
    writing?: WritingTargets };
  lists: Named[];
  /** What 순서 변경 may move, and within what. */
  order?: ItemOrder;
  subtasks?: (id: string) => number;
  /** The owner's own first, then the ones the app brings. Only the first kind can be deleted. */
  templates?: readonly ChecklistTemplate[];
  breakIdeas?: readonly BreakIdea[];
  /** The newest finished ones, newest first. */
  focusRecords?: readonly FocusRecord[];
  /** 루틴 실행 lengths the owner added, in minutes. 25 is always there besides. */
  runLengths?: readonly number[];
  filters: SavedFilter[];
  focus: { id?: string; paused: boolean; rest: boolean; mode: FocusMode; minutes: number; name?: string; count: number; totalMinutes: number };
  diaries: DiaryEntry[];
  mistakes: MistakeEntry[];
  insights: Insight[];
  allInsights?: WritingContext['allInsights'];
  /** 하루의 다짐 and 다음 주 한 가지 다짐 as they are now. Absent: neither can be changed. */
  resolution?: WritingContext['resolution'];
  commitments?: WritingContext['commitments'];
  newId?: () => string;
  shareWriting: boolean;
}

export type DayOperation = {
  kind: 'merge_day_type' | 'delete_day_type'; change: Removal; preview: DayData; revisions?: number[];
  result: ReturnType<typeof changeDays>['results'][number];
};
type Operation =
  | import('../meditation/assistant.ts').MeditationApproval
  | ReadingEdit
  | ItemOperation
  | RoutineEdit
  | SkinEdit
  | { kind: 'delete_focus_record'; record: FocusRecord }
  | WritingOperation
  | PlanningOperation
  | ProgramEdit
  | WorkoutEdit
  | { kind: 'set_weekly_memo'; key: string; value: ReturnType<typeof memoChange>['value']; prior: unknown; revision: number }
  | DayOperation
  | DayTypeOperation
  | { kind: 'search_tasks'; query: string }
  | { kind: 'open_filter'; filter: SavedFilter }
  | { kind: 'delete_filter'; filter: SavedFilter }
  | { kind: 'add_filter' | 'update_filter'; before?: SavedFilter; input: NewSavedFilterInput }
  | { kind: 'open_screen'; screen: GuideEntry; date?: string }
  | { kind: 'open_task' | 'open_habit' | 'open_list'; target: Named }
  | { kind: 'hide_tab' | 'show_tab'; tab: MovableTab }
  | { kind: 'reorder_tabs'; order: MovableTab[]; previous: MovableTab[] }
  | { kind: keyof typeof runLabels; key: string }
  | { kind: 'start_focus'; mode: FocusMode | undefined; minutes: number | null; target: { kind: 'task' | 'habit'; id: string } | null; plan?: TaskPomo }
  | { kind: 'pause_focus' | 'resume_focus' | 'finish_focus'; session: string }
  | { kind: 'delete_diary'; entry: DiaryEntry }
  | { kind: 'delete_insight'; entry: Insight }
  | { kind: 'update_insight'; entry: Insight; patch: InsightPatch; removes?: boolean }
  | { kind: 'add_mistake'; date: string; text: string }
  | { kind: 'update_mistake'; entry: MistakeEntry; text?: string; plan?: string; reviewed?: boolean }
  | { kind: 'delete_mistake'; entry: MistakeEntry };

/** A card that starts a task the task's own way is out of date once that plan changed. A named mode or length is not. */
export const planChanged = (op: Extract<WorkspaceOperation, { kind: 'start_focus' }>, plan: TaskPomo | undefined) =>
  op.target?.kind === 'task' && op.mode === undefined && op.minutes === null && !samePomo(op.plan, plan);

export type WorkspaceOperation = Operation & { title: string; detail: string };
const modeNames = { timer: '타이머', stopwatch: '스톱워치', pomodoro: '뽀모도로' };
const snippet = (s: string) => s.replace(/\s+/g, ' ').slice(0, 60);

// What a request holds of the owner's own words. The prompt and the check below have to agree.
const SHARED_MISTAKES = 7;
export const INSIGHTS_IN_PROMPT = { count: 10, chars: 160 };
const EXTRA_CHARS = 400, SHARED_LINES = 7;
const writtenLines = (lines: ResolutionLines) => Object.keys(lines).filter(day => dayLines(lines[day]).length).sort().slice(-SHARED_LINES);
/** 그때의 나 and 내 말로 푼 뜻 of the insights shown, and the last lines of the evening. */
function sharedInsightWriting(w: Workspace) {
  const lines = w.planningAssist?.resolutionLines;
  const details = w.shareWriting ? w.insights.slice(0, INSIGHTS_IN_PROMPT.count).flatMap(({ id, moment, meaning }) => moment || meaning
    ? [{ id, ...(moment && { moment: cutText(moment, EXTRA_CHARS) }), ...(meaning && { meaning: cutText(meaning, EXTRA_CHARS) }) }] : []) : [];
  return {
    ...(details.length && { insightDetails: details }),
    ...(lines && { resolutionLines: writtenLines(lines).flatMap((date): object[] => w.shareWriting
      ? dayLines(lines[date]).map(({ resolutionId, situation, action, kept }) => ({ date, insight: resolutionId, situation, action, kept })) : [{ date }]) }),
  };
}
const sharedCommitments = (w: Workspace) => w.shareWriting && w.commitments ? Object.fromEntries(Object.entries(w.commitments).sort().slice(-3)) : undefined;

/** The kind of text a change would replace although the assistant was not shown all of it. Null when there is none. */
export function unseenText(kind: string, id: unknown, fields: ReadonlyMap<string, unknown>, w: Workspace, today: string): keyof typeof unseenCopy | null {
  if (kind === 'set_week_commitment') {
    const day = parseRecordDate(String(fields.get('date') ?? today).trim()), week = day && reviewSaturdayKey(day);
    return week && w.commitments?.[week] && !sharedCommitments(w)?.[week] ? 'commitment' : null;
  }
  if (kind === 'update_mistake') {
    const index = w.mistakes.findIndex(row => row.id === id), row = w.mistakes[index];
    const replaced = row && ((fields.has('mistake_text') && row.rawText) || (fields.has('fix_plan') && row.fixPlan));
    return replaced && !(w.shareWriting && index < SHARED_MISTAKES) ? 'mistake' : null;
  }
  if (kind === 'set_resolution_line') {
    const day = String(fields.get('date') ?? today).trim(), lines = w.planningAssist?.resolutionLines;
    return lines && dayLines(lines[day]).length && !(w.shareWriting && writtenLines(lines).includes(day)) ? 'line' : null;
  }
  if (kind === 'update_insight') {
    const index = w.insights.findIndex(row => row.id === id), row = w.insights[index];
    if (!row) return null;
    const replaced = [fields.has('insight_text') && row.text.length > INSIGHTS_IN_PROMPT.chars,
      ...(['moment', 'meaning'] as const).map(name => fields.has('insight_' + name) && row[name] && (!w.shareWriting || row[name].length > EXTRA_CHARS))];
    return replaced.some(Boolean) || (index >= INSIGHTS_IN_PROMPT.count && [...fields.keys()].some(key => /^insight_(text|moment|meaning)$/.test(key))) ? 'insight' : null;
  }
  return null;
}
const labels = (tabs: MovableTab[]) => [TAB_LABELS.index, ...tabs.map(t => TAB_LABELS[t])].join(' → ');

/** IDs, routes, and the exact objects being edited come from the app, never from a generated URL or patch. */
export function parseWorkspaceOperation(
  kind: string, target: unknown, fields: ReadonlyMap<string, unknown>, w: Workspace, today: string,
): WorkspaceOperation | null {
  if (target !== undefined && typeof target !== 'string') return null;
  const id = target?.trim() ?? '';
  if (isReadingKind(kind)) {
    const link = w.attachment;
    if (link?.area !== reading || !link.reading || link.date !== today) return null;
    const { excerpt, truncated } = attachmentExcerpt(link);
    if (truncated || !excerpt.includes('"target_id":' + JSON.stringify(id))) return null;
    return parseReadingEdit(kind, id, fields, link.reading, today);
  }
  if (kind === 'set_workout_program') {
    const link = w.attachment;
    return link?.area === programAi.area && link.program
      ? previewProgram(link.program, attachmentExcerpt(link).excerpt, id, fields, today) : null;
  }
  if (isItemKind(kind)) {
    return parseItemOperation(kind, id, fields, { ...w, templates: kind === 'delete_template' ? w.templates?.filter(item => !item.builtin) : w.templates });
  }
  if (isRecordKind(kind)) {
    if (kind === 'delete_focus_record') {
      const record = w.focusRecords?.find(row => row.id === id);
      return record && !fields.size ? { kind, record, title: focusRecordView(record), detail: record.counted ? recordCopy.focusDone : recordCopy.focusStopped } : null;
    }
    // A long attachment is cut. Only what was shown whole can be named, and the rest is never part of the change.
    const link = w.attachment, shown = (view: unknown) => attachmentExcerpt(link!).excerpt.includes(JSON.stringify(view));
    if (kind === 'edit_skin_routine') return link?.skin ? parseSkinEdit(id, fields, link.skin, shown) : null;
    return link?.routine ? parseRoutineEdit(kind, id, fields, link.routine, shown) : null;
  }
  if (isWritingKind(kind)) {
    const newId = w.newId, link = w.attachment;
    if (!newId) return null;
    const excerpt = link?.writing ? attachmentExcerpt(link).excerpt : '';
    return parseWritingOperation(kind, id, fields, { ...w, lines: w.planningAssist?.resolutionLines, newId, shown: item => excerpt.includes(JSON.stringify(item)) }, today);
  }
  const get = (key: string, max = 4000) => {
    const value = fields.get(key);
    if (typeof value !== 'string') return undefined;
    if (kind === 'set_schedule_feedback' && key === 'diary_content') return value.trim() ? value : undefined;
    const trimmed = value.trim();
    return trimmed && trimmed.length <= max ? trimmed : undefined;
  };
  const only = (...allowed: string[]) => [...fields.keys()].every(key => allowed.includes(key) && get(key) !== undefined);
  if (kind === 'complete_planning' || Object.hasOwn(planningLabels, kind)) {
    return parsePlanningOperation(kind as Parameters<typeof parsePlanningOperation>[0], id, get, only, w.planningAssist,
      w.planning, w.dayUndo, today);
  }
  if (kind === 'set_workout_memo' || kind === 'set_workout_tip') {
    const link = w.attachment;
    const text = fields.get('diary_content');
    if (link?.area !== '운동' || !link.workout || !validWriting(text, kind === 'set_workout_memo' ? 'memo' : 'tip') || !text.trim()) return null;
    const { owner, slots, cues } = link.workout;
    // A large routine list can truncate the attachment. Only act on a
    // complete, visible target, even if the model guesses another ID.
    const shown = (view: object) => attachmentExcerpt(link).excerpt.includes(JSON.stringify(view));
    if (kind === 'set_workout_memo') {
      const target = slots.find(t => t.view.target_id === id);
      if (!target || !only('diary_content', 'date') || get('date') !== target.view.date || !shown(target.view)
        || target.view.memo === text.trim()) return null;
      const { date, time, workout, position, name } = target.view;
      return { kind, owner, target, text, title: date + ' ' + time + ' · ' + workout + ' · ' + position + '번 ' + name, detail: text };
    }
    const target = cues.find(t => t.view.target_id === id);
    if (!target || !only('diary_content') || !shown(target.view) || target.view.tip === text.trim()) return null;
    return { kind, owner, target, text, title: target.view.name + ' 팁 · 모든 루틴', detail: text };
  }
  if (kind === 'set_weekly_memo') {
    const link = w.attachment;
    if (link?.area !== '주간 메모' || attachmentExcerpt(link).truncated || link.revision === undefined || id !== link.date || !only('diary_content')) return null;
    try {
      const { key, value } = memoChange(id, link.prior, fields.get('diary_content'));
      return { kind, key, value, prior: link.prior, revision: link.revision, title: id + ' 주간 메모', detail: value.content };
    } catch { return null; }
  }
  if (dayTypeKinds.has(kind)) return parseDayTypeOperation(kind as DayTypeOperation['kind'], id, get, only, w.dayData?.calendar);
  if (kind === 'merge_day_type' || kind === 'delete_day_type') {
    if (!w.dayData || !id || (kind === 'merge_day_type' ? !only('day_kind') || !get('day_kind') : !only())) return null;
    const change = kind === 'merge_day_type' ? { source: id, target: get('day_kind') } : { source: id };
    try {
      const [result] = changeDays(w.dayData, w.habits, [change]).results;
      return { kind, change, preview: w.dayData, revisions: w.dayRevisions, result,
        title: result.targetName ? result.name + ' → ' + result.targetName : result.name,
        detail: describeMove(result) + (result.builtin ? ' · 기본 유형 숨김' : ' · 원래 유형 삭제') };
    } catch { return null; }
  }
  if (kind === 'search_tasks') {
    const query = get('query', 200);
    return !id && only('query') && query ? { kind, query, title: query, detail: '검색 결과 열기' } : null;
  }
  if (kind === 'open_filter' || kind === 'delete_filter') {
    const filter = w.filters.find(f => f.id === id);
    if (!filter || !only()) return null;
    return { kind, filter, title: filter.name, detail: kind === 'delete_filter' ? '필터만 삭제하고 할 일은 유지' : '목록에서 열기' };
  }
  if (kind === 'add_filter' || kind === 'update_filter') {
    if (!only('title', 'query', 'quick_filters', 'pinned') || !fields.size) return null;
    const before = w.filters.find(f => f.id === id);
    if (kind === 'add_filter' ? !!id : !before) return null;
    const name = fields.has('title') ? get('title', 60) : before?.name;
    const query = fields.has('query') ? get('query', 200) : before?.query ?? '';
    const keys = get('quick_filters');
    const pinned = get('pinned');
    if (!name || query === undefined || (pinned && !['true', 'false'].includes(pinned))) return null;
    if (w.filters.some(f => f.name === name && f !== before)) return null;
    const quickFilters = keys ? keys === 'clear' ? [] : [...new Set(keys.split(',').map(s => s.trim()))] : before?.quickFilters ?? [];
    const search = query === 'clear' ? '' : query;
    if (!quickFilters.every(isQuickFilterKey) || (!search && !quickFilters.length)) return null;
    const input: NewSavedFilterInput = { id: before?.id, name, query: search, icon: before?.icon ?? 'filter', quickFilters,
      pinned: pinned ? pinned === 'true' : before?.pinned ?? true, includeCompleted: before?.includeCompleted ?? false };
    const detail = [search, ...quickFilters.map(key => QUICK_FILTER_LABELS[key]), input.pinned ? '고정' : '고정 안 함'].filter(Boolean).join(' · ');
    return { kind, before, input, title: before && before.name !== name ? before.name + ' → ' + name : name, detail };
  }
  if (kind === 'open_screen') {
    const screen = w.guide.find(entry => entry.id === id);
    if (!screen || !only('date')) return null;
    const date = get('date') ?? (id === 'dayReview' ? today : undefined);
    if (date && (parseIsoDate(date)?.toString() !== date || !['thought', 'upcoming', 'dayReview', 'rewrite'].includes(id))) return null;
    if ((id === 'dayReview' || id === 'rewrite') && date && date > today) return null;
    return { kind, screen, date, title: screen.title, detail: [screen.location, date].filter(Boolean).join(' · ') };
  }
  if (kind === 'open_task' || kind === 'open_habit' || kind === 'open_list') {
    const items = kind === 'open_task' ? w.tasks : kind === 'open_habit' ? w.habits : w.lists;
    const item = items.find(row => row.id === id);
    return only() && item ? { kind, target: item, title: item.name, detail: WORKSPACE_LABELS[kind] } : null;
  }
  if (kind === 'show_tab' || kind === 'hide_tab') {
    if (!only() || !isMovableTab(id) || w.tabs.hidden.includes(id) === (kind === 'hide_tab')) return null;
    return { kind, tab: id, title: TAB_LABELS[id], detail: kind === 'show_tab' ? '아래 탭에 표시' : '설정에서 다시 표시할 수 있어요' };
  }
  if (kind === 'reorder_tabs') {
    if (id || !only('ordered_ids')) return null;
    const order = get('ordered_ids')?.split(',').map(token => token.trim()) ?? [];
    if (order[0] === 'index') order.shift();
    if (order.length !== MOVABLE_TABS.length || new Set(order).size !== order.length || !order.every(isMovableTab)) return null;
    if (order.join() === w.tabs.order.join()) return null;
    return { kind, order, previous: w.tabs.order, title: '아래 탭 순서', detail: labels(order) + (w.tabs.hidden.length ? ' (숨김 유지)' : '') };
  }
  if (kind === 'start_run_focus' || kind === 'advance_run_focus' || kind === 'stop_run_focus') {
    const run = w.taskRun;
    if (!run || id || !only() || (kind === 'start_run_focus') === run.active) return null;
    const stop = kind === 'stop_run_focus';
    if (!stop && (!run.canStart || w.focus.rest || (!run.active && w.focus.id) || canFinishPlanning(w.planning, today))) return null;
    const title = stop ? run.current : run.next;
    const detail = stop ? (w.focus.id ? runCopy.stopDetail : runCopy.end)
      : !run.active ? runCopy.count(run.count) : w.focus.id ? runCopy.skipDetail : runCopy.next;
    return { kind, key: run.key, title: title || runLabels[kind],
        detail: [detail, run.appointment, run.errands ? kindCopy.errands(run.errands) : null].filter(Boolean).join(' · ') };
  }
  if ((kind === 'start_focus' && get('focus_mode') === 'meditation') ||
    (w.meditation?.running && ['pause_focus', 'resume_focus', 'finish_focus'].includes(kind))) {
    return parseMeditation(kind, id, fields, w);
  }
  if (w.meditation?.running && (kind === 'start_run_focus' || kind === 'start_focus')) return null;
  if (kind === 'start_focus') {
    if (w.focus.id || w.focus.rest || !only('focus_mode', 'duration_minutes')) return null;
    const task = w.tasks.find(item => item.id === id);
    const habit = w.habits.find(item => item.id === id);
    if (task?.checkOnly || (id && (!!task === !!habit))) return null;
    if (task && !fields.size) {
      const launch = resolveTaskFocusLaunch(task, !!task.pomodoro);
      return { kind, target: { kind: 'task', id }, mode: launch.mode, minutes: launch.minutes, title: task.name, ...(task.pomodoro ? { plan: task.pomodoro } : {}),
        detail: task.pomodoro ? pomoCopy.plan(task.pomodoro) : launch.minutes ? runCopy.minutes(launch.minutes) : runCopy.focusDefault };
    }
    const mode = get('focus_mode') ?? 'timer';
    if (mode !== 'stopwatch' && mode !== 'pomodoro' && mode !== 'timer') return null;
    const duration = get('duration_minutes');
    if (mode === 'stopwatch' ? !!duration : (!duration || !/^\d+$/.test(duration) || +duration < 1 || +duration > FOCUS_LIMITS.focus.max)) return null;
    return { kind, mode, minutes: duration ? Number(duration) : null,
      target: id ? { kind: task ? 'task' : 'habit', id } : null,
      title: modeNames[mode] + (duration ? ' ' + Number(duration) + '분' : ''), detail: task?.name ?? habit?.name ?? '집중할 일 없이 시작' };
  }
  if (kind === 'pause_focus' || kind === 'resume_focus' || kind === 'finish_focus') {
    if (!only() || id || !w.focus.id || w.focus.rest) return null;
    if (kind !== 'finish_focus' && w.focus.paused !== (kind === 'resume_focus')) return null;
    return { kind, session: w.focus.id, title: w.focus.name || modeNames[w.focus.mode],
      detail: kind === 'finish_focus' ? '여기까지 기록하고 끝내기' : WORKSPACE_LABELS[kind] };
  }
  if (kind === 'delete_diary') {
    const entry = w.diaries.find(row => row.date === id);
    return only() && entry ? { kind, entry, title: entry.date + ' 관찰일기', detail: '이 날짜 관찰일기와 이 글의 ‘다른 기록’만 삭제해요.' } : null;
  }
  if (kind === 'update_insight' || kind === 'delete_insight') {
    const entry = w.insights.find(row => row.id === id);
    if (!entry) return null;
    const title = snippet(entry.text);
    const whole = entry.text !== title && writingCopy.replaces(entry.text);
    if (kind === 'delete_insight') return only() ? { kind, entry, title, detail: [entry.kind === 'resolve' ? '다짐 삭제' : '깨달음 삭제', whole,
      ...(['moment', 'meaning'] as const).map(name => entry[name] && `${writingCopy[name]}: "${entry[name]}"`), entry.link].filter(Boolean).join(' · ') } : null;
    if (!fields.size || !only('insight_kind', 'insight_text', 'pinned', 'insight_moment', 'insight_meaning')) return null;
    if ((get('insight_moment') ?? '').length > MAX_INSIGHT_CHARS || (get('insight_meaning') ?? '').length > MAX_INSIGHT_CHARS) return null;
    const extras = extrasPatch(key => get(key), entry);
    const text = get('insight_text', 2000);
    const type = get('insight_kind');
    const pinned = get('pinned');
    if ((fields.has('insight_text') && !text) || (type && !['insight', 'commitment'].includes(type)) || (pinned && !['true', 'false'].includes(pinned))) return null;
    return { kind, entry, title, ...(extras.removes && { removes: true }), patch: { ...(text ? { text } : {}),
      ...(type ? { kind: type === 'commitment' ? 'resolve' : 'insight' } : {}), ...(pinned ? { pinned: pinned === 'true' } : {}), ...extras.patch },
      detail: [text, text && whole, ...extras.detail, type && (type === 'insight' ? '깨달음으로 바꾸기' : '다짐으로 바꾸기'), pinned && (pinned === 'true' ? '맨 위에 고정' : '고정 해제')].filter(Boolean).join(' · ') };
  }
  if (kind === 'add_mistake') {
    const date = get('date') ?? today;
    const text = get('mistake_text', MAX_MISTAKE_RAW_CHARS);
    return !id && only('date', 'mistake_text') && parseIsoDate(date) && text ? { kind, date, text, title: date + ' 실수노트', detail: text } : null;
  }
  if (kind === 'update_mistake' || kind === 'delete_mistake') {
    const entry = w.mistakes.find(row => row.id === id);
    if (!entry) return null;
    const title = entry.date + ' · ' + snippet(entry.rawText);
    if (kind === 'delete_mistake') return only() ? { kind, entry, title, detail: '기록과 개선 계획 삭제' } : null;
    if (!fields.size || !only('mistake_text', 'fix_plan', 'reviewed')) return null;
    const text = get('mistake_text', MAX_MISTAKE_RAW_CHARS);
    const plan = get('fix_plan', MAX_FIX_PLAN_CHARS);
    if ((fields.has('fix_plan') && !plan) || (fields.has('mistake_text') && !text)) return null;
    const done = get('reviewed');
    if (done && !['true', 'false'].includes(done)) return null;
    return { kind, entry, text, plan, reviewed: done ? done === 'true' : undefined, title,
      detail: [text, plan && '개선 계획 ' + plan, done && (done === 'true' ? '검토 완료' : '검토 전')].filter(Boolean).join(' · ') };
  }
  return null;
}

// Cache only for immutable source objects. The screen owns the cache lifetime.
export function createDirectoryReader() {
  let prior: { calendar: DayData['calendar']; meta: DayData['meta']; source: object; value: ReturnType<typeof dayDirectory> } | undefined;
  return (data: DayData, source: Workspace['habits']) => {
    if (prior && prior.calendar === data.calendar && prior.meta === data.meta && prior.source === source) return prior.value;
    const value = dayDirectory(data, source);
    prior = { ...data, source, value };
    return value;
  };
}

export function dayDirectory(data: DayData, habits: Workspace['habits']) {
  const view = dayView(data, habits);
  const orphans = view.habits.filter(h => h.orphaned.length);
  const archived = view.habits.filter(h => h.status === 'archived');
  const missing = view.habits.filter(h => h.status === 'missing');
  const active = view.types.map(({ id, label, icon, builtin, weekdays, dates, habits }) => ({
    id, label, icon, builtin, weekdays, dateCount: dates.length, dates: dates.slice(0, 12),
    assignedCount: habits.length, assigned: habits.slice(0, 12).map(h => h.id),
    archivedCount: habits.filter(h => h.status === 'archived').length,
  }));
  const summary = {
    active, hidden: view.hidden.map(({ id, label }) => ({ id, label })),
    orphaned: orphans.slice(0, 12).map(({ id, status, orphaned }) => ({ id, status, orphaned: orphaned.slice(0, 14) })),
    archived: archived.slice(0, 15).map(({ id, name, days }) => ({ id, name, days: days.slice(0, 14) })),
    missing: missing.slice(0, 12).map(h => h.id),
    totals: { archived: archived.length, orphaned: orphans.length, missing: missing.length, habits: habits.length },
    truncated: active.some(t => t.dateCount > 12 || t.assignedCount > 12) || archived.length > 15 ||
      orphans.length > 12 || missing.length > 12 || view.habits.some(h => h.days.length > 14),
  };
  if (JSON.stringify(summary).length <= 16000) return summary;
  return { ...summary, active: active.map(t => ({ ...t, dates: [], assigned: [] })),
    orphaned: [], archived: [], missing: [], truncated: true };
}

// Stop walking large nested attachments as soon as the excerpt is full.
// Account values are JSON. Never serialize the entire book just to slice it.
export function attachmentExcerpt(link: NonNullable<Workspace['attachment']>) {
  const limit = 16000;
  let excerpt = '';
  let truncated = false;
  const add = (part: string) => {
    const remaining = limit - excerpt.length;
    if (part.length > remaining) truncated = true;
    excerpt += part.slice(0, remaining);
  };
  const visit = (x: unknown, depth: number) => {
    if (depth > 20) { truncated = true; return; }
    if (typeof x === 'string') {
      add(JSON.stringify(x.slice(0, limit)));
      if (x.length > limit) truncated = true;
    } else if (x && typeof x === 'object') {
      const array = Array.isArray(x);
      add(array ? '[' : '{');
      let first = true;
      for (const key in x) {
        if (truncated) break;
        if (!Object.hasOwn(x, key)) continue;
        const child = (x as Record<string, unknown>)[key];
        if (!array && child === undefined) continue;
        if (!first) add(',');
        first = false;
        if (!array) add(JSON.stringify(key.slice(0, limit)) + ':');
        visit(child, depth + 1);
      }
      add(array ? ']' : '}');
    } else add(JSON.stringify(x) ?? 'null');
  };
  visit(link.record, 0);
  return { area: link.area, date: link.date, excerpt, truncated };
}

export function workspacePrompt(w: Workspace): string {
  const { id, ...focus } = w.focus;
  // The snapshot used to validate drafts is never serialized wholesale. Body sharing is per request.
  const data = {
    origin: ['rewrite', 'bucket', 'note', 'growth', 'skin', 'workout', 'reading'].includes(w.origin.screen) ? { screen: w.origin.screen } : w.origin,
    filters: w.filters.map(({ id, name, quickFilters, query, pinned }) => ({ id, name, quickFilters, query, pinned })),
    templates: w.templates?.slice(0, 40).map(({ id, title, items, tags, builtin }) => ({ id, title, tags, builtin,
      items: items.slice(0, 20).map(item => cutText(item, 80)), itemCount: items.length })),
    breakIdeas: w.breakIdeas?.slice(0, 60).map(({ id, text }) => ({ id, text })), runLengths: w.runLengths,
    focusRecords: w.focusRecords?.map(({ id, date, time, minutes, name }) => ({ id, date, time, minutes, name })),
    tabOrder: w.tabs.order, hiddenTabs: w.tabs.hidden,
    meditation: safeMeditation(w.meditation),
    focus: { ...focus, running: !!id },
    taskRun: w.taskRun && { active: w.taskRun.active, canStart: w.taskRun.canStart, count: w.taskRun.count,
      appointment: w.taskRun.appointment, errands: w.taskRun.errands },
    planning: w.planning,
    ...planningPrompt(w.planningAssist, w.dayUndo, w.shareWriting),
    writingAttached: w.shareWriting,
    attachment: w.attachment && attachmentExcerpt(w.attachment),
    dayTypes: w.directory ?? (w.dayData && dayDirectory(w.dayData, w.habits)),
    weekCommitments: sharedCommitments(w),
    ...sharedInsightWriting(w),
    // An attached 관찰일기 already holds these days.
    diaries: w.diaries.map(({ date, content }, index) => ({ date, ...(w.shareWriting && w.attachment?.area !== '관찰일기' && index < 7 ? { text: cutText(content, 1600) } : {}) })),
    mistakes: w.mistakes.map(({ date, id, rawText, reviewed, fixPlan }, index) => ({ date, id, reviewed,
      // Whole: update_mistake writes them back.
      ...(w.shareWriting && index < SHARED_MISTAKES ? { text: rawText, plan: fixPlan } : {}) })),
  };
  return ['<screen_guide>', guidePrompt(w.guide), '</screen_guide>', '<screen_state>',
    JSON.stringify(data).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e'), '</screen_state>'].join('\n');
}
