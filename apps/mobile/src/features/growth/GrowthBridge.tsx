import { router } from 'expo-router';
import { useEffect, useMemo } from 'react';

import { Card, Row } from '@/components/ui';
import { queryClient } from '@/data/client';
import { useFocusSessions } from '@/data/focus';
import { useHabitLogsMap, useHabits } from '@/data/habits';
import { useSession } from '@/data/session';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { accessGrowth } from '@/features/sync/storage';
import { useLogicalTodayKey } from '@/lib/clock';
import { deviceTimeZone } from '@/lib/dates';
import { showToast } from '@/lib/toast';

import { type Journal, inWeek } from './journal';
import type { Link } from './model';
import { checkedHistory, collect, type History, listens, sessionSelector, sourceRow } from './sources';
import { snapshot, useGrowth } from './useGrowth';

export function GrowthBridge({ owner }: { owner: string }) {
  const { log } = useGrowth(owner);
  return log && listens(log) ? <Observe owner={owner} log={log} /> : null;
}

// No changes to ordinary mutation handlers, timer ticks, completion prompts or undo toasts.
function Observe({ owner, log }: { owner: string; log: Journal }) {
  const { dayStartHour } = usePersonalPrefs();
  const today = useLogicalTodayKey(dayStartHour);
  const selectSessions = useMemo(() => sessionSelector(log), [log]);
  const { data: sessions } = useFocusSessions(selectSessions);
  const { data: habits } = useHabits();
  const linkedHabits = useMemo(() => habits?.filter(habit => !habit.archived_at && (
    log.links.has('habit:' + habit.id) || log.promises.get('habit:' + habit.id)?.some(w => inWeek(today, w.week)))) ?? [], [habits, log, today]);
  const histories = useHabitLogsMap(linkedHabits);
  useEffect(() => {
    if (!histories.size && !sessions?.length) return;
    void accessGrowth(owner, book => {
      const known = new Map<string, History>();
      for (const id of histories.keys()) {
        const history = checkedHistory(queryClient, id);
        if (history) known.set(id, history);
      }
      return collect(book, {
        histories: known, sessions: sessions ?? [], zone: deviceTimeZone(), start: dayStartHour, now: Date.now(),
      }, snapshot(book));
    }).catch(() => {
      showToast('연습 기록을 저장하지 못했어요.', { tone: 'error' });
    });
  }, [sessions, histories, dayStartHour, owner, log]);
  return null;
}

export function PracticeRow({ day, target, focusId }: {
  day: string; target?: Pick<Link, 'kind' | 'id'> | null; focusId?: string;
}) {
  const { account } = useSession();
  const { log } = useGrowth(account?.id ?? '', false);
  const row = log && sourceRow(log, day, target, focusId);
  if (!row) return null;
  const { practice, next, entry } = row;
  return (
    <Card style={{ alignSelf: 'stretch', paddingVertical: 0 }}>
      <Row icon="trending-up" label={practice.name} detail={entry ? '연습 기록 보기' : next || '성장'} detailBelow
        onPress={() => router.navigate({ pathname: '/growth',
          params: { practice: practice.id, ...(entry ? { entry: entry.id } : {}), at: String(Date.now()) } })} />
    </Card>
  );
}
