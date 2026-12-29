import { stepCopy } from '../habitSteps/copy.ts';
// Safety classification, Korean display labels, and deletion permission copy for AI 자유 부탁 actions.
// Pure: zero React Native imports so Node can test it directly.
import { confirmCopy } from '../../components/confirmCopy.ts';
import { isPlanningOperation } from './planningCommands.ts';
import { WORKSPACE_LABELS } from './workspaceCommands.ts';
import type { CommandAction, CommandActionKind } from './schemas.ts';

/** Every command kind that deletes an existing entity and therefore always requires explicit confirmation. */
export const DELETE_ACTION_KINDS: readonly CommandActionKind[] = [
  'delete_task',
  'delete_list',
  'delete_section',
  'delete_tag',
  'delete_habit', 'delete_habit_step',
  'delete_rotation',
  'delete_diary', 'delete_insight', 'delete_mistake', 'delete_filter', 'delete_template', 'delete_break_idea', 'merge_day_type', 'delete_day_type',
  'delete_focus_record', 'delete_workout_record', 'delete_workout_routine', 'remove_reading_book',
  'delete_wish', 'delete_practice_log', 'delete_practice_pledge', 'delete_resolution_line',
];

/** Delete kinds that destroy data for good and cannot be undone via toast undo. */
export const IRREVERSIBLE_DELETE_KINDS: readonly CommandActionKind[] = [
  'delete_list',
  'delete_section',
  'delete_tag',
  'delete_habit',
  'delete_focus_record',
  'delete_wish', 'delete_practice_log', 'delete_practice_pledge',
];

const DELETE_KIND_SET = new Set<CommandActionKind>(DELETE_ACTION_KINDS);
const IRREVERSIBLE_DELETE_KIND_SET = new Set<CommandActionKind>(IRREVERSIBLE_DELETE_KINDS);

function kindOf(input: CommandAction | CommandActionKind): CommandActionKind {
  return typeof input === 'string' ? input : input.kind;
}

/** An edit that empties something she wrote asks like a deletion. */
function clearsWriting(input: CommandAction | CommandActionKind) {
  const op = typeof input === 'string' ? undefined : input.operation;
  return (op?.kind === 'set_schedule_feedback' && op.text === '')
    || ((op?.kind === 'set_resolution_line' || op?.kind === 'update_insight') && op.removes === true);
}

const PRIVATE_KINDS = new Set<CommandActionKind>(['set_schedule_feedback', 'capture_insight', 'set_resolution_line', 'delete_resolution_line']);
const writesPrivately = (actions: readonly CommandAction[]) =>
  actions.some(({ kind, operation: op }) => PRIVATE_KINDS.has(kind)
    || (op?.kind === 'update_insight' && (op.patch.moment !== undefined || op.patch.meaning !== undefined)));

/**
 * The sides of a turn that never go along with a later request. With 일기·돌아보기 on that is both, whatever came out of
 * it: a proposal, a question back or nothing.
 */
export function keptLocal(turn: { sharing: boolean; attached?: { area?: string; reading?: unknown } }, actions: readonly CommandAction[]) {
  const { sharing, attached } = turn;
  const request = sharing || !!attached?.reading || attached?.area === '운동' || attached?.area === '피부' || writesPrivately(actions);
  return { request, reply: request || !!attached };
}

export function isDeleteAction(input: CommandAction | CommandActionKind): boolean {
  return clearsWriting(input) || DELETE_KIND_SET.has(kindOf(input));
}

/** Applied with others, this leaves the whole batch without an undo. */
export const blocksBatchUndo = (action: CommandAction, completed?: (id: string) => unknown) =>
  isIrreversibleDeleteAction(action) || action.kind.endsWith('_focus') || isPlanningOperation(action) ||
  (action.kind === 'update_setting' && !!action.settingKey?.startsWith('planning_')) ||
  (action.kind === 'update_habit' && (action.habitCadence !== null || action.habitTarget !== null)) ||
  (action.kind === 'delete_task' && !!action.taskId && !!completed?.(action.taskId));

export function isIrreversibleDeleteAction(input: CommandAction | CommandActionKind): boolean {
  return IRREVERSIBLE_DELETE_KIND_SET.has(kindOf(input));
}

export function requiresDeleteConfirmation(actions: readonly CommandAction[]): boolean {
  return actions.some(isDeleteAction);
}

