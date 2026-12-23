import { type ReactNode, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { CheckMark } from '@/components/Checkbox';
import { AppSwitch, Card, Divider, Icon, Txt } from '@/components/ui';
import { radius, space, useTheme } from '@/theme';

import * as copy from './copy';
import { products } from './products';
import { type Block, type Checks, mark, plan, type Routine, type Section, type Step } from './state';

export const days = copy.SKIN_DAYS;
export const times = copy.SKIN_TIMES;
export const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  stack: { gap: space.md },
  flex: { flex: 1, minWidth: 0 },
  target: { minHeight: 48, justifyContent: 'center' },
  step: { minHeight: 44, paddingVertical: space.xs, gap: space.sm },
  all: { minHeight: 44, paddingLeft: space.sm },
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

type CalendarProps = {
  doc: Routine; today: number; order: number[]; pick: (day: number) => void; checks: Checks;
};

export function Week({ doc, today, order, pick, checks }: CalendarProps) {
  const { colors } = useTheme();
  return <Card style={{ paddingHorizontal: space.sm }}>
    <View style={[styles.row, styles.day]}>
      <View style={{ width: 36 }} />
      {times.map(t => <Txt key={t} style={styles.flex} variant="smallStrong" tone="muted">{t}</Txt>)}
    </View>
    {order.map(i => <Pressable key={i} accessibilityRole="button" onPress={() => pick(i)}
      style={[styles.row, styles.target, styles.day, i === today && { backgroundColor: colors.accentSoft }]}>
      <Txt variant="bodyStrong" style={{ width: 36 }} tone={i === today ? 'accent' : 'default'}>{days[i]}</Txt>
      {times.map((t, half) => <Txt key={half} style={styles.flex} variant="small">
        {products(doc, i, half, i === today && checks.exercise).flatMap(g => g.steps.map(s => s.text)).join('\n')}
      </Txt>)}
    </Pressable>)}
  </Card>;
}

export function DayPicker({ order, today, day, pick }: Pick<CalendarProps, 'order' | 'today' | 'pick'> & { day: number }) {
  const { colors } = useTheme();
  return <View accessibilityRole="tablist" style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
    {order.map(i => <Pressable key={i} accessibilityRole="tab" accessibilityState={{ selected: day === i }}
      accessibilityLabel={(today === i ? copy.TODAY + ' ' : '') + days[i] + copy.WEEKDAY_SUFFIX}
      style={[styles.flex, styles.target, { minWidth: 40, alignItems: 'center', borderRadius: radius.md },
        day === i && { backgroundColor: colors.accentSoft }]} onPress={() => pick(i)}>
      <Txt variant="bodyStrong" tone={day === i || today === i ? 'accent' : 'muted'}>{days[i]}</Txt>
    </Pressable>)}
  </View>;
}

export function Reader({ doc, checks, today, day, half, detailed, toggle, toggleAll }: {
  doc: Routine; checks: Checks; today: number; day: number; half: number; detailed: boolean; toggle: (id?: string) => void;
  toggleAll: (half: number, steps: string[]) => void;
}) {
  const active = today === day;
  const { colors } = useTheme();
  const exercise = doc.exercise;
  return <>
    {active && exercise && <View style={[styles.row, styles.target]}>
      <Pressable style={[styles.target, styles.flex]} accessibilityRole="button" accessibilityLabel={copy.TOGGLE_EXERCISE} onPress={() => toggle()}>
        <Txt variant="bodyStrong">{copy.EXERCISE}</Txt>
      </Pressable>
      <AppSwitch value={checks.exercise} label={copy.EXERCISE} onValueChange={() => toggle()} />
    </View>}
    {times.map((time, period) => {
      const exercising = active && checks.exercise;
      const full = detailed ? plan(doc, day, period, exercising) : undefined;
      const shown = full?.groups ?? products(doc, day, period, exercising)
        .map(({ label, steps }) => ({ label, blocks: [{ steps }] }));
      const current = active && period === half;
      const all = active ? plan(doc, day, period, exercising).steps.map(step => mark(period, step)) : [];
      const allDone = all.every(id => checks.checked.includes(id));
      return <Card key={period} style={{ gap: space.xs, paddingVertical: space.sm }}>
        <View style={[styles.row, { paddingVertical: space.xs }]}>
          <Icon name={period ? 'moon' : 'sun'} size={18} color={current ? colors.accentText : colors.textMuted} />
          <Txt accessibilityRole="header" variant="heading" tone={current ? 'accent' : 'default'} style={styles.flex}>{time}</Txt>
          {all.length > 1 ? <Pressable accessibilityRole="checkbox" accessibilityLabel={time + ' ' + copy.ALL_DONE}
            accessibilityState={{ checked: allDone }} onPress={() => toggleAll(period, all)}
            style={({ pressed }) => [styles.row, styles.all, pressed && { opacity: 0.6 }]}>
            <Txt variant="smallStrong" tone="muted">{copy.ALL_DONE}</Txt>
            <CheckMark checked={allDone} size={24} />
          </Pressable> : null}
        </View>
        {full && <>
          <Txt variant="bodyStrong">{full.routine.title}</Txt>
          {full.routine.subtitle ? <Txt tone="muted">{full.routine.subtitle}</Txt> : null}
          {full.extra && <Txt variant="bodyStrong">{full.extra.title}</Txt>}
          {full.extra?.subtitle ? <Txt tone="muted">{full.extra.subtitle}</Txt> : null}
        </>}
        {shown.map(({ label, blocks }) => <View key={label} style={{ gap: space.xs }}>
          {label ? <Txt variant="smallStrong" tone="accent">{label}</Txt> : null}
          <Blocks blocks={blocks} tracking={active ? { checked: checks.checked, half: period, group: label || time, onCheck: toggle } : undefined} />
        </View>)}
      </Card>;
    })}
    {detailed && <>
      {exercise && !(active && checks.exercise) && <Fold title={exercise.title}>
        {exercise.subtitle ? <Txt tone="muted">{exercise.subtitle}</Txt> : null}
        <Txt variant="smallStrong" tone="muted">{copy.BEFORE_EXERCISE}</Txt><Blocks blocks={exercise.before} />
        <Txt variant="smallStrong" tone="muted">{copy.AFTER_EXERCISE}</Txt><Blocks blocks={exercise.after} />
      </Fold>}
      {doc.alternative && <Reference section={doc.alternative} />}
      <Card style={styles.stack}>
        <Txt variant="heading">{doc.title}</Txt>
        {doc.subtitle ? <Txt tone="muted">{doc.subtitle}</Txt> : null}
        {doc.intro && <Blocks blocks={doc.intro} />}
      </Card>
      {doc.references?.map(s => <Reference key={s.id} section={s} />)}
      {doc.closing ? <Txt tone="muted" style={{ padding: space.sm }}>{doc.closing}</Txt> : null}
    </>}
  </>;
}
