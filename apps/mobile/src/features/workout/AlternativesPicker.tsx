import { useRef } from 'react';
import { FlatList, Pressable, ScrollView, TextInput, useWindowDimensions, View } from 'react-native';

import { Button, Icon, Sheet, Txt } from '@/components/ui';
import { radius, space, type, useTheme } from '@/theme';

import { maxAlternatives, validAlternative } from './alternatives';
import { styles, useNewest } from './Controls';
import { clean, weight } from './model';
import { type previousByExercise } from './previous';

export type Picker = {
  id: string; current: string; original: string; names: string[]; sourceLabel?: string;
  done: number; remaining: number; scale: number; previous: ReturnType<typeof previousByExercise>;
};

type Apply = (name: string, save: boolean, reuse: boolean) => void;

export function AlternativesPicker({ picker, live, close, apply, swap }: {
  picker?: Picker; live: boolean; close: () => void; swap: () => void; apply: Apply;
}) {
  return <Sheet visible={!!picker} title={live ? '운동 바꾸기' : '기본 운동 선택'} onClose={close}>
    {picker && <Choices {...{ picker, live, apply, swap, close }} />}
  </Sheet>;
}

function Choices({ picker, live, apply, swap, close }: {
  picker: Picker; live: boolean; swap: () => void; apply: Apply; close(): void;
}) {
  const { colors } = useTheme();
  const { height } = useWindowDimensions();
  const list = useRef<FlatList<string>>(null);
  const { current, original, names, sourceLabel } = picker;
  const [choice, select, choiceNow] = useNewest(current);
  const [reuse, setReuse, reuseNow] = useNewest(false);
  const [added, setAdded, addedNow] = useNewest<string[]>([]);
  const options = names.length ? names : added;
  const items = [original, ...options];
  if (!items.includes(current)) items.push(current);
  const canSave = !live || !!sourceLabel;
  const finished = live && picker.remaining === 0;
  const representable = validAlternative(original);
  const buttons = <View style={{ marginTop: space.md, gap: space.sm }}>
    {!names.length && !added.length && <AlternativeChips name={original} names={[]} focus={() => {}}
      change={change => {
        const values = change(addedNow.current);
        setAdded(values);
        select(values[0]);
      }} />}
    {live && (choice !== current || finished) && <SwapNotice done={picker.done} remaining={picker.remaining}
      scale={picker.scale} prior={picker.previous(choice)} reuse={reuse} toggle={() => setReuse(!reuseNow.current)} />}
    {live && items.length > 1 && !finished && <Button label="이번 운동만" accessibilityLabel="이번 운동에만 적용" disabled={choice === current}
      onPress={() => { if (choiceNow.current !== current) apply(choiceNow.current, false, reuseNow.current); }} />}
    {canSave && !!options.length && <Button kind={live ? 'secondary' : 'primary'} label={live ? '기본으로 저장' : '기본 운동 바꾸기'}
      disabled={!representable || !options.includes(choice)} onPress={() => { if (options.includes(choiceNow.current)) apply(choiceNow.current, true, reuseNow.current); }} />}
    {!finished && <Button label="다른 운동 찾기" kind="ghost" onPress={swap} />}
    {finished && <Button label="닫기" kind="ghost" onPress={close} />}
    {canSave && !representable && <Txt variant="small" tone="muted">기본 운동 이름은 쉼표나 줄바꿈 없이 60자까지 쓸 수 있어요.</Txt>}
  </View>;
  // On short screens the warning can crowd the selected name out of view.
  // Keep it with the actions in one scrollable confirmation.
  if (live && choice !== current && height < 640) return <ScrollView keyboardShouldPersistTaps="handled">
    <Pressable accessibilityRole="button" accessibilityLabel={choice + ', 다시 선택'}
      onPress={() => { select(current); setReuse(false); }} style={[styles.line, { backgroundColor: colors.accentSoft,
        padding: space.sm, borderRadius: radius.lg }]}>
      <Icon name="check-circle" size={19} color={colors.accentText} />
      <View style={styles.fill}>
        <Txt variant="bodyStrong" tone="accent">{choice}</Txt>
        <Txt variant="small" tone="muted">다시 선택</Txt>
      </View>
    </Pressable>
    {buttons}
  </ScrollView>;
  const inline = height < 480;
  return <>
    <FlatList ref={list} data={items} keyExtractor={name => name} initialNumToRender={6} windowSize={3}
      ListFooterComponent={inline ? buttons : undefined}
      onLayout={() => {
        const index = items.indexOf(choice);
        if (choice !== current && index >= 0) list.current?.scrollToIndex({ index, viewPosition: 0.5, animated: false });
      }}
      onScrollToIndexFailed={({ averageItemLength, index }) =>
        list.current?.scrollToOffset({ offset: averageItemLength * index, animated: false })}
      keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, flexShrink: 1 }} renderItem={({ item }) => {
        const selected = choice === item;
        const status = [item === original && '기본', item === current && '현재'].filter(Boolean).join(' · ');
        return <Pressable accessibilityRole="radio" accessibilityLabel={item + (status ? ', ' + status : '')}
          accessibilityState={{ checked: selected }} onPress={() => { select(item); setReuse(false); }}
          style={[styles.line, { gap: space.sm, borderRadius: radius.lg, padding: space.md,
            backgroundColor: selected ? colors.accentSoft : 'transparent' }]}>
          <Icon name={selected ? 'check-circle' : 'circle'} size={19} color={selected ? colors.accentText : colors.textFaint} />
          <View style={[styles.fill, styles.wrap, { justifyContent: 'space-between' }]}>
            <Txt style={{ flexShrink: 1 }} variant={selected ? 'bodyStrong' : 'body'} tone={selected ? 'accent' : 'default'}
              numberOfLines={3}>{item}</Txt>
            {!!status && <Txt variant="smallStrong" tone="muted">{status}</Txt>}
          </View>
        </Pressable>;
      }} />
    {!inline && buttons}
  </>;
}

