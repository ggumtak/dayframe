import * as Clipboard from 'expo-clipboard';
import { useMemo } from 'react';

import type { IconName } from '@/components/ui';
import { useSubtaskProgress, useTagNames, useTaskActions, useTaskIndex } from '@/data/tasks';
import { useQuickAdd } from '@/features/quick-add/QuickAdd';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { deviceTimeZone, dueBucket, logicalToday } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { josa } from '@/lib/josa';
import type { Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';

import { useDailyFocus } from './mitStore';
import { toMarkdownChecklist, useTaskFlow } from './useTaskFlow';

export type TaskMoreKey = 'mit' | 'evening' | 'addSubtask' | 'breakdown' | 'duplicate' | 'copy' | 'skip' | 'resetChecklist';

export interface TaskMoreAction {
  key: TaskMoreKey;
  icon: IconName;
  label: string;
  /** A toggle that is on (오늘의 핵심, 오늘 저녁): drawn with a check. */
  active?: boolean;
  /** Runs the action. `close` is called first for actions that leave the sheet (they open something else). */
  run: () => void;
  /** The action keeps its sheet open (a toggle); the caller may still close it. */
  stays?: boolean;
}

/**
 * The secondary task actions of the long-press era, in one place: TaskMenu's "더 많은 작업" and the BatchBar's ⋯ sheet
 * (one task selected) both draw these. Each that changes data has an undo in its toast. Actions that do not apply to
 * the task (a subtask cannot be 오늘의 핵심, a one-off cannot skip a repeat) are left out.
 */
export function useTaskMoreActions(task: Task | null, { close, onBreakdown }: {
  /** Closes the host sheet before an action that opens something else. */
  close: () => void;
  /** Opens AI로 쪼개기 (the host renders the sheet). Left out: no AI row. */
  onBreakdown?: (task: Task) => void;
}): TaskMoreAction[] {
  const prefs = usePersonalPrefs();
  const flow = useTaskFlow();
  const actions = useTaskActions();
  const quickAdd = useQuickAdd();
  const { children } = useTaskIndex();
  const { completedChildren } = useSubtaskProgress();
  const tagNames = useTagNames();
  const dailyFocus = useDailyFocus(logicalToday(deviceTimeZone(), prefs.dayStartHour).toString());

  return useMemo(() => {
    if (!task) return [];
    const isRoot = !task.parent_task_id;
    const openSubs = children.get(task.id) ?? [];
    const doneSubs = completedChildren.get(task.id) ?? [];
    const hasSubs = openSubs.length + doneSubs.length > 0;
    const isMit = dailyFocus.isMit(task.id);
    const isEvening = dailyFocus.isEvening(task.id);
    const list: TaskMoreAction[] = [];

    // 오늘의 핵심 and 오늘 저녁 are about today: offered for a task of today (or overdue, which 할 일 shows today).
    const ofToday = isMit || isEvening || dueBucket(task) === 'today' || dueBucket(task) === 'overdue';
    if (isRoot && ofToday) {
      list.push({
        key: 'mit', icon: 'star', label: isMit ? '오늘의 핵심 해제' : '오늘의 핵심 고정', active: isMit, stays: true,
        run: () => {
          const result = dailyFocus.toggleMit(task.id);
          if (result.full) {
            haptic.warning();
            showToast('오늘의 핵심은 최대 3개까지 고정할 수 있습니다.');
            return;
          }
          haptic.tap();
          showToast(isMit ? '오늘의 핵심에서 해제했습니다.' : '오늘의 핵심으로 고정했습니다.', {
            actionLabel: '실행 취소',
            onAction: () => dailyFocus.toggleMit(task.id),
          });
        },
      });
      list.push({
        key: 'evening', icon: 'moon', label: isEvening ? '오늘 저녁 해제' : '오늘 저녁으로', active: isEvening, stays: true,
        run: () => {
          dailyFocus.toggleEvening(task.id);
          haptic.tap();
          showToast(isEvening ? '오늘 저녁에서 해제했습니다.' : '오늘 저녁으로 옮겼습니다.', {
            actionLabel: '실행 취소',
            onAction: () => dailyFocus.toggleEvening(task.id),
          });
        },
      });
    }
    if (isRoot) {
      list.push({
        key: 'addSubtask', icon: 'corner-down-right', label: '하위 작업 추가',
        run: () => {
          close();
          quickAdd.open({ parentTaskId: task.id });
        },
      });
      if (onBreakdown) {
        list.push({
          key: 'breakdown', icon: 'layers', label: 'AI로 쪼개기',
          run: () => {
            close();
            onBreakdown(task);
          },
        });
      }
    }
    if (task.recurrence_rule) {
      list.push({
        key: 'skip', icon: 'skip-forward', label: '이번 반복 건너뛰기',
        run: () => {
          close();
          flow.skipOccurrence(task);
        },
      });
    }
    if (doneSubs.length > 0) {
      list.push({
        key: 'resetChecklist', icon: 'rotate-ccw', label: '하위 작업 체크 초기화',
        run: () => {
          close();
          flow.resetChecklist(doneSubs);
        },
      });
    }
    list.push({
      key: 'duplicate', icon: 'copy', label: '할 일 복제',
      run: () => {
        close();
        const copyId = flow.duplicate(task, { openSubtasks: openSubs, completedSubtasks: doneSubs, tagNames: tagNames.get(task.id) });
        const count = openSubs.length + doneSubs.length;
        // Replaces `duplicate`'s own toast with the same words plus an undo, which deletes the copy (and its subtasks).
        showToast(count
          ? `‘${task.title}’${josa(task.title, '와/과')} 하위 작업 ${count}개를 복제했습니다.`
          : `‘${task.title}’${josa(task.title, '을/를')} 복제했습니다.`, {
          actionLabel: '실행 취소',
          onAction: () => actions.remove(copyId),
        });
      },
    });
    list.push({
      key: 'copy', icon: 'clipboard', label: hasSubs ? '체크리스트 복사' : '제목 복사',
      run: () => {
        close();
        const payload = hasSubs ? toMarkdownChecklist(task, openSubs, doneSubs) : task.title;
        void Clipboard.setStringAsync(payload)
          .then(() => showToast(hasSubs ? '체크리스트를 복사했습니다.' : '제목을 복사했습니다.'))
          .catch(() => {});
      },
    });
    return list;
  }, [task, children, completedChildren, dailyFocus, close, onBreakdown, quickAdd, flow, actions, tagNames]);
}
