import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef } from 'react';

import { useQuickAdd } from '@/features/quick-add/QuickAdd';

/** dayframe:///add, the widget's + button: today's list with the entry bar open (plus optional prefilled text/project). */
export default function Add() {
  const quickAdd = useQuickAdd();
  const params = useLocalSearchParams<{ text?: string; projectId?: string; dueToday?: string }>();
  const quickAddRef = useRef(quickAdd);
  useEffect(() => {
    quickAddRef.current = quickAdd;
  }, [quickAdd]);

  useEffect(() => {
    const explicitDueToday = params.dueToday === '0' || params.dueToday === 'false'
      ? false
      : params.dueToday === '1' || params.dueToday === 'true'
        ? true
        : undefined;
    quickAddRef.current.openDeferred({
      ...(explicitDueToday !== undefined ? { dueToday: explicitDueToday } : {}),
      ...(params.projectId ? { projectId: params.projectId } : {}),
      ...(params.text ? { initialText: params.text } : {}),
    }, 120);
    router.replace('/');
  }, [params.text, params.projectId, params.dueToday]);
  return null;
}
