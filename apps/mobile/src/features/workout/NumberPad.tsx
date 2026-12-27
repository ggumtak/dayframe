import { createContext, memo, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, TextInput, type TextInputInstance, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, Txt } from '@/components/ui';
import { CARD_INSET, radius, space, type, useTheme } from '@/theme';

import { type Field, pressKey, type Range, type Target, validNumber } from './keypad';

/** What a number field holds by now, and how it is changed. */
export type Entry = { read: () => string; write: (text: string) => void };
type Controls = {
  /** Where the next key goes: at first in place of all that is there. */
  open: (target: Target) => void;
  blur: (target: Target) => void;
  send: (key: string) => void;
  /** What is selected in the field that is open, and that a second tap put the cursor there. */
  select: (target: Target, range: Range) => void;
  place: (target: Target) => void;
  /** The field that is open, as it is drawn. Gives back the cursor to put there, if a key moved it. */
  show: (node: TextInputInstance) => number | undefined;
  /** Rest seconds are typed on a panel of their own. */
  seconds: (entry: Entry) => () => void;
};
export const PadContext = createContext<Controls>(null!);
const same = (a?: Target, b?: Target) => a?.id === b?.id && a?.field === b?.field;

/**
 * Several keys can come before React draws the first. Each goes to the field that is open by then, and changes what is in
 * it by then (`entry`). `aim` says which one that is.
 */
export function useNumberPad(entry: (target: Target) => Entry | undefined) {
  const [target, draw] = useState<Target>();
  const now = useRef<{ target?: Target; whole?: boolean; range?: Range; moved?: number; node?: TextInputInstance; seconds?: Entry }>({});
  const find = useRef(entry);
  useLayoutEffect(() => { find.current = entry; });
  const open = useCallback((next?: Target) => {
    if (same(now.current.target, next)) return;
    now.current = { target: next, whole: true, seconds: now.current.seconds };
    draw(next);
  }, []);
  const controls = useMemo<Controls>(() => ({
    open, blur: field => { if (same(now.current.target, field)) open(undefined); },
    select: (field, range) => { if (same(now.current.target, field)) now.current.range = range; },
    place: field => { if (same(now.current.target, field)) now.current.whole = false; },
    show: node => {
      const { moved } = now.current;
      Object.assign(now.current, { node, moved: undefined });
      return moved;
    },
    seconds: entry => {
      now.current.seconds = entry;
      return () => { if (now.current.seconds === entry) now.current.seconds = undefined; };
    },
    send: key => {
      const { target, whole, range, node, seconds } = now.current;
      const at = target && (target.field === 'seconds' ? seconds : find.current(target));
      if (!at) return;
      // The pointer-up from the focusing tap can report a collapsed caret after selectTextOnFocus.
      const value = at.read(), all = { start: 0, end: value.length }, next = pressKey(target.field, value, key, !whole && range || all);
      if (!next) return;
      at.write(next.value);
      // It was not taken.
      if (at.read() !== next.value) return;
      now.current.whole = false;
      now.current.range = { start: next.cursor, end: next.cursor };
      if (next.value === value && node) moveCursor(node, next.cursor);
      else now.current.moved = next.cursor;
    },
  }), [open]);
  return { target, open, controls, aim: useCallback(() => now.current.target, []) };
}

function moveCursor(node: TextInputInstance, at: number) {
  if (Platform.OS === 'web') (node as unknown as HTMLInputElement).setSelectionRange(at, at);
  else node.setSelection(at, at);
}

export function NumberInput({ id, field, label, value, change, read, focus, active, muted, readOnly, live, here, size = 20, empty = '–' }: {
  id: string; field: Field; label: string; value: string; change: (v: string) => void;
  /** For rest seconds: what is typed by now. */
  read?: () => string;
  /** False: it cannot be changed any more. */
  focus?: () => boolean; active: boolean; muted?: boolean; readOnly?: boolean; live?: boolean;
  /** On the row being done now, over its tinted wash. */
  here?: boolean; size?: number;
  /** Shown while nothing is typed. */
  empty?: string;
}) {
  const { colors } = useTheme();
  const pad = useContext(PadContext);
  const input = useRef<TextInputInstance>(null);
  useLayoutEffect(() => read && pad.seconds({ read, write: change }));
  useLayoutEffect(() => {
    const node = input.current;
    if (!node || !active || readOnly) return;
    if (!node.isFocused()) node.focus();
    const cursor = pad.show(node);
    if (cursor !== undefined) moveCursor(node, cursor);
  });
  return <TextInput ref={input} accessibilityLabel={label} value={value} readOnly={readOnly}
    showSoftInputOnFocus={false} inputMode="none" selectTextOnFocus
    onPressIn={() => pad.place({ id, field })}
    onFocus={() => { if (!readOnly && focus?.() !== false) pad.open({ id, field }); }}
    onBlur={() => pad.blur({ id, field })}
    onSelectionChange={e => pad.select({ id, field }, e.nativeEvent.selection)}
    onChangeText={raw => {
      pad.place({ id, field });
      const next = field === 'kg' ? raw.replace(',', '.') : raw;
      if (validNumber(field, next)) change(next);
    }}
    accessibilityHint={value && muted ? '자동 입력' : undefined}
    placeholder={empty} placeholderTextColor={colors.textMuted}
    style={[sheet.input, !value ? type.small : muted || (readOnly && live) ? { ...type.bodyStrong, fontWeight: '500' } : type.heading,
      !!value && { fontSize: size, lineHeight: Math.ceil(size * 1.3) },
      Platform.OS === 'web' && { outlineWidth: 0 }, {
        backgroundColor: readOnly && live ? 'transparent' : here ? colors.surface : colors.surfaceMuted,
        color: muted ? colors.textMuted : colors.text,
        borderColor: active ? colors.accent : here && !readOnly ? colors.control : 'transparent' }]} />;
}

