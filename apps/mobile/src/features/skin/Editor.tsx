import { type ReactNode, useEffect, useState } from 'react';
import { BackHandler, ScrollView, TextInput, View } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { Button, Card, Divider, Header, IconButton, Row, Sheet, Txt } from '@/components/ui';
import { useScreenFocused } from '@/features/keyboard';
import { same } from '@/features/sync/records';
import { accessSkin } from '@/features/sync/storage';
import { uuid } from '@/lib/ids';
import { CARD_GAP, CARD_INSET, radius, space, type, useTheme } from '@/theme';

import { days, Fold, styles, times } from './Reader';
import { type Block, fileOf, InvalidRoutine, maxTableColumns, parseRoutine, type Routine, save, type Section } from './state';

const step = () => ({ id: uuid(), text: '' });
const section = (): Section => ({ id: uuid(), title: '', blocks: [{ steps: [step()] }] });
function blank(): Routine {
  const am = section(), pm = section();
  return { title: '', routines: [am, pm], week: days.map(() => [am.id, pm.id]) };
}

function Field({ label, value, change }: { label: string; value?: string; change: (v: string) => void }) {
  const { colors } = useTheme();
  return <TextInput accessibilityLabel={label} placeholder={label} placeholderTextColor={colors.textFaint}
    multiline scrollEnabled={false} value={value ?? ''} onChangeText={change}
    style={[type.body, { color: colors.text, padding: space.md, backgroundColor: colors.surfaceMuted,
      borderRadius: radius.md, minHeight: 48, textAlignVertical: 'top' }]} />;
}

function Remove({ name, remove, message }: { name: string; remove: () => void; message?: string }) {
  const [ask, set] = useState(false);
  const { colors } = useTheme();
  return <>
    <IconButton name="trash-2" size={18} color={colors.danger} label={name + ' 삭제'} onPress={() => set(true)} />
    {ask && <ConfirmSheet visible message={message} title={name + ' 삭제할까요?'} onClose={() => set(false)} onConfirm={remove} />}
  </>;
}

function List<T>({ items, name, set, children, minimum = 0 }: {
  items: T[]; name: string; set: (next: T[]) => void; minimum?: number;
  children: (item: T, update: (next: T) => void, index: number) => ReactNode;
}) {
  return items.map((item, i) => {
    function move(delta: number) {
      const next = [...items];
      next.splice(i, 1);
      next.splice(i + delta, 0, item);
      set(next);
    }
    const label = name + ' ' + (i + 1);
    return <View key={i} style={{ gap: space.xs }}>
      <View style={styles.row}>
        <Txt variant="smallStrong" tone="muted" style={styles.flex}>{label}</Txt>
        {i > 0 && <IconButton name="arrow-up" size={18} label={label + ' 위로'} onPress={() => move(-1)} />}
        {i < items.length - 1 && <IconButton name="arrow-down" size={18} label={label + ' 아래로'} onPress={() => move(1)} />}
        {items.length > minimum && <Remove name={label} remove={() => set(items.filter((_, j) => j !== i))} />}
      </View>
      {children(item, v => set(items.map((a, j) => i === j ? v : a)), i)}
    </View>;
  });
}

function TableEditor({ rows, set }: { rows: string[][]; set: (rows: string[][]) => void }) {
  const width = rows[0].length;
  return <>
    <List items={rows} name="행" set={set} minimum={2}>{(row, change, i) => row.map((value, j) =>
      <Field key={j} label={i ? (i + 1) + '행 ' + (j + 1) + '열' : '열 제목 ' + (j + 1)} value={value}
        change={v => change(row.map((cell, k) => j === k ? v : cell))} />)}</List>
    <View style={styles.wrap}>
      <Button label="행 추가" kind="secondary" onPress={() => set([...rows, rows[0].map(() => '')])} />
      {width < maxTableColumns && <Button label="열 추가" kind="secondary" onPress={() => set(rows.map(row => [...row, '']))} />}
      {width > 2 && <Remove name="마지막 열" remove={() => set(rows.map(r => r.slice(0, -1)))} />}
    </View>
  </>;
}

