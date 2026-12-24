import { createContext, memo, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, TextInput, type TextInputInstance, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, Txt } from '@/components/ui';
import { CARD_INSET, radius, space, type, useTheme } from '@/theme';

import { type Field, pressKey, type Range, type Target, validNumber } from './keypad';

type Controls = {
  open: (target: Target) => void;
  blur: (target: Target) => void;
  register: (handler: (key: string) => void) => () => void;
  send: (key: string) => void;
};
export const PadContext = createContext<Controls>(null!);

export function useNumberPad() {
  const [target, open] = useState<Target>();
  const receiver = useRef<Controls['send'] | null>(null);
  const controls = useMemo<Controls>(() => ({
    register: handler => {
      receiver.current = handler;
      return () => { if (receiver.current === handler) receiver.current = null; };
    },
    send: key => receiver.current?.(key),
    open: next => open(t => t?.id === next.id && t.field === next.field ? t : next),
    blur: ({ id, field }) => open(t => t?.id === id && t.field === field ? undefined : t),
  }), []);
  return { target, open, controls };
}

function moveCursor(node: TextInputInstance, at: number) {
  if (Platform.OS === 'web') (node as unknown as HTMLInputElement).setSelectionRange(at, at);
  else node.setSelection(at, at);
}

export function NumberInput({ id, field, label, value, change, focus, active, muted, readOnly, live, here, size = 20, empty = '–' }: {
  id: string; field: Field; label: string; value: string; change: (v: string) => void;
  focus?: () => void; active: boolean; muted?: boolean; readOnly?: boolean; live?: boolean;
  /** On the row being done now, over its tinted wash. */
  here?: boolean; size?: number;
  /** Shown while nothing is typed. */
  empty?: string;
}) {
  const { colors } = useTheme();
  const pad = useContext(PadContext);
  const input = useRef<TextInputInstance>(null);
  const range = useRef<Range>({ start: 0, end: 0 });
  const fresh = useRef(false);
  const cursor = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const node = input.current;
    if (!node || !active || readOnly) return;
    if (!node.isFocused()) node.focus();
    if (cursor.current !== undefined) {
      moveCursor(node, cursor.current);
      cursor.current = undefined;
    }
    return pad.register(key => {
      // The pointer-up from the focusing tap can report a collapsed caret
      // after selectTextOnFocus. The first pad key still replaces the value.
      const next = pressKey(field, value, key, fresh.current ? { start: 0, end: value.length } : range.current);
      if (!next) return;
      fresh.current = false;
      range.current = { start: next.cursor, end: next.cursor };
      if (next.value === value) moveCursor(node, next.cursor);
      else cursor.current = next.cursor;
      change(next.value);
    });
  });
  return <TextInput ref={input} accessibilityLabel={label} value={value} readOnly={readOnly}
    showSoftInputOnFocus={false} inputMode="none" selectTextOnFocus
    onPressIn={() => { if (active) fresh.current = false; }}
    onFocus={() => {
      if (readOnly) return;
      fresh.current = true;
      range.current = { start: 0, end: value.length };
      pad.open({ id, field });
      focus?.();
    }}
    onBlur={() => pad.blur({ id, field })}
    onSelectionChange={e => { range.current = e.nativeEvent.selection; }}
    onChangeText={raw => {
      fresh.current = false;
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
const labels: Record<string, string> = { '.': '소수점', backspace: '한 자리 지우기', hide: '숫자판 닫기', next: '다음 입력칸', record: '이 세트 기록' };

export const NumberPad = memo(function NumberPad({ field, scale, record, ready = true, next, hide }: {
  field: Field; scale: number; next: () => void; hide: () => void;
  /** The big key records the set instead of moving on. */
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
      disabled={disabled} accessibilityState={{ disabled }}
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
