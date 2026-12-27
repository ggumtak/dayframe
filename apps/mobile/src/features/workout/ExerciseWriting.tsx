import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Keyboard, Platform, Pressable, ScrollView, StyleSheet, TextInput, type TextInputInstance, View, type ViewInstance } from 'react-native';

import { Button, Card, Divider, Icon, Txt } from '@/components/ui';
import { useSubmitShortcut } from '@/features/keyboard';
import { CARD_INSET, radius, space, type, useTheme } from '@/theme';
import { memoLimit, tipLimit } from '../../../../../packages/shared/workout';
import type { Tip } from '../../../../../packages/shared/workoutWriting';

import { Action, Link, Panel, styles, useNewest } from './Controls';
import { type MemoBuffer, writingInput, type WritingJournal } from './memoDraft';
import { longText, type NoteLine, noteLines, noteRows } from './notes';
import type { MemoLine, RecentSession } from './previous';

function recentDate(start: number) {
  const d = new Date(start);
  return (d.getFullYear() === new Date().getFullYear() ? '' : d.getFullYear() + '년 ') + (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
}

export function RecentRecords({ rows, scale }: { rows: RecentSession[]; scale: number }) {
  const { colors } = useTheme();
  const size = { fontSize: Math.min(14, 18 / scale), lineHeight: Math.min(20, 25 / scale) };
  return <ScrollView nestedScrollEnabled persistentScrollbar keyboardShouldPersistTaps="handled"
    style={{ maxHeight: scale > 1.3 ? 202 : 174, backgroundColor: colors.surfaceMuted, borderRadius: radius.md, marginBottom: 6 }}
    contentContainerStyle={{ paddingHorizontal: space.sm }}>
    {rows.map(({ id, start, routine, fallback, parts }, i) => <View key={id}>
      {i > 0 && <Divider />}
      <View style={{ paddingVertical: 5 }}>
        <View style={[styles.row, { alignItems: 'flex-start', gap: space.sm }]}>
          <Txt variant="smallStrong" tone="muted" tabular style={size}
            accessibilityLabel={recentDate(start) + ', ' + routine}>{recentDate(start)}</Txt>
          <View style={styles.fill}>
            {parts.map(({ sets }, k) => <Txt key={k} variant="smallStrong" tabular style={size}>
              {sets.map(([kg, reps, , done]) => done ? (kg || '맨몸') + '×' + (reps || '–') : '–').join(' · ')}
            </Txt>)}
          </View>
        </View>
        {fallback && <Txt variant="small" tone="muted" numberOfLines={1} style={size}>다른 루틴 · {routine}</Txt>}
        {parts.map(({ memo }, k) => memo && <Txt key={k} variant="small" tone="muted" numberOfLines={1} style={size}>{memo}</Txt>)}
      </View>
    </View>)}
  </ScrollView>;
}

// The field already draws the theme's focus ring around its full tap target.
const inputStyle = Platform.select({ web: { outlineStyle: 'none' } as object, default: {} });

export type Writing = {
  buffer: MemoBuffer;
  attach(input: TextInputInstance | null): void;
  begin(): void;
  reveal(): void;
  records(node: ViewInstance): void;
  flush(): void;
};

const noteLimit = 6, lineLimit = 2;

/** The name of a text that is folded away, with the arrow that says a press opens it. */
export function FoldLine({ name, open, scale = 1 }: { name: string; open: boolean; scale?: number }) {
  const { colors } = useTheme();
  return <View style={styles.line}>
    <Txt variant="smallStrong" tone="muted" style={[styles.fill, { fontSize: Math.min(13, 19 / scale), lineHeight: Math.min(18, 26 / scale) }]}>{name}</Txt>
    <Icon name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textMuted} />
  </View>;
}

