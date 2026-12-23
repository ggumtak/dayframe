import { useQuery } from '@tanstack/react-query';
import { memo, useMemo, useState } from 'react';
import { View } from 'react-native';

import { Button, Icon, type IconName, ProgressBar, Txt } from '@/components/ui';
import { keys } from '@/data/keys';
import { useWithArchivedCompletions } from '@/data/tasks';
import { isMeditation } from '@/features/meditation/state';
import { api } from '@/lib/api';
import { deviceTimeZone, formatMinutes, logicalDayStart, type PlainDate } from '@/lib/dates';
import type { FocusSession } from '@/lib/shared';
import { space, useTheme } from '@/theme';

import { focusBreakdown } from './breakdown';

const SHOWN = 5;
const FREE = '자유 집중';

type Named = Pick<FocusSession, 'id' | 'task_id' | 'habit_id'>;

/**
 * Names for focus records, those of finished tasks too: the open list no longer has them, so they come from what was
 * completed since `first`. Asked for only while the records are open.
 */
export function useFocusRecordName(enabled: boolean, first: PlainDate, dayStartHour: number,
  nameOf: (session: Named) => string | undefined): (session: Named) => string {
  const since = logicalDayStart(first, deviceTimeZone(), dayStartHour).toString();
  const { data, isFetching } = useQuery({
    queryKey: [...keys.done, 'focus', first.toString(), dayStartHour],
    queryFn: () => api.completionsSince(since), enabled, meta: { persist: false },
  });
  const completions = useWithArchivedCompletions(data, enabled ? Date.parse(since) : Infinity);
  return useMemo(() => {
    const finished = new Map(completions.map(({ task }) => [task.id, task.title]));
    return (session) => {
      if (isMeditation(session.id)) return '명상';
      const name = nameOf(session) ?? (session.task_id ? finished.get(session.task_id) : undefined);
      if (name || !session.task_id) return name ?? FREE;
      return isFetching && !data ? '–' : '목록에 없는 할 일';
    };
  }, [completions, data, isFetching, nameOf]);
}

const iconOf = (session: Named): IconName => (isMeditation(session.id) ? 'wind'
  : session.task_id ? 'check-square' : session.habit_id ? 'repeat' : 'clock');

/** How the focus time from `first` to `last` was spent, by task and habit. */
export const FocusBreakdown = memo(function FocusBreakdown({ sessions, first, last, dayStartHour, nameFor }: {
  sessions: FocusSession[]; first: PlainDate; last: PlainDate; dayStartHour: number; nameFor: (session: Named) => string;
}) {
  const { colors } = useTheme();
  const [all, setAll] = useState(false);
  const shares = useMemo(() => {
    const icons = new Map<string, IconName>();
    // By icon and name: every record without a name of its own is one row, and so is a task made again under the same name.
    const result = focusBreakdown(sessions, first, last, deviceTimeZone(), dayStartHour, (session) => {
      const key = iconOf(session) + ':' + nameFor(session);
      icons.set(key, iconOf(session));
      return key;
    });
    return result.shares.map(share => ({ ...share, icon: icons.get(share.key)!, name: share.key.slice(share.key.indexOf(':') + 1) }));
  }, [sessions, first, last, dayStartHour, nameFor]);
  if (!shares.length) return null;
  const shown = all ? shares : shares.slice(0, SHOWN);
  return (
    <View style={{ gap: space.sm }}>
      <Txt variant="eyebrow" tone="muted" accessibilityRole="header">항목별 집중 시간</Txt>
      {shown.map(({ key, name, icon, seconds, count }) => (
        <View key={key} accessible accessibilityLabel={`${name} ${formatMinutes(seconds)}, ${count}회`} style={{ gap: 5, paddingVertical: 3 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            <Icon name={icon} size={14} color={colors.textMuted} />
            <Txt numberOfLines={1} style={{ flex: 1 }}>{name}</Txt>
            <Txt variant="smallStrong" tabular>{formatMinutes(seconds)}</Txt>
          </View>
          <ProgressBar value={seconds / Math.max(1, shares[0].seconds)} height={3} />
        </View>
      ))}
      {shares.length > SHOWN ? (
        <Button label={all ? '접기' : `더 보기 (${shares.length - SHOWN}개 더)`} kind="ghost" onPress={() => setAll(v => !v)} style={{ minHeight: 40 }} />
      ) : null}
    </View>
  );
});
