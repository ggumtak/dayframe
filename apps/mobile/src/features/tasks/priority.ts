import type { HardwareKeyEvent } from '../keyboard/types.ts';
import type { Priority } from '../../lib/shared';

// Priority words, the same everywhere the app names a priority (sheets, menus, badges). Pure, so node:test runs it.

export const PRIORITY_LABELS: Record<Priority, string> = { 1: '높음', 2: '중간', 3: '낮음', 4: '없음' };

/** Every priority, in the order every picker lists them: 높음, 중간, 낮음, 없음 (features/tasks/PriorityPicker.tsx). */
export const PRIORITY_ORDER: readonly Priority[] = [1, 2, 3, 4];

/** "높음", "중간", "낮음", "없음". */
export const priorityLabel = (priority: Priority): string => PRIORITY_LABELS[priority];

export function priorityShortcut(event: HardwareKeyEvent): Priority | null {
  return event.shift && !event.ctrl && !event.alt && !event.meta
    ? PRIORITY_ORDER.find(level => String(level) === event.key) ?? null : null;
}

/** The screen-reader label for a priority badge or button: "우선순위 높음". */
export const priorityA11y = (priority: Priority): string => '우선순위 ' + PRIORITY_LABELS[priority];

/**
 * The priority as a mark before the title: "!!!", "!!", "!", or nothing for 없음. It is drawn in the priority's text
 * colour (src/theme/tokens.ts `priorityTone`), but its length is the signal, so it survives greyscale and colour-blindness.
 */
export const PRIORITY_MARKS: Record<Priority, string> = { 1: '!!!', 2: '!!', 3: '!', 4: '' };

export const priorityMark = (priority: Priority): string => PRIORITY_MARKS[priority];

/** A chip or option label with its mark: "!!! 높음", "!! 중간", "! 낮음", "없음". */
export const priorityOption = (priority: Priority): string =>
  (priority < 4 ? PRIORITY_MARKS[priority] + ' ' : '') + PRIORITY_LABELS[priority];

/** A task's screen-reader label: the priority first when there is one ("우선순위 높음, 디자인 리뷰 피드백 정리"). */
export const taskA11yLabel = (title: string, priority: Priority): string =>
  priority < 4 ? priorityA11y(priority) + ', ' + title : title;
