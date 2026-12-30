import { memo } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { Button, Card, Chip, Divider, Icon, Row, Sheet, Txt } from '@/components/ui';
import { space, useTheme } from '@/theme';
import { dayKey, type DayRef, type PlanItem, type ProgramIndex } from '../../../../../../packages/shared/workoutProgram';
import { Link, styles, useNewest } from '../Controls';
import { copy, groupLabel } from './copy';
import { Blocks } from './FourWeeks';
import { canPickWorkbook } from './import/picker';
import { dayRef } from './live';
import type { Today } from './view';

export function ProgramHome({ current, choose, begin, skip, free }: {
  current: Today; choose: () => void; begin: () => void; skip: () => void; free: () => void;
}) {
  const { day, template, done, conflict, missing } = current;
  return <Card style={[styles.stack, { paddingBottom: space.xs }]}>
    {done && <View style={styles.row}>
      <Icon name="check-circle" size={20} />
      <Txt variant="heading" tone="accent">{copy.done}</Txt>
    </View>}
    <View style={[styles.wrap, { alignItems: 'flex-start', justifyContent: 'flex-end' }]}>
      <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 180, gap: 2 }}>
        <Txt variant="smallStrong" tone="accent">{template.name}{done && day ? ' · ' + copy.nextDay : ''}</Txt>
        <Txt variant="heading">{day ? copy.when(day) : copy.finished}</Txt>
      </View>
      <Link text={copy.chooseDay} run={choose} />
    </View>
    {day?.optional && <Txt variant="smallStrong" tone="accent">{copy.optional}</Txt>}
    {conflict ? <Txt tone="muted">{copy.chooseAgain}</Txt> : done && day ? <Txt tone="muted">{copy.completedHint}</Txt> :
      day && !missing && <Button icon="play" label={copy.start} style={{ minHeight: 56 }} onPress={begin} />}
    {day?.optional && !done && !conflict && !missing && <Link text={copy.skipDay} run={skip} />}
    <Button kind="ghost" label={copy.startFree} onPress={free} />
  </Card>;
}

export const PlanRow = memo(function PlanRow({ item, open }: { item: PlanItem; open: (name: string) => void }) {
  const { colors } = useTheme();
  if (item.type !== 'exercise') return <Card style={styles.stack}>
    {item.type === 'choice' && <Txt variant="smallStrong" tone="accent">{copy.chooseHint}</Txt>}
    <Txt tone="muted">{item.text}</Txt>
  </Card>;
  return <Card style={{ paddingVertical: 4 }}>
    <Pressable accessibilityRole="button" accessibilityLabel={copy.fourFor(item.name)} onPress={() => open(item.name)}
      style={styles.line}>
      <View style={[styles.fill, { gap: space.xs }]}>
        <Txt variant="bodyStrong">{item.name}</Txt>
        <View style={[styles.wrap, { columnGap: space.md, rowGap: 0 }]}>
          {item.groups.map(group => <Txt key={group.id} variant="smallStrong" tone="muted" tabular>{groupLabel(group)}</Txt>)}
        </View>
        {!!item.note && <Txt variant="small" tone="muted">{item.note}</Txt>}
      </View>
      <Icon name="bar-chart-2" color={colors.accentText} size={20} />
    </Pressable>
  </Card>;
});

export function Library({ index, close, activate, load, busy }: {
  index: ProgramIndex; close: () => void; activate: (id: string | null) => void; load: () => void; busy: boolean;
}) {
  return <Sheet visible title={copy.choose} onClose={close}>
    <ScrollView>
      {!!index.otherActiveIds?.length && <Txt tone="muted">{copy.activeAgain}</Txt>}
      <Row label={copy.routineMode} icon="list" radioChecked={!index.activeId} onPress={() => activate(null)}
        trailing={!index.activeId && <Icon name="check" />} />
      <Txt tone="muted" variant="small">{copy.switchHint}</Txt>
      <Divider />
      {index.programs.map(card => <Row key={card.id} label={card.name} trailing={index.activeId === card.id && <Icon name="check" />}
        radioChecked={index.activeId === card.id} onPress={() => activate(card.id)} icon="calendar" />)}
    </ScrollView>
    {canPickWorkbook() && <Button icon="upload" label={busy ? copy.importing : copy.loadFile}
      style={{ marginTop: space.md }} disabled={busy} onPress={load} />}
  </Sheet>;
}

export function Days({ current, close, set }: { current: Today; close: () => void; set: (day: DayRef) => void }) {
  const initial = current.day ?? current.template.days[0];
  const [block, change, blockNow] = useNewest(initial.block);
  const [week, select, weekNow] = useNewest(initial.week);
  const [chosen, pick, chosenNow] = useNewest(dayRef(initial));
  const days = current.template.days.filter(d => d.block === block && d.week === week).sort((a, b) => a.day - b.day);
  const selected = days.find(d => dayKey(d) === dayKey(chosen));
  return <Sheet visible title={copy.days} onClose={close}>
    <ScrollView contentContainerStyle={{ gap: space.md }}>
      <Blocks selected={block} change={change} />
      <View style={styles.wrap}>
        {([1, 2, 3, 4] as const).map(n => <Chip key={n} label={copy.week(n)} selected={week === n}
          onPress={() => select(n)} style={{ minHeight: 48 }} />)}
      </View>
      {days.map(day => <Row key={day.day} label={copy.day(day.day) + (day.optional ? ' · ' + copy.optional : '')}
        detail={day.items.map(item => item.type === 'exercise' ? item.name : '').filter(Boolean).join(' · ')}
        radioChecked={selected === day} trailing={selected === day && <Icon name="check" />} onPress={() => pick(dayRef(day))} />)}
      <Txt variant="small" tone="muted">{copy.scheduleHint}</Txt>
    </ScrollView>
    <Button label={copy.startDay} disabled={!selected} onPress={() => {
      const day = chosenNow.current;
      if (day.block === blockNow.current && day.week === weekNow.current) set(day);
    }} style={{ marginTop: space.md }} />
  </Sheet>;
}

export function RoutineToggle({ toggle }: { toggle: () => void }) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={copy.routineList} accessibilityState={{ expanded: true }} onPress={toggle}
    style={[styles.line, { paddingHorizontal: space.md, flexShrink: 1 }]}>
    <Txt variant="section" style={{ flexShrink: 1 }}>{copy.routineList}</Txt>
    <Icon name="chevron-up" color={colors.textMuted} />
  </Pressable>;
}
