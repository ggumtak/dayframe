import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { View } from 'react-native';

import { useSession } from '@/data/session';
import { recordDisk } from '@/features/sync/disk';
import { onRecordChange, programSnapshot, workoutSnapshot } from '@/features/sync/storage';
import { useTheme } from '@/theme';

import { programDiskPrefix, programLiveKey } from './program/replica';
import { programDraft } from './program/state';
import { storedRunning } from './running';
import { liveOf, liveKey, workoutPrefix } from './state';

/** Undefined until the records have been read. */
function running(owner: string) {
  const book = workoutSnapshot(owner), programs = programSnapshot(owner);
  if (book && liveOf(book)) return true;
  try { if (programs && programDraft(programs)?.program) return true; } catch { /* 운동 says what is wrong with it. */ }
  return book === undefined || programs === undefined ? undefined : false;
}

/** On the 운동 tab while a workout runs behind another tab: that tab is the way back to it. */
export function RunningDot() {
  const { colors } = useTheme();
  const owner = useSession().account?.id;
  const [stored, store] = useState<{ owner: string; on: boolean }>();
  const read = useCallback(() => owner ? running(owner) : false, [owner]);
  const subscribe = useCallback((notify: () => void) => {
    if (!owner) return () => {};
    const stops = [workoutPrefix(owner), programDiskPrefix(owner)].map(key => onRecordChange(key, notify));
    return () => stops.forEach(stop => stop());
  }, [owner]);
  const known = useSyncExternalStore(subscribe, read, read);
  const unread = known === undefined;
  useEffect(() => {
    if (!owner || !unread) return;
    let mounted = true;
    void recordDisk.multiGet([workoutPrefix(owner) + liveKey, programDiskPrefix(owner) + programLiveKey]).then(([[, workout], [, program]]) => {
      if (mounted) store({ owner, on: storedRunning(workout, program) });
    }).catch(() => {});
    return () => { mounted = false; };
  }, [owner, unread]);
  if (!(known ?? (stored?.owner === owner && stored?.on))) return null;
  return <View testID="workout-running" pointerEvents="none" style={{ position: 'absolute', top: -2, right: -4, width: 8, height: 8, borderRadius: 4,
    borderWidth: 1.5, backgroundColor: colors.accent, borderColor: colors.surface }} />;
}