export function SwapNotice({ done, remaining, prior, reuse, toggle, scale }: {
  done: number; remaining: number; prior: ReturnType<Picker['previous']>; reuse: boolean; toggle(): void; scale: number;
}) {
  const { colors } = useTheme();
  const size = { fontSize: Math.min(14, 18 / scale), lineHeight: Math.min(21, 26 / scale) };
  if (!remaining) return <Txt tone="muted" variant="small" style={size}>모든 세트를 마쳤어요. 새 세트를 추가하면 바꿀 수 있어요.</Txt>;
  const result = prior?.slice(0, remaining).find(s => s[3]);
  return <View>
    {done > 0 && <Txt tone="muted" variant="small" style={size}>완료 {done}세트는 원래 이름으로 남아요.</Txt>}
    <Txt tone="muted" variant="small" style={size}>
      {reuse ? '지난 기록이 없는 칸은 비워요.' : '남은 ' + remaining + '세트의 무게와 횟수를 비워요.'}
    </Txt>
    {result && <Pressable accessibilityRole="checkbox" accessibilityLabel="지난 기록 사용" accessibilityState={{ checked: reuse }}
      onPress={toggle} style={styles.line}>
      <Icon name={reuse ? 'check-square' : 'square'} size={19} color={reuse ? colors.accentText : colors.control} />
      <Txt variant="smallStrong" style={[styles.fill, size]} tone={reuse ? 'accent' : 'default'}>
        지난 기록 사용 · {weight(result[0])} × {result[1] || '–'}회
      </Txt>
    </Pressable>}
  </View>;
}

export function AlternativeChips({ name, names, change, focus }: {
  name: string; names: string[]; focus: () => void;
  /** Given the names as they are by then. */
  change: (change: (now: string[]) => string[]) => void;
}) {
  const [value, typeName, valueNow] = useNewest('');
  const { colors } = useTheme();
  const item = value.trim();
  const known = (item: string, names: string[]) => [name, ...names].some(n => clean(n) === clean(item));
  const fits = (item: string, names: string[]) => names.length < maxAlternatives && !known(item, names) && validAlternative(item);
  const duplicate = known(item, names);
  const full = names.length >= maxAlternatives;
  const valid = fits(item, names);
  function add() {
    const item = valueNow.current.trim();
    if (!fits(item, names)) return;
    change(now => fits(item, now) ? [...now, item] : now);
    typeName('');
  }
  return <View style={{ gap: space.xs, marginHorizontal: 6, marginBottom: space.sm }}>
    <Txt variant="smallStrong" tone="muted">대체 운동</Txt>
    {!!names.length && <View style={styles.wrap}>
      {names.map(n => <Pressable key={n} accessibilityRole="button" accessibilityLabel={n + ' 대체 운동 삭제'}
        onPress={() => change(now => now.filter(v => v !== n))}
        style={[styles.row, { maxWidth: '100%', minHeight: 48, paddingHorizontal: space.md,
          backgroundColor: colors.accentSoft, borderRadius: radius.pill }]}>
        <Txt tone="accent" variant="smallStrong" style={{ flexShrink: 1 }} numberOfLines={2}>{n}</Txt>
        <Icon name="x" size={15} color={colors.accentText} />
      </Pressable>)}
    </View>}
    {!full && <View style={styles.row}>
      <TextInput accessibilityLabel={name + ' 대체 운동 이름'} value={value} placeholder="운동 이름"
        placeholderTextColor={colors.textFaint} onChangeText={typeName} onFocus={focus} returnKeyType="done" onSubmitEditing={add}
        style={[styles.fill, styles.input, type.body, { minHeight: 48, backgroundColor: colors.surfaceMuted, color: colors.text }]} />
      <Pressable accessibilityRole="button" accessibilityLabel={name + ' 대체 운동 추가'} onPress={add}
        disabled={!valid} style={styles.action}>
        <Txt variant="bodyStrong" tone={valid ? 'accent' : 'muted'}>추가</Txt>
      </Pressable>
    </View>}
    {(full || (!!item && !valid)) && <Txt variant="small" tone="muted">
      {full ? '대체 운동은 12개까지 추가할 수 있어요.' : duplicate ? '이미 있는 운동이에요.' : '쉼표나 줄바꿈 없이 60자까지 입력해 주세요.'}
    </Txt>}
  </View>;
}
