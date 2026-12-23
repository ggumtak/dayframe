import { memo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { Button, Card, Chip, Divider, Icon, Row, Sheet, Txt } from '@/components/ui';
import { space, useTheme } from '@/theme';
import { dayKey, type DayRef, type PlanItem, type ProgramIndex } from '../../../../../../packages/shared/workoutProgram';
import { Action, Link, styles } from '../Controls';
import { copy, groupLabel } from './copy';
import { Blocks } from './FourWeeks';
import { canPickWorkbook } from './import/picker';
import { dayRef } from './live';
import type { Today } from './view';

export function ProgramHome({ current, choose, begin, skip }: {
  current: Today; choose: () => void; begin: () => void; skip: () => void;
}) {
  const { day, template, done, conflict, missing } = current;
  return <Card style={styles.stack}>
    <View style={styles.row}>
      <Txt style={styles.fill} variant="section" tone="accent" numberOfLines={1}>{template.name}</Txt>
      <Link text={copy.chooseDay} run={choose} />
    </View>
    {done && <View style={styles.row}>
      <Icon name="check-circle" size={20} />
      <Txt variant="heading" tone="accent">{copy.done}</Txt>
    </View>}
    {done && day && <Txt variant="small" tone="muted">{copy.nextDay}</Txt>}
    <Txt variant="heading">{day ? copy.when(day) : copy.finished}</Txt>
    {day?.optional && <Txt variant="smallStrong" tone="accent">{copy.optional}</Txt>}
    {conflict ? <Txt tone="muted">{copy.chooseAgain}</Txt> : done && day ? <Txt tone="muted">{copy.completedHint}</Txt> :
      day && !missing && <Button icon="play" label={copy.start} onPress={begin} />}
    {day?.optional && !done && !conflict && !missing && <Link text={copy.skipDay} run={skip} />}
  </Card>;
}

export const PlanRow = memo(function PlanRow({ item, open }: { item: PlanItem; open: (name: string) => void }) {
  const { colors } = useTheme();
  if (item.type !== 'exercise') return <Card style={styles.stack}>
    {item.type === 'choice' && <Txt variant="smallStrong" tone="accent">{copy.chooseHint}</Txt>}
    <Txt tone="muted">{item.text}</Txt>
  </Card>;
  return <Card style={{ paddingVertical: space.sm }}>
    <Pressable accessibilityRole="button" accessibilityLabel={copy.fourFor(item.name)} onPress={() => open(item.name)}
      style={styles.line}>
      <View style={[styles.fill, { gap: space.xs }]}>
        <Txt variant="bodyStrong">{item.name}</Txt>
        {item.groups.map(group => <Txt key={group.id} variant="smallStrong" tone="muted" tabular>{groupLabel(group)}</Txt>)}
        {!!item.note && <Txt variant="small" tone="muted">{item.note}</Txt>}
      </View>
      <Icon name="bar-chart-2" color={colors.accentText} size={20} />
    </Pressable>
  </Card>;
});

export function Switcher({ name, choose, max }: { name?: string; choose: () => void; max: () => void }) {
  const { colors } = useTheme();
  return <View style={[styles.wrap, { gap: space.sm, justifyContent: 'flex-end' }]}>
    <Pressable onPress={choose} accessibilityRole="button" accessibilityLabel={copy.switcher}
      style={[styles.line, { flexGrow: 1, flexShrink: 1, paddingHorizontal: space.sm }]}>
      <Icon name="repeat" size={16} color={colors.textMuted} />
      <Txt variant="bodyStrong" numberOfLines={1} style={{ flexShrink: 1 }}>{name ? copy.switchProgram : copy.modes}</Txt>
      <Icon name="chevron-down" size={18} color={colors.textMuted} />
    </Pressable>
    <Link text={copy.maximum} run={max} />
  </View>;
}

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
  const [block, change] = useState(initial.block);
  const [week, select] = useState(initial.week);
  const [chosen, pick] = useState(dayRef(initial));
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
    <Button label={copy.startDay} disabled={!selected} onPress={() => set(chosen)} style={{ marginTop: space.md }} />
  </Sheet>;
}

export function RoutineToggle({ open, toggle }: { open: boolean; toggle: () => void }) {
  return <View style={[styles.row, { justifyContent: 'space-between', paddingLeft: space.md }]}>
    <Link text={copy.routineList} run={toggle} />
    <Action icon={open ? 'chevron-up' : 'chevron-down'} label={copy.showRoutines} run={toggle} />
  </View>;
}
