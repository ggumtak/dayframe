import { router } from 'expo-router';

import { Button } from '@/components/ui';
import type { Habit } from '@/lib/shared';
import { WAKE } from './chain';
import { useHabitMetaMap } from './habitMeta';

export function WakeRoutineButton({ habits }: { habits: Habit[] }) {
  const meta = useHabitMetaMap();
  if (!habits.some(h => !h.archived_at && meta[h.id]?.after === WAKE)) return null;
  return <Button label="일어났어 · 기상 루틴 시작" icon="sunrise" kind="secondary" onPress={() => {
    router.navigate({ pathname: '/habits', params: { after: WAKE, chainRun: String(Date.now()) } });
  }} />;
}
