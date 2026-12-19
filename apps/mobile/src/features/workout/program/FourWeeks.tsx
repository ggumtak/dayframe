import { useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';

import { Chip, Divider, Sheet, Txt } from '@/components/ui';
import { deviceTimeZone } from '@/lib/dates';
import { logicalTodayInfoAtMs } from '@/lib/dayMath';
import { space } from '@/theme';
import type { DayRef, SessionLog } from '../../../../../../packages/shared/workoutProgram';
import type { StartOfWeek } from '../../settings/prefs';
import { styles } from '../Controls';
import type { Entry } from '../model';
import { copy } from './copy';
import type { ProgramBook } from './state';
import { blockWeeks, calendarWeeks, type WeekRequest } from './weeks';

export function Blocks({ selected, change }: { selected: number; change: (n: DayRef['block']) => void }) {
  return <View style={styles.wrap}>
    {([1, 2, 3] as const).map(n => <Chip key={n} selected={selected === n} label={copy.block(n)}
      onPress={() => change(n)} style={{ minHeight: 48 }} />)}
  </View>;
}

export function FourWeeks({ request, date, start, hour, logs, sessions, book, close }: {
  request: WeekRequest; date: string; start: StartOfWeek; hour: number; logs: Entry[]; sessions: SessionLog[];
  book: ProgramBook; close: () => void;
}) {
  const { template, name } = request;
  const [block, change] = useState<DayRef['block']>(request.block ?? 1);
  const rows = useMemo(() => {
    if (template) return blockWeeks(name, template, block, sessions);
    const zone = deviceTimeZone();
    return calendarWeeks(name, date, start, logs, book, ms => logicalTodayInfoAtMs(zone, hour, ms).isoDate);
  }, [block, book, date, hour, logs, name, sessions, start, template]);
  return <Sheet visible title={template ? copy.four : copy.lastFour} onClose={close}>
    <FlatList data={rows} keyExtractor={item => item.label} ListHeaderComponent={<View style={styles.stack}>
      <Txt variant="title">{name}</Txt>
      {template && <Blocks selected={block} change={change} />}
    </View>} renderItem={({ item }) => <View style={{ paddingTop: space.md, gap: space.sm }}>
      <Txt variant="bodyStrong" tone="accent">{item.label}</Txt>
      {template && <Txt variant="small" tone="muted">{copy.plan}  {item.plan.join('\n') || copy.noPlan}</Txt>}
      <Txt variant="bodyStrong" tabular tone={item.actual.length ? 'default' : 'muted'}>
        {template ? copy.actual + '  ' : ''}{item.actual.join('\n') || copy.gap}
      </Txt>
      <Divider />
    </View>} />
  </Sheet>;
}
