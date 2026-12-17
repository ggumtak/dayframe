import { Fragment, type ReactNode, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { CheckMark } from '@/components/Checkbox';
import { AppSwitch, Card, Divider, Icon, ProgressBar, Segmented, Txt } from '@/components/ui';
import { radius, space, useTheme } from '@/theme';

import { type Block, type Checks, mark, plan, type Routine, type Section, type Step } from './state';

export const days = ['월', '화', '수', '목', '금', '토', '일'];
export const times = ['아침', '저녁'];
export const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  stack: { gap: space.md },
  flex: { flex: 1, minWidth: 0 },
  target: { minHeight: 48, justifyContent: 'center' },
  step: { minHeight: 58, paddingVertical: space.sm, gap: space.md },
  wrap: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.sm },
  cell: { paddingVertical: space.sm, paddingHorizontal: space.xs, flexGrow: 1 },
  measure: { position: 'absolute', left: 0, right: 0, height: 1, overflow: 'hidden', opacity: 0 },
  day: { paddingHorizontal: space.sm, borderRadius: radius.md, paddingVertical: space.xs },
});

// Measure one text column at a time in the current font, inside the actual card.
function Table({ rows }: { rows: string[][] }) {
  const { colors } = useTheme();
  const [head, ...body] = rows;
  const [width, setWidth] = useState(0);
  const [columns, setColumns] = useState<number[]>([]);
  const grid = width > 0 && head.reduce((sum, _, j) => sum + (columns[j] ?? Infinity), 0) <= width;
  return <View onLayout={e => setWidth(e.nativeEvent.layout.width)}>
    <View style={styles.measure} pointerEvents="none" aria-hidden accessible={false}>
      <View style={{ position: 'absolute', left: 0, right: 0, alignItems: 'flex-start' }}>
        {head.map((_, j) => <Txt key={j} variant="bodyStrong" onLayout={e => {
          const size = Math.ceil(e.nativeEvent.layout.width) + 2 * space.xs;
          setColumns(old => {
            if (old[j] === size) return old;
            const next = [...old];
            next[j] = size;
            return next;
          });
        }}>{rows.map(row => row[j]).join('\n')}</Txt>)}
      </View>
    </View>
    {grid ? rows.map((row, i) => <View key={i} style={{ flexDirection: 'row', backgroundColor: i ? colors.surface : colors.surfaceMuted,
      borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
      {row.map((value, j) => <Txt key={j} variant={i ? 'body' : 'smallStrong'}
        style={[styles.cell, { width: columns[j] }]}>{value}</Txt>)}
    </View>) : <View style={styles.stack}>
      {body.map(([title, ...values], i) => <View key={i} style={{ gap: space.sm }}>
        {i ? <Divider /> : null}
        <Txt variant="bodyStrong" accessibilityRole="header">{title}</Txt>
        {values.map((value, j) => <View key={j} style={[styles.row, { alignItems: 'flex-start' }]}>
          <Txt variant="smallStrong" tone="muted" style={{ width: '34%' }}>{head[j + 1]}</Txt>
          <Txt style={styles.flex}>{value}</Txt>
        </View>)}
      </View>)}
    </View>}
  </View>;
}

type Tracking = { group?: string; checked: string[]; half: number; onCheck: (id: string) => void };
function StepRow({ step, number, tracking }: { step: Step; number: number; tracking?: Tracking }) {
  const { colors } = useTheme();
  const id = mark(tracking?.half ?? 0, step);
  const done = !!tracking?.checked.includes(id);
  const content = <>
    {tracking && <CheckMark checked={done} size={24} />}
    <Txt variant="bodyStrong" tone="muted" tabular>{number}.</Txt>
    <Txt variant="taskTitle" tone={done ? 'muted' : 'default'} style={styles.flex}>{step.text}</Txt>
  </>;
  if (!tracking) return <View style={[styles.row, styles.step]}>{content}</View>;
  return <Pressable accessibilityRole="checkbox" accessibilityLabel={(tracking.group ? tracking.group + ' ' : '') + number + '. ' + step.text}
    accessibilityState={{ checked: done }} onPress={() => tracking.onCheck(id)}
    style={({ pressed }) => [styles.row, styles.step, pressed && { backgroundColor: colors.surfaceMuted }]}>
    {content}
  </Pressable>;
}

function Blocks({ blocks, tracking }: { blocks: Block[]; tracking?: Tracking }) {
  let n = 0;
  return <View style={styles.stack}>{blocks.map((block, i) => {
    if ('paragraph' in block) return <Txt key={i}>{block.paragraph}</Txt>;
    if ('table' in block) return <Table key={i} rows={block.table} />;
    if ('bullets' in block) return <View key={i} style={{ gap: space.xs }}>
      {block.bullets.map((line, j) => <View key={j} style={[styles.row, { alignItems: 'flex-start' }]}>
        <Txt tone="muted">•</Txt><Txt style={styles.flex}>{line}</Txt>
      </View>)}
    </View>;
    return <View key={i}>{block.steps.map((step, j) => <View key={step.id}>
      {j ? <Divider inset={36} /> : null}
      <StepRow step={step} number={++n} tracking={tracking} />
    </View>)}</View>;
  })}</View>;
}

export function Fold({ title, children, initial = false }: { title: string; children: ReactNode; initial?: boolean }) {
  const [open, set] = useState(initial);
  const { colors } = useTheme();
  return <Card style={{ paddingVertical: space.xs }}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={title}
      style={[styles.row, styles.target]} onPress={() => set(!open)}>
      <Txt variant="bodyStrong" style={styles.flex}>{title}</Txt>
      <Icon name={open ? 'chevron-up' : 'chevron-down'} color={colors.textMuted} size={18} />
    </Pressable>
    {open && <View style={[styles.stack, { paddingBottom: space.md }]}>{children}</View>}
  </Card>;
}

function Reference({ section }: { section: Section }) {
  return <Fold title={section.title}>
    {section.subtitle ? <Txt tone="muted">{section.subtitle}</Txt> : null}
    <Blocks blocks={section.blocks} />
  </Fold>;
}

type PickDay = (day: number, half: number) => void;
export function Week({ doc, today, pick }: { doc: Routine; today: number; pick: PickDay }) {
  const { colors } = useTheme();
  return <Card style={{ paddingHorizontal: space.sm }}>
    <View style={[styles.row, styles.day]}>
      <View style={{ width: 48 }} />
      {times.map(t => <Txt key={t} style={styles.flex} variant="smallStrong" tone="muted">{t}</Txt>)}
    </View>
    {doc.week.map((pair, i) => <View key={i} style={[styles.row, styles.day, i === today && { backgroundColor: colors.accentSoft }]}>
      <View style={{ width: 48 }}>
        <Txt variant="bodyStrong" tone={i === today ? 'accent' : 'default'}>{days[i]}</Txt>
        {i === today && <Txt variant="caption" tone="accent">오늘</Txt>}
      </View>
      {pair.map((id, j) => <Pressable key={j} style={[styles.flex, styles.target]} accessibilityRole="button"
        accessibilityLabel={days[i] + '요일 ' + times[j]} onPress={() => pick(i, j)}>
        <Txt variant="smallStrong">{doc.routines.find(s => s.id === id)?.title}</Txt>
      </Pressable>)}
    </View>)}
  </Card>;
}

export function Reader({ doc, checks, today, day, half, pick, toggle }: {
  doc: Routine; checks: Checks; today: number; day: number; half: number; pick: PickDay; toggle: (id?: string) => void;
}) {
  const active = today === day;
  const { routine, extra, groups, steps } = plan(doc, day, half, active && checks.exercise);
  const tracking = active ? { checked: checks.checked, half, onCheck: toggle } : undefined;
  const count = steps.filter(s => checks.checked.includes(mark(half, s))).length;
  const exercise = doc.exercise;
  return <>
    <Segmented options={[{ value: '0', label: '아침', icon: 'sun' }, { value: '1', label: '저녁', icon: 'moon' }]}
      value={String(half)} onChange={v => pick(day, Number(v))} />
    <Card style={styles.stack}>
      <View style={styles.row}>
        <Txt variant="heading" style={styles.flex}>{routine.title}</Txt>
        {active && <Txt tone="accent" variant="bodyStrong" tabular>{count} / {steps.length}</Txt>}
      </View>
      {routine.subtitle ? <Txt tone="muted">{routine.subtitle}</Txt> : null}
      {active && <ProgressBar value={count / steps.length} height={4} />}
      {active && !half && exercise && <View style={[styles.row, styles.target]}>
        <Pressable accessibilityRole="button" accessibilityLabel="오늘 운동 전환" style={[styles.target, styles.flex]} onPress={() => toggle()}>
          <Txt variant="bodyStrong">오늘 운동</Txt>
        </Pressable>
        <AppSwitch value={checks.exercise} label="오늘 운동" onValueChange={() => toggle()} />
      </View>}
      {extra && <>
        <Txt variant="bodyStrong">{extra.title}</Txt>
        {extra.subtitle ? <Txt tone="muted">{extra.subtitle}</Txt> : null}
      </>}
      {groups.map(({ label, blocks }, i) => <Fragment key={label}>
        {i > 0 && <Divider />}
        {label ? <Txt variant="smallStrong" tone="accent">{label}</Txt> : null}
        <Blocks blocks={blocks} tracking={tracking && { ...tracking, group: label }} />
      </Fragment>)}
    </Card>
    {exercise && !extra && <Fold title={exercise.title}>
      {exercise.subtitle ? <Txt tone="muted">{exercise.subtitle}</Txt> : null}
      <Txt variant="smallStrong" tone="muted">운동 전</Txt><Blocks blocks={exercise.before} />
      <Txt variant="smallStrong" tone="muted">운동 후</Txt><Blocks blocks={exercise.after} />
    </Fold>}
    {doc.alternative && <Reference section={doc.alternative} />}
    <Card style={styles.stack}>
      <Txt variant="heading">{doc.title}</Txt>
      {doc.subtitle ? <Txt tone="muted">{doc.subtitle}</Txt> : null}
      {doc.intro && <Blocks blocks={doc.intro} />}
    </Card>
    {doc.references?.map(s => <Reference key={s.id} section={s} />)}
    {doc.closing ? <Txt tone="muted" style={{ padding: space.sm }}>{doc.closing}</Txt> : null}
  </>;
}
