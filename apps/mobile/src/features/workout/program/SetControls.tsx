import { Pressable, ScrollView, View } from 'react-native';

import { Button, Chip, Icon, Sheet, Txt } from '@/components/ui';
import { radius, space, useTheme } from '@/theme';
import type { ExerciseGroups, Rpe, SetGroup, SetKind, SetResult } from '../../../../../../packages/shared/workoutProgram';

import { Link, styles, useNewest } from '../Controls';
import type { Following } from '../carry';
import type { Exercise } from '../model';
import { copy, groupLabel, kindNames } from './copy';
import { backoffHint } from './live';

const ratings = Array.from({ length: 19 }, (_, i) => (1 + i * 0.5) as Rpe);
const cellWidth = 50;
const kinds = ['warmup', 'work', 'top', 'backoff'] as const;

function Rating({ value, selected, target, set, width = cellWidth }: {
  value: Rpe; selected: boolean; target?: boolean; set: () => void; width?: number;
}) {
  const { colors } = useTheme();
  return <Pressable onPress={set} accessibilityRole="button" accessibilityState={{ selected }}
    accessibilityLabel={copy.rpeValue(value)} style={[styles.action, { width }]}>
    <View style={{ width: width - 4, minHeight: 36, justifyContent: 'center', borderRadius: radius.pill,
      backgroundColor: selected ? colors.accentSoft : colors.surfaceMuted, borderWidth: target || selected ? 1 : 0,
      borderColor: selected ? colors.accent : colors.control }}>
      <Txt variant="bodyStrong" tabular numberOfLines={1} adjustsFontSizeToFit tone={selected ? 'accent' : 'default'}
        style={{ textAlign: 'center' }}>{value}</Txt>
    </View>
  </Pressable>;
}

export function SetDetails({ result, group, canRate, close, save }: {
  result: SetResult; group: SetGroup; canRate: boolean; close: () => void; save: (rpe: Rpe | null, kind: SetKind) => void;
}) {
  const [rpe, rate, rpeNow] = useNewest(result.actualRpe);
  const [kind, choose, kindNow] = useNewest(group.kind);
  return <Sheet visible title={copy.recordSet} onClose={close}>
    <ScrollView contentContainerStyle={{ gap: space.md }}>
      <Txt variant="smallStrong" tone="muted">{copy.group}</Txt>
      <View style={[styles.wrap, { gap: space.xs }]}>
        {kinds.map(k => <Chip key={k} label={kindNames[k]} selected={kind === k} onPress={() => choose(k)}
          style={{ minHeight: 48, paddingHorizontal: space.md }} />)}
      </View>
      {canRate && <>
        <View style={[styles.row, { justifyContent: 'space-between' }]}>
          <Txt variant="smallStrong" tone="muted">{copy.rpe}</Txt>
          <Link text={copy.noRpe} run={() => rate(null)} />
        </View>
        <View style={[styles.wrap, { gap: 0 }]}>
          {ratings.map(value => <Rating key={value} value={value} selected={rpe === value} target={group.targetRpe === value}
            set={() => rate(rpeNow.current === value ? null : value)} />)}
        </View>
      </>}
    </ScrollView>
    <Button label={copy.save} onPress={() => save(rpeNow.current, kindNow.current)} style={{ marginTop: space.md }} />
  </Sheet>;
}

export function GroupHeader({ ex, info, group, live, collapsed, toggle, skip, fill, following }: {
  following?: Following;
  ex: Exercise; info: ExerciseGroups; group: SetGroup; live: boolean; collapsed: boolean;
  toggle: () => void; skip: () => void; fill: () => void;
}) {
  const { colors } = useTheme();
  const warmup = group.kind === 'warmup';
  const skipped = info.sets.some(s => s.groupId === group.id && s.skipped);
  const hint = live && backoffHint(ex, info, group.id, following);
  const label = groupLabel(group);
  if (warmup && !live) return <View style={[styles.wrap, { padding: space.sm }]}>
    <Txt tone="muted" variant="smallStrong">{label}</Txt>
    {skipped && <Txt variant="small" tone="muted">{copy.skipped}</Txt>}
  </View>;
  if (warmup) return <View style={styles.wrap}>
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ expanded: !collapsed }}
      style={[styles.row, { minHeight: 48, paddingHorizontal: space.xs }]} onPress={toggle}>
      <Icon name={collapsed ? 'chevron-right' : 'chevron-down'} size={16} color={colors.textMuted} />
      <Txt tone="muted" variant="smallStrong" style={{ flexShrink: 1 }}>{label}</Txt>
    </Pressable>
    {live && info.sets.some((s, i) => s.groupId === group.id && !ex.sets[i].done) &&
      <Link text={skipped ? copy.undoWarm : copy.skipWarm} run={skip} />}
  </View>;
  return <View style={[styles.wrap, { paddingHorizontal: space.xs, paddingTop: hint ? 0 : 6, justifyContent: 'space-between' }]}>
    <Txt variant="smallStrong" tone="accent" tabular>{label}</Txt>
    {hint && <View style={{ flexShrink: 1 }}><Link text={copy.backoff(hint.kg)} run={fill} /></View>}
  </View>;
}
