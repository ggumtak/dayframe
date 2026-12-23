import { claimedAccountId } from '@/data/client';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';

import { clearGroupProgress, restoreGroupProgress } from './pomodoroProgress';
import type { PomodoroRotationGroup } from './rotations';

/** 오늘 세트 초기화 acts at one tap, so it offers the way back. */
export function resetGroupToday(group: PomodoroRotationGroup, today: string): void {
  const owner = claimedAccountId();
  const linkedIds = group.items.flatMap((item) => (item.habitId ? [item.habitId] : []));
  const before = clearGroupProgress(today, group.id, linkedIds);
  showToast(`‘${group.name}’ 오늘 세트 기록을 초기화했어요.`, {
    actionLabel: '실행 취소',
    onAction: () => {
      haptic.light();
      if (claimedAccountId() === owner) restoreGroupProgress(before, group.id, linkedIds);
    },
  });
}