// The routine's note is what to do today, so an open card shows it whole. Only a very long one waits behind a press.
// While resting any long text is just its name, so the timer and the sets stand alone.
export function ExerciseInfo({ note, tip, last, scale, width, rest }: {
  note: string; tip?: string; last?: string; scale: number; width: number;
  /** The rest that is on. Text opened in it folds again with the next one. */
  rest?: string;
}) {
  const { colors } = useTheme();
  const [unfolded, unfold] = useState(false);
  const [opened, open] = useState<string>();
  const size = { fontSize: Math.min(14, 19 / scale), lineHeight: Math.min(20, 26 / scale) };
  const lines = useMemo(() => noteLines(note), [note]);
  const extra: { icon: 'zap' | 'rotate-ccw'; text: string }[] = [];
  if (tip) extra.push({ icon: 'zap', text: '팁: ' + tip });
  if (last) extra.push({ icon: 'rotate-ccw', text: '지난번: ' + last });
  if (!lines.length && !extra.length) return null;
  const rows = (list: NoteLine[]) => noteRows(list, width, size.fontSize * scale);
  // Text is shortened only together with the press that opens it.
  const resting = !!rest && longText([...lines, ...extra], width, size.fontSize * scale);
  const cut = resting || rows(lines) > noteLimit || extra.some(line => rows([line]) > lineLimit);
  const expanded = resting ? opened === rest : unfolded;
  const toggle = () => resting ? open(expanded ? undefined : rest) : unfold(!unfolded);
  const title = lines.length ? '루틴 메모' : tip ? '팁' : '지난번 메모';
  const shown = lines.map((line, i) => ({ line, left: expanded || !cut ? undefined : noteLimit - rows(lines.slice(0, i)) }))
    .filter(({ left }) => left === undefined || left > 0);
  const names = [lines.length && '루틴 메모', tip && '팁', last && '지난번 메모'].filter(Boolean).join(' · ');
  if (resting && !expanded) return <Pressable accessibilityRole="button" accessibilityLabel={title + ' 펼치기'} accessibilityState={{ expanded }}
    accessibilityValue={{ text: names }} onPress={toggle} style={{ paddingHorizontal: 4 }}><FoldLine name={names} open={false} scale={scale} /></Pressable>;
  const content = <>
    <View style={[styles.fill, { gap: 2 }]}>
      {shown.map(({ line, left }, i) => <View key={i} style={[styles.row, { alignItems: 'flex-start', gap: 6 }]}>
        {line.week && <Txt variant="smallStrong" tone="muted" tabular style={[size, { flexShrink: 0, maxWidth: '50%' }]}>{line.week}</Txt>}
        <Txt variant="small" tabular style={[styles.fill, size]} numberOfLines={left}>{line.text}</Txt>
      </View>)}
      {extra.map(line => <View key={line.icon} style={[styles.row, { alignItems: 'flex-start', gap: 6 }]}>
        <View style={{ paddingTop: 3 }}><Icon name={line.icon} size={14} color={colors.textMuted} /></View>
        <Txt variant="small" tone="muted" style={[styles.fill, size]} numberOfLines={cut && !expanded ? lineLimit : undefined}>{line.text}</Txt>
      </View>)}
    </View>
    {cut && <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textMuted} />}
  </>;
  const style = [styles.row, { paddingHorizontal: 4, paddingBottom: 6 }];
  return cut ? <Pressable accessibilityRole="button" accessibilityLabel={title + (expanded ? ' 접기' : ' 펼치기')}
    accessibilityValue={{ text: [note, ...extra.map(line => line.text)].filter(Boolean).join('\n') }} accessibilityState={{ expanded }}
    onPress={toggle} style={[style, { alignItems: 'flex-end', minHeight: 48 }]}>{content}</Pressable>
    : <View style={style}>{content}</View>;
}

// The caret and composition belong to this field. Typing never sets state
// on Editor, its FlatList or the siblings containing set inputs.
export const MemoField = memo(function MemoField({ id, name, initial, writing: { buffer, begin, attach, reveal, flush }, folded, started, scale }: {
  id: string; name: string; initial?: string; writing: Writing; scale: number;
  /** A folded card has the line once a set is done, as that is when there is something to write. */
  folded?: boolean; started?: boolean;
}) {
  const { colors } = useTheme();
  const [editing, edit] = useState(false);
  const [text, setText] = useState(() => buffer.read(id) ?? initial ?? '');
  const label = name + ' 한 줄 메모';
  if (!editing && folded && !started && !text.trim()) return null;
  if (!editing) return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityValue={text.trim() ? { text } : undefined}
    onPointerDown={e => { if (Platform.OS === 'web') e.preventDefault(); }}
    onPress={() => { begin(); edit(true); }}
    style={({ pressed }) => [styles.line, sheet.field, { backgroundColor: pressed ? colors.surfaceMuted : 'transparent' }]}>
    <Icon name="edit-3" size={15} color={colors.textMuted} />
    <Txt key={scale} numberOfLines={folded ? 1 : 2} variant="small" tone={text.trim() ? 'default' : 'muted'} style={[styles.fill, sheet.line,
      { fontSize: Math.min(14, 19 / scale), lineHeight: Math.min(21, 26 / scale) }]}>{text.trim() || '한 줄 메모'}</Txt>
  </Pressable>;
  return <View style={[styles.line, sheet.field, { backgroundColor: colors.surfaceMuted, paddingRight: 0, borderWidth: 1, borderColor: colors.accent }]}>
    <TextInput ref={attach} accessibilityLabel={label} autoFocus value={text} maxLength={memoLimit}
      placeholder="한 줄 메모" placeholderTextColor={colors.textMuted} returnKeyType="done" submitBehavior="blurAndSubmit"
      onFocus={reveal} onBlur={() => { buffer.commit(); edit(false); }}
      onChangeText={raw => {
        const value = writingInput(raw, 'memo');
        setText(value);
        buffer.update(id, value, flush);
      }}
      style={[styles.fill, type.body, inputStyle,
        { color: colors.text, paddingHorizontal: 4, paddingVertical: 7, minHeight: 46 }]} />
    {text.length >= memoLimit - 20 && <Txt variant="small" tone="muted" tabular>{memoLimit - text.length}</Txt>}
    <Action icon="check" label="메모 입력 완료" run={Keyboard.dismiss} />
  </View>;
});

