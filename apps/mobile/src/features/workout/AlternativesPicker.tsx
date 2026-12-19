import { useState } from 'react';
import { FlatList, Pressable, TextInput, View } from 'react-native';

import { Button, Icon, Sheet, Txt } from '@/components/ui';
import { radius, space, type, useTheme } from '@/theme';

import { maxAlternatives, validAlternative } from './alternatives';
import { styles } from './Controls';
import { clean } from './model';

export type Picker = {
  id: string; current: string; original: string; names: string[]; sourceLabel?: string;
};

export function AlternativesPicker({ picker, live, close, apply, swap }: {
  picker?: Picker; live: boolean; close: () => void; swap: () => void; apply: (name: string, save: boolean) => void;
}) {
  return <Sheet visible={!!picker} title={live ? '운동 교체' : '기본 운동 선택'} onClose={close}>
    {picker && <Choices {...{ picker, live, apply, swap }} />}
  </Sheet>;
}

function Choices({ picker, live, apply, swap }: {
  picker: Picker; live: boolean; swap: () => void; apply: (name: string, save: boolean) => void;
}) {
  const { colors } = useTheme();
  const { current, original, names, sourceLabel } = picker;
  const [choice, select] = useState(current);
  const [added, setAdded] = useState<string[]>([]);
  const options = names.length ? names : added;
  const items = [original, ...options];
  if (!items.includes(current)) items.push(current);
  const canSave = !live || !!sourceLabel;
  const representable = validAlternative(original);
  return <>
    <FlatList data={items} keyExtractor={name => name} initialNumToRender={6} windowSize={3}
      keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, flexShrink: 1 }} renderItem={({ item }) => {
        const selected = choice === item;
        const status = [item === original && '기본', item === current && '현재'].filter(Boolean).join(' · ');
        return <Pressable accessibilityRole="radio" accessibilityLabel={item + (status ? ', ' + status : '')}
          accessibilityState={{ checked: selected }} onPress={() => select(item)}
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
    <View style={{ marginTop: space.md, gap: space.sm }}>
      {!names.length && !added.length && <AlternativeChips name={original} names={[]} focus={() => {}}
        change={values => { setAdded(values); select(values[0]); }} />}
      {live && items.length > 1 && <Button label="이번 운동만" accessibilityLabel="이번 운동에만 적용" disabled={choice === current} onPress={() => apply(choice, false)} />}
      {canSave && !!options.length && <Button kind={live ? 'secondary' : 'primary'} label={live ? '기본으로 저장' : '기본 운동 변경'}
        disabled={!representable || !options.includes(choice)} onPress={() => apply(choice, true)} />}
      <Button label="다른 운동 찾기" kind="ghost" onPress={swap} />
      {canSave && !representable && <Txt variant="small" tone="muted">기본 이름은 쉼표나 줄바꿈 없이 60자까지 가능해요.</Txt>}
    </View>
  </>;
}

export function AlternativeChips({ name, names, change, focus }: {
  name: string; names: string[]; change: (values: string[]) => void; focus: () => void;
}) {
  const [value, typeName] = useState('');
  const { colors } = useTheme();
  const item = value.trim();
  const duplicate = [name, ...names].some(n => clean(n) === clean(item));
  const full = names.length >= maxAlternatives;
  const valid = !full && !duplicate && validAlternative(item);
  function add() {
    if (!valid) return;
    change([...names, item]);
    typeName('');
  }
  return <View style={{ gap: space.xs, marginHorizontal: 6, marginBottom: space.sm }}>
    <Txt variant="smallStrong" tone="muted">대체 운동</Txt>
    {!!names.length && <View style={styles.wrap}>
      {names.map(n => <Pressable key={n} accessibilityRole="button" accessibilityLabel={n + ' 대체 운동 삭제'}
        onPress={() => change(names.filter(v => v !== n))}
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