/** Concise Korean badge labels for all AI command action kinds. */
export const COMMAND_KIND_LABEL: Record<CommandActionKind, string> = {
  ...WORKSPACE_LABELS,
  add_task: '추가',
  update_task: '수정',
  complete_task: '완료',
  reopen_task: '완료 취소',
  skip_task_occurrence: '이번만 건너뛰기',
  promote_subtask: '일반 할 일로 빼기',
  reschedule_overdue: '지난 일 오늘로',
  delete_task: '삭제',
  add_list: '목록 추가',
  update_list: '목록 수정',
  delete_list: '목록 삭제',
  add_section: '섹션 추가',
  update_section: '섹션 수정',
  delete_section: '섹션 삭제',
  add_tag: '태그 추가',
  update_tag: '태그 수정',
  delete_tag: '태그 삭제',
  add_habit_step: stepCopy.add_habit_step, rename_habit_step: stepCopy.rename_habit_step,
  set_habit_step: stepCopy.set_habit_step, move_habit_step: stepCopy.move_habit_step,
  delete_habit_step: stepCopy.delete, list_habit_steps: stepCopy.list_habit_steps,
  add_habit: '습관 추가',
  update_habit: '습관 수정',
  log_habit: '습관 기록',
  archive_habit: '습관 보관',
  unarchive_habit: '보관 해제',
  delete_habit: '습관 삭제',
  set_habit_reminder: '습관 알림',
  set_day_kind: '하루 유형',
  set_weekday_kind: '요일별 하루 유형',
  update_setting: '설정 바꾸기',
  add_rotation: '번갈아 집중 추가',
  update_rotation: '번갈아 집중 수정',
  delete_rotation: '번갈아 집중 삭제',
  reorder_habits: '습관 순서 바꾸기',
  reorder_today: '오늘 순서 바꾸기',
  add_diary: '일기 기록',
  add_insight: '깨달음 기록',
  add_free_note: '새 자유노트 추가',
};

export const habitState = { archived: '보관 중', active: '사용 중' };

export interface DeleteConfirmLookup {
  completedTask?: (id: string) => boolean;
  taskTitle?: (id: string) => string | undefined;
  taskSubtaskCount?: (id: string) => number;
  listName?: (id: string) => string | undefined;
  listTaskCount?: (id: string) => number;
  listSectionCount?: (id: string) => number;
  sectionName?: (id: string) => string | undefined;
  tagName?: (id: string) => string | undefined;
  habitName?: (id: string) => string | undefined;
  /** undefined: it is gone. */
  habitArchived?: (id: string) => boolean | undefined;
  rotationName?: (id: string) => string | undefined;
}

export interface DeleteConfirmCopy {
  title: string;
  message: string;
  items?: string[];
  confirmLabel: string;
}

