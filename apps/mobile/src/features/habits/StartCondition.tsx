import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Button, Chip, Row, Sheet, Txt } from '@/components/ui';
import { useHabits } from '@/data/habits';
import { space } from '@/theme';

import { DAY_KIND_LABEL, DAY_KINDS, type DayKind } from '@/features/dayType/model';

import { canFollow, WAKE } from './chain';
import { HABIT_TIME_GROUPS, type HabitTimeOfDay, useHabitMetaMap } from './habitMeta';

export function StartCondition({ id, time, after, onChange }: {
  id?: string; time: HabitTimeOfDay; after?: string;
  onChange: (time: HabitTimeOfDay, after?: string) => void;
}) {
  const { data: habits } = useHabits();
  const links = useHabitMetaMap();
  const [picking, setPicking] = useState(false);
  const options = (habits ?? []).filter(h => !h.archived_at && (!id || canFollow(id, h.id, links)));
  const parent = options.find(h => h.id === after);
  return <View style={{ gap: space.sm }}>
    <Txt variant="eyebrow" tone="muted" accessibilityRole="header">시작 조건</Txt>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
      {HABIT_TIME_GROUPS.map(group => <Chip key={group.key} icon={group.icon} label={group.label}
        selected={!after && time === group.key} onPress={() => onChange(group.key)} />)}
      <Chip icon="sunrise" label="기상 후" selected={after === WAKE} onPress={() => onChange('morning', WAKE)} />
      <Chip icon="link" label={after && after !== WAKE ? (parent ? `${parent.name} 완료 후` : '연결할 루틴 다시 선택') : '다른 루틴 완료 후'}
        selected={!!after && after !== WAKE} onPress={() => setPicking(true)} />
    </View>
    <Sheet visible={picking} title="어떤 루틴이 끝나면 시작할까?" onClose={() => setPicking(false)}>
      <ScrollView style={{ maxHeight: 360 }}>
        {options.map(h => <Row key={h.id} label={h.name} onPress={() => {
          onChange('anytime', h.id);
          setPicking(false);
        }} />)}
        {options.length ? null : <Txt tone="muted">먼저 연결할 다른 습관을 만들어 주세요.</Txt>}
      </ScrollView>
      <Button label="닫기" kind="ghost" onPress={() => setPicking(false)} />
    </Sheet>
  </View>;
}

/**
 * Which kinds of day the habit shows up on: any mix of 주간 근무, 24시간 근무 and 쉬는 날, or 매일 for all of them.
 * 오늘 has the chip that says what today is.
 */
export function HabitDaysPicker({ value, onChange }: { value: readonly DayKind[] | undefined; onChange: (kinds: DayKind[] | undefined) => void }) {
  const toggle = (kind: DayKind) => {
    const next = DAY_KINDS.filter(item => (item === kind) !== (value?.includes(item) ?? false));
    onChange(next.length && next.length < DAY_KINDS.length ? next : undefined);
  };
  return <View style={{ gap: space.sm }}>
    <Txt variant="eyebrow" tone="muted" accessibilityRole="header">나오는 날</Txt>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
      <Chip label="매일" selected={!value?.length} onPress={() => onChange(undefined)} />
      {DAY_KINDS.map(kind => <Chip key={kind} label={DAY_KIND_LABEL[kind]} selected={value?.includes(kind) ?? false}
        onPress={() => toggle(kind)} />)}
    </View>
  </View>;
}
