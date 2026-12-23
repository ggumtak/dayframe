import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';

/** Shows a check-in toast with 1-tap Undo that restores the previous `{ status, count }`. */
export function showHabitUndoToast(
  message: string,
  restore: () => void,
  cheer = false,
) {
  showToast(message, {
    cheer,
    actionLabel: '실행 취소',
    onAction: () => {
      haptic.light();
      restore();
    },
  });
}