function nonNegativeInt(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

interface DeleteLine {
  label: string;
  detail?: string;
  warning?: string;
}

/** A habit still in use. Among archived ones to delete it may be there by mistake, with the same name as one of them. */
const inUse = (action: CommandAction, lookup: DeleteConfirmLookup) =>
  action.kind === 'delete_habit' && !!action.habitId && lookup.habitArchived?.(action.habitId) === false;

function formatDeleteLine(action: CommandAction, lookup: DeleteConfirmLookup, sameKind: boolean, mixed: boolean): DeleteLine {
  if (action.stepProposal) return { label: action.stepProposal.title, detail: stepCopy.retained };
  if (action.operation) return { label: action.operation.title, detail: action.operation.detail };
  if (action.kind === 'delete_list') {
    const name = (action.projectId ? lookup.listName?.(action.projectId) : undefined) ?? '목록';
    const tasks = action.projectId ? nonNegativeInt(lookup.listTaskCount?.(action.projectId)) : 0;
    const sections = action.projectId ? nonNegativeInt(lookup.listSectionCount?.(action.projectId)) : 0;
    return {
      label: `목록 #${name}`,
      detail: confirmCopy.listImpact(tasks, sections),
      warning: confirmCopy.permanent,
    };
  }

  if (action.kind === 'delete_habit') {
    const name = (action.habitId ? lookup.habitName?.(action.habitId) : undefined) ?? '습관';
    const label = `습관 ‘${name}’` + (mixed && inUse(action, lookup) ? ` (${habitState.active})` : '');
    return sameKind ? { label, warning: confirmCopy.habitWarning }
      : { label, detail: confirmCopy.habitImpact + ' ' + stepCopy.detached, warning: confirmCopy.permanent };
  }

  if (action.kind === 'delete_section') {
    const name = (action.sectionId ? lookup.sectionName?.(action.sectionId) : undefined) ?? '섹션';
    const label = `섹션 ‘${name}’`;
    return sameKind ? { label, warning: confirmCopy.sectionWarning }
      : { label, detail: confirmCopy.sectionImpact, warning: confirmCopy.permanent };
  }

  if (action.kind === 'delete_tag') {
    const name = (action.tagId ? lookup.tagName?.(action.tagId) : undefined) ?? '태그';
    const label = `태그 @${name}`;
    return sameKind ? { label, warning: confirmCopy.tagWarning }
      : { label, detail: confirmCopy.tagImpact, warning: confirmCopy.permanent };
  }

  if (action.kind === 'delete_rotation') {
    const name = action.rotationId ? lookup.rotationName?.(action.rotationId) : undefined;
    return { label: name ? `‘${name}’ 번갈아 집중` : '번갈아 집중', detail: confirmCopy.rotationImpact };
  }

  const title = (action.taskId ? lookup.taskTitle?.(action.taskId) : undefined) ?? '할 일';
  const subtasks = action.taskId ? nonNegativeInt(lookup.taskSubtaskCount?.(action.taskId)) : 0;
  return {
    label: `할 일 ‘${title}’`,
    detail: subtasks ? `하위 작업 ${subtasks}개도 함께 삭제돼요.` : undefined,
    warning: action.taskId && lookup.completedTask?.(action.taskId) ? confirmCopy.completedWarning : undefined,
  };
}

function singleDeleteTitle(action: CommandAction, lookup: DeleteConfirmLookup): string {
  if (action.stepProposal) return stepCopy.confirm(action.stepProposal.title);
  if (action.operation) return '이 항목을 삭제할까요?';
  if (action.kind === 'delete_list') {
    const name = (action.projectId ? lookup.listName?.(action.projectId) : undefined) ?? '목록';
    return `#${name} 목록을 삭제할까요?`;
  }
  if (action.kind === 'delete_habit') {
    const name = (action.habitId ? lookup.habitName?.(action.habitId) : undefined) ?? '습관';
    return `‘${name}’ 습관을 삭제할까요?`;
  }
  if (action.kind === 'delete_section') {
    const name = (action.sectionId ? lookup.sectionName?.(action.sectionId) : undefined) ?? '섹션';
    return `‘${name}’ 섹션을 삭제할까요?`;
  }
  if (action.kind === 'delete_tag') {
    const name = (action.tagId ? lookup.tagName?.(action.tagId) : undefined) ?? '태그';
    return `@${name} 태그를 삭제할까요?`;
  }
  if (action.kind === 'delete_rotation') {
    const name = action.rotationId ? lookup.rotationName?.(action.rotationId) : undefined;
    return name ? `‘${name}’ 번갈아 집중을 삭제할까요?` : '이 번갈아 집중을 삭제할까요?';
  }
  const title = (action.taskId ? lookup.taskTitle?.(action.taskId) : undefined) ?? '할 일';
  return `‘${title}’ 할 일을 삭제할까요?`;
}

/**
 * Builds the Korean permission prompt copy shown before applying any batch containing delete actions,
 * spelling out every deleted item, its irreversibility/impact, and any accompanying non-delete changes.
 */
export function buildDeleteConfirmCopy(
  actions: readonly CommandAction[],
  lookup: DeleteConfirmLookup,
): DeleteConfirmCopy {
  const all = actions.filter(isDeleteAction);
  const mixed = all.some(action => inUse(action, lookup))
    && all.some(action => action.kind === 'delete_habit' && !!action.habitId && lookup.habitArchived?.(action.habitId));
  // First, where they are seen without opening the whole list.
  const deletes = mixed ? [...all.filter(action => inUse(action, lookup)), ...all.filter(action => !inUse(action, lookup))] : all;
  const otherCount = actions.length - deletes.length;

  if (deletes.length === 0) {
    return { title: '변경을 적용할까요?', message: '', confirmLabel: '적용' };
  }

  const sameKind = deletes.every(action => action.kind === deletes[0].kind);
  const lines = deletes.map(action => formatDeleteLine(action, lookup, sameKind, mixed));
  const mayLoseUndo = actions.length > 1 && actions.some(action => blocksBatchUndo(action, lookup.completedTask));
  // Compare fields, never delimiters inside user-entered names. Keep distinct impacts on their rows.
  const commonWarning = lines.length > 1 && lines.every(row => row.warning === lines[0].warning) ? lines[0].warning : undefined;
  const commonDetail = lines.length > 1 && lines.every(row => row.detail === lines[0].detail) ? lines[0].detail : undefined;
  const items = lines.map(({ label, detail, warning }, index) => {
    const impact = [!commonDetail && detail, !commonWarning && warning].filter(Boolean).join(' ');
    if (!impact) return label;
    return label + (deletes[index].kind === 'delete_rotation' ? ' ' : ' — ') + impact;
  });
  const message = [
    lines.length === 1 && '• ' + items[0],
    [commonDetail, commonWarning].filter(Boolean).join(' '),
    otherCount > 0 && `그 외 변경 ${otherCount}건도 함께 적용돼요.`,
    mayLoseUndo && (otherCount > 0 || !commonWarning) && '함께 적용하면 다른 변경도 실행 취소하지 못할 수 있어요.',
  ].filter(Boolean).join('\n\n');
  const body = lines.length === 1 ? { message } : { message, items };
  if (!otherCount && deletes.some(a => a.kind === 'merge_day_type')) {
    return { title: '하루 유형을 바꿀까요?', ...body, confirmLabel: '합치고 적용' };
  }

  if (deletes.length === 1 && otherCount === 0) {
    return {
      title: singleDeleteTitle(deletes[0], lookup),
      ...body,
      confirmLabel: '삭제',
    };
  }

  if (deletes.length === 1) {
    return {
      title: '삭제를 포함한 변경을 적용할까요?',
      ...body,
      confirmLabel: '삭제하고 적용',
    };
  }

  if (otherCount > 0) {
    return {
      title: `항목 ${deletes.length}개 삭제를 포함해 적용할까요?`,
      ...body,
      confirmLabel: '삭제하고 적용',
    };
  }

  return {
    title: `항목 ${deletes.length}개를 삭제할까요?`,
    ...body,
    confirmLabel: `${deletes.length}개 삭제`,
  };
}