function BlocksEditor({ blocks, set }: { blocks: Block[]; set: (next: Block[]) => void }) {
  const add = (block: Block) => set([...blocks, block]);
  return <>
    <List items={blocks} name="블록" set={set}>{(b, update) => {
      if ('paragraph' in b) return <Field label="문단" value={b.paragraph} change={paragraph => update({ paragraph })} />;
      if ('table' in b) return <TableEditor rows={b.table} set={table => update({ table })} />;
      if ('bullets' in b) return <>
        <List name="항목" minimum={1} items={b.bullets} set={bullets => update({ bullets })}>{(v, change, i) =>
          <Field label={'항목 ' + (i + 1)} value={v} change={change} />}</List>
        <Button label="항목 추가" kind="secondary" onPress={() => update({ bullets: [...b.bullets, ''] })} />
      </>;
      return <>
        <List name="단계" minimum={1} items={b.steps} set={steps => update({ steps })}>{(v, change, i) =>
          <Field label={'단계 ' + (i + 1)} value={v.text} change={text => change({ ...v, text })} />}</List>
        <Button label="단계 추가" kind="secondary" icon="plus" onPress={() => update({ steps: [...b.steps, step()] })} />
      </>;
    }}</List>
    <Divider />
    <Txt variant="smallStrong" tone="muted">블록 추가</Txt>
    <View style={styles.wrap}>
      <Button kind="secondary" label="문단" onPress={() => add({ paragraph: '' })} />
      <Button kind="secondary" label="목록" onPress={() => add({ bullets: [''] })} />
      <Button kind="secondary" label="단계" onPress={() => add({ steps: [step()] })} />
      <Button kind="secondary" label="표" onPress={() => add({ table: [['', ''], ['', '']] })} />
    </View>
  </>;
}

function Heading({ value, patch, label }: {
  value: { title: string; subtitle?: string }; patch: (part: { title?: string; subtitle?: string }) => void; label: string;
}) {
  return <>
    <Field label={label + ' 제목'} value={value.title} change={title => patch({ title })} />
    <Field label="부제 (선택)" value={value.subtitle} change={subtitle => patch({ subtitle })} />
  </>;
}

type Patch = (v: Partial<Routine>) => void;
function WeekEditor({ doc, patch }: { doc: Routine; patch: Patch }) {
  const [slot, set] = useState<[number, number]>();
  const label = (id: string) => doc.routines.find(s => s.id === id)?.title || '루틴 ' + (doc.routines.findIndex(s => s.id === id) + 1);
  return <Fold title="일주일">
    {doc.week.map((pair, i) => <View key={i}>
      <Txt variant="bodyStrong">{days[i]}요일</Txt>
      {pair.map((id, j) => <Row key={j} label={times[j]} detail={label(id)} labelA11y={days[i] + '요일 ' + times[j]}
        onPress={() => set([i, j])} />)}
    </View>)}
    {slot && <Sheet visible title={days[slot[0]] + '요일 ' + times[slot[1]]} onClose={() => set(undefined)}>
      <ScrollView>{doc.routines.map(s => <Row key={s.id} label={label(s.id)} radioChecked={s.id === doc.week[slot[0]][slot[1]]}
        onPress={() => {
          const week = [...doc.week];
          week[slot[0]] = [...week[slot[0]]];
          week[slot[0]][slot[1]] = s.id;
          patch({ week });
          set(undefined);
        }} />)}</ScrollView>
    </Sheet>}
  </Fold>;
}

function SectionEditor({ value, label, set, remove, message, initial }: {
  value: Section; label: string; set: (v: Section) => void; remove?: () => void; message?: string; initial?: boolean;
}) {
  return <Fold title={value.title || label} initial={initial}>
    <Heading value={value} label={label} patch={part => set({ ...value, ...part })} />
    <BlocksEditor blocks={value.blocks} set={blocks => set({ ...value, blocks })} />
    {remove && <View style={styles.row}><Txt style={styles.flex} tone="muted">{label} 삭제</Txt>
      <Remove name={label} remove={remove} message={message} /></View>}
  </Fold>;
}