const rows = [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9'], ['.', '0', '00']];
const wideRows = [['1', '2', '3', '4', '5', '.', 'backspace', 'hide'], ['6', '7', '8', '9', '0', '00', 'next']];
const shortRows = [['1', '2', '3', '.', 'backspace'], ['4', '5', '6', '00', 'hide'], ['7', '8', '9', '0', 'next']];
const labels: Record<string, string> = { '.': '소수점', backspace: '한 자리 지우기', hide: '숫자판 닫기', next: '다음 입력칸', record: '세트 완료' };

export const NumberPad = memo(function NumberPad({ field, scale, record, ready = true, next, hide }: {
  field: Field; scale: number; next: () => void; hide: () => void;
  /** The big key records the set instead of moving on. It asks again itself whether that is `ready`. */
  record?: boolean; ready?: boolean;
}) {
  const { colors } = useTheme();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const pad = useContext(PadContext);
  const condensed = height < 500;
  const wide = width - insets.left - insets.right >= 480;
  const keyHeight = height < 700 ? 48 : 50;
  function key(k: string) {
    const primary = k === 'next';
    const disabled = primary ? !ready : k === '.' && field !== 'kg';
    const color = primary ? colors.onAccent : colors.text;
    return <Pressable key={k} accessibilityRole="button" accessibilityLabel={labels[primary && record ? 'record' : k] ?? k}
      disabled={!primary && disabled} accessibilityState={{ disabled }}
      onPointerDown={e => { if (Platform.OS === 'web') e.preventDefault(); }}
      onPress={primary ? next : k === 'hide' ? hide : () => pad.send(k)}
      style={({ pressed }) => [sheet.key, condensed ? { flex: primary && wide ? 2 : 1 } :
        !primary && k !== 'backspace' && k !== 'hide' && { flex: 1 }, { height: primary && !condensed ? keyHeight * 2 + 6 : keyHeight,
        backgroundColor: primary ? colors.accent : pressed ? colors.border : colors.surface,
        opacity: disabled ? 0.35 : pressed && primary ? 0.8 : 1 }]}>
      {k === 'backspace' || k === 'hide' ? <Icon name={k === 'hide' ? 'chevrons-down' : 'delete'} color={color} size={22} /> :
        <Txt variant={primary ? 'bodyStrong' : 'heading'} tabular numberOfLines={primary && record && !condensed ? 2 : 1}
          adjustsFontSizeToFit={primary && record}
          style={{ color, textAlign: 'center', fontSize: primary && record && condensed ? Math.min(13, 14 / scale) : Math.min(primary ? 17 : 22, (primary ? 24 : 30) / scale), lineHeight: Math.min(28, 36 / scale) }}>
          {!primary ? k : !record ? '다음' : condensed ? '세트 완료' : '세트\n완료'}
        </Txt>}
    </Pressable>;
  }
  // The tab bar owns the bottom inset. The pad sits inside the screen column.
  const grid = condensed ? wide ? wideRows : shortRows : rows;
  return <View style={[sheet.pad, { backgroundColor: colors.surfaceMuted, paddingLeft: CARD_INSET + insets.left,
    paddingRight: CARD_INSET + insets.right, borderTopColor: colors.border }, condensed && { paddingVertical: 2 }]}>
    <View style={{ flex: 3, gap: condensed ? 4 : 6 }}>
      {grid.map(row => <View key={row[0]} style={{ flexDirection: 'row', gap: 6 }}>{row.map(key)}</View>)}
    </View>
    {!condensed && <View style={{ flex: 1, gap: 6 }}>{key('backspace')}{key('hide')}{key('next')}</View>}
  </View>;
});

const sheet = StyleSheet.create({
  input: { textAlign: 'center', minHeight: 48, paddingVertical: space.xs, paddingHorizontal: 2,
    fontVariant: ['tabular-nums'], borderWidth: 1.5, borderRadius: radius.md },
  pad: { flexDirection: 'row', paddingVertical: space.sm, gap: 6, borderTopWidth: StyleSheet.hairlineWidth },
  key: { justifyContent: 'center', alignItems: 'center', borderRadius: radius.md },
});