export function MemoHistory({ name, lines, close }: { name: string; lines?: MemoLine[]; close(): void }) {
  return <View style={styles.fill}>
    <View style={[styles.line, { paddingHorizontal: CARD_INSET }]}>
      <Txt variant="heading" accessibilityRole="header" style={styles.fill}>지난 메모</Txt>
      <Action label="닫기" icon="x" run={close} />
    </View>
    <FlatList data={lines ?? []} initialNumToRender={8} maxToRenderPerBatch={8} windowSize={5}
      keyExtractor={line => line.id} contentContainerStyle={styles.pad}
      ListHeaderComponent={<View style={styles.stack}>
        <Txt variant="section">{name}</Txt>
        <Txt variant="small" tone="muted">최근 운동 100건 기준</Txt>
      </View>}
      ListEmptyComponent={<Card><Txt tone="muted">아직 남긴 메모가 없어요.</Txt></Card>}
      renderItem={({ item }) => <Card style={styles.stack}>
        <Txt variant="smallStrong" tone="muted" tabular>{recentDate(item.start)}</Txt>
        <Txt>{item.text}</Txt>
      </Card>} />
  </View>;
}

export type SaveTip = (name: string, text: string, before: Tip[]) => Promise<void>;

export function TipEditor({ name, tips = [], journal, save, close }: {
  name: string; tips?: Tip[]; journal: WritingJournal; save: SaveTip; close(): void;
}) {
  const { colors } = useTheme();
  const [before, compare] = useState(tips);
  const [text, setText, textNow] = useNewest(before[0]?.text ?? '');
  const [resumed, resume] = useState(false);
  const [saving, lock, savingNow] = useNewest(false);
  const [failed, fail] = useState(false);
  const [focused, focus] = useState(false);
  const input = useRef<TextInputInstance>(null);
  const mounted = useRef(false);
  const changed = useRef(false);
  const newer = tips.length !== before.length || tips.some((v, i) => v.text !== before[i].text || v.name !== before[i].name);
  useEffect(() => {
    mounted.current = true;
    let active = true;
    void journal.readTip(name).then(value => {
      if (!active || changed.current || value === undefined || value === (before[0]?.text ?? '')) return;
      resume(true);
      setText(value);
    }).catch(() => { if (active) fail(true); });
    return () => { active = false; mounted.current = false; };
  }, [journal, name, before, setText]);
  function change(value: string) {
    if (savingNow.current) return;
    changed.current = true;
    setText(value);
    void journal.tip(name, value).catch(() => { if (mounted.current) fail(true); });
  }
  async function submit() {
    if (savingNow.current || newer) return;
    lock(true);
    try { await save(name, textNow.current, before); if (mounted.current) close(); }
    catch { if (mounted.current) { fail(true); lock(false); } }
  }
  useSubmitShortcut(submit, { canSubmit: !saving && !newer, field: input });
  return <Panel title={before[0]?.text ? '팁 수정' : '팁 추가'} close={close}>
    <Txt variant="bodyStrong">{name}</Txt>
    <Txt variant="small" tone="muted">같은 이름의 운동에 모두 표시해요.</Txt>
    <TextInput ref={input} accessibilityLabel={name + ' 팁'} value={text} editable={!saving} maxLength={tipLimit} multiline
      numberOfLines={Platform.OS === 'web' ? 4 : undefined} onFocus={() => focus(true)} onBlur={() => focus(false)}
      onChangeText={raw => change(writingInput(raw, 'tip'))}
      placeholder="기억할 자세나 동작" placeholderTextColor={colors.textMuted}
      style={[type.body, inputStyle, { padding: space.md, borderRadius: radius.md,
        borderWidth: 1, borderColor: focused ? colors.accent : 'transparent', backgroundColor: colors.surfaceMuted, color: colors.text,
        textAlignVertical: 'top', minHeight: 120, maxHeight: 220 }]} />
    <View style={[styles.row, { justifyContent: 'space-between' }]}>
      <Link text="비우기" label="팁 비우기" run={() => change('')} />
      <Txt variant="small" tone="muted" tabular>{text.length}/{tipLimit}</Txt>
    </View>
    {(resumed || newer || tips.length > 1) && <>
      <Txt variant="small" tone="muted">{resumed ? '쓰던 팁을 불러왔어요.' : '다른 기기에서 팁을 바꿨어요.'} 남길 내용을 확인해 주세요.</Txt>
      {tips.map(({ text }, i) => <Pressable key={i} accessibilityRole="button" onPress={() => change(text)} style={styles.line}>
        <Txt style={styles.fill}>{text}</Txt><Icon name="arrow-up" size={16} color={colors.textMuted} />
      </Pressable>)}
      {newer && <Link text="최신 팁 확인했어요" run={() => { changed.current = true; compare(tips); fail(false); }} />}
    </>}
    {failed && <Txt tone="danger" accessibilityRole="alert">저장하지 못했어요. 최신 팁을 확인해 주세요.</Txt>}
    <Button label="팁 저장" disabled={saving || newer} onPress={() => void submit()} />
  </Panel>;
}

const sheet = StyleSheet.create({
  line: { fontSize: 14, lineHeight: 21 },
  field: { gap: 7, paddingHorizontal: 4, borderRadius: radius.md },
});