export function Editor({ owner, initial, base, close, saved }: {
  owner: string; initial?: Routine; base?: Routine; close: () => void; saved: (conflict: boolean) => void;
}) {
  const [doc, set] = useState(initial ?? blank);
  const [busy, wait] = useState(false);
  const [error, report] = useState('');
  const [ask, confirm] = useState(false);
  const focused = useScreenFocused();
  useEffect(() => {
    if (!focused) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { if (!busy) confirm(true); return true; });
    return () => sub.remove();
  }, [focused, busy]);
  const patch: Patch = part => { report(''); set({ ...doc, ...part }); };
  const exercise = doc.exercise;
  const refs = doc.references ?? [];
  async function submit() {
    if (busy) return;
    wait(true);
    try {
      const draft = parseRoutine(doc);
      const book = await accessSkin(owner, b => save(b, base, draft));
      saved(!same(fileOf(book)?.document, draft));
    } catch (e) {
      if (e instanceof InvalidRoutine) {
        const index = /^(routines|references)\[(\d+)\]/.exec(e.message);
        const name = index ? (index[1] === 'routines' ? '루틴 ' : '참고 ') + (Number(index[2]) + 1)
          : e.message.startsWith('exercise') ? '운동 루틴' : e.message.startsWith('alternative') ? '다른 순서'
          : e.message.startsWith('intro') ? '시작 글' : '전체';
        report(e.message.includes('exceeds') || e.message.includes('–100') ? name + ' 분량을 줄여 주세요.'
          : name + '의 제목과 빈칸, 단계 구성을 확인해 주세요.');
      } else report('저장하지 못했어요. 다시 시도해 주세요.');
      wait(false);
    }
  }
  return <>
    <Header title="편집" left={<IconButton name="x" label="닫기" onPress={() => { if (!busy) confirm(true); }} />}
      right={<Button label="저장" kind="ghost" onPress={submit} loading={busy} />} />
    {error ? <Txt accessibilityRole="alert" tone="danger" style={{ padding: space.sm }}>{error}</Txt> : null}
    <ScreenKeyboardAvoid>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: CARD_INSET, gap: CARD_GAP }}>
        <Card style={styles.stack}>
          <Heading value={doc} label="전체" patch={patch} />
        </Card>
        <Fold title="시작 글"><BlocksEditor blocks={doc.intro ?? []} set={v => patch({ intro: v.length ? v : undefined })} /></Fold>
        <WeekEditor doc={doc} patch={patch} />
        {doc.routines.map((s, i) => <SectionEditor key={s.id} value={s} label={'루틴 ' + (i + 1)} initial={!i}
          set={v => patch({ routines: doc.routines.map(a => a === s ? v : a) })}
          message={doc.week.some(pair => pair.includes(s.id)) ? '이 루틴이 있는 시간은 남은 첫 루틴으로 바뀌어요.' : undefined}
          remove={doc.routines.length > 1 ? () => {
            const routines = doc.routines.filter(a => a !== s);
            const keep = (id: string) => id === s.id ? routines[0].id : id;
            patch({ routines, week: doc.week.map(([a, b]) => [keep(a), keep(b)]) });
          } : undefined} />)}
        <Button label="루틴 추가" kind="secondary" icon="plus" onPress={() => patch({ routines: [...doc.routines, section()] })} />
        {exercise ? <Fold title={exercise.title || '운동하는 날'}>
          <Heading label="운동" value={exercise} patch={part => patch({ exercise: { ...exercise, ...part } })} />
          <Txt variant="bodyStrong">운동 전</Txt>
          <BlocksEditor blocks={exercise.before} set={before => patch({ exercise: { ...exercise, before } })} />
          <Txt variant="bodyStrong">운동 후</Txt>
          <BlocksEditor blocks={exercise.after} set={after => patch({ exercise: { ...exercise, after } })} />
          <Remove name="운동 루틴" remove={() => patch({ exercise: undefined })} />
        </Fold> : <Button label="운동 루틴 추가" kind="secondary" onPress={() =>
          patch({ exercise: { title: '', before: [{ steps: [step()] }], after: [{ steps: [step()] }] } })} />}
        {doc.alternative ? <SectionEditor label="다른 순서" value={doc.alternative} set={alternative => patch({ alternative })}
          remove={() => patch({ alternative: undefined })} /> : <Button label="다른 순서 추가" kind="secondary"
          onPress={() => patch({ alternative: { ...section(), blocks: [{ table: [['', '', ''], ['', '', '']] }] } })} />}
        {refs.map((s, i) => <SectionEditor key={s.id} label={'참고 ' + (i + 1)} value={s}
          set={v => patch({ references: refs.map(a => a === s ? v : a) })}
          remove={() => patch({ references: refs.filter(a => a !== s) })} />)}
        <Button label="참고 추가" kind="secondary" onPress={() => patch({ references: [...refs, { ...section(), blocks: [{ paragraph: '' }] }] })} />
        <Card><Field label="마무리 글 (선택)" value={doc.closing} change={closing => patch({ closing })} /></Card>
      </ScrollView>
    </ScreenKeyboardAvoid>
    {ask && <ConfirmSheet visible title="편집을 그만둘까요?" message="저장하지 않은 내용은 사라져요." confirmLabel="그만두기"
      onConfirm={close} onClose={() => confirm(false)} />}
  </>;
}
