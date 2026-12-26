import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';

import { type QuickAddDefaults, useQuickAdd } from '@/features/quick-add/QuickAdd';

/** While this screen is focused, the floating add button creates tasks with these defaults. */
export function useScreenDefaults(defaults: QuickAddDefaults) {
  const { setScreenDefaults } = useQuickAdd();
  const { dueToday, dueDate, projectId, sectionId, initialText, shownDay } = defaults;
  useFocusEffect(useCallback(() => {
    setScreenDefaults({ dueToday, dueDate, projectId, sectionId, initialText, shownDay });
    return () => setScreenDefaults(null);
  }, [dueToday, dueDate, projectId, sectionId, initialText, shownDay, setScreenDefaults]));
}
