import { type Href, router } from 'expo-router';
import { type ReactNode, useRef, useState } from 'react';
import { Pressable, ScrollView, type ScrollViewInstance, StyleSheet, View } from 'react-native';

import { confirmCopy } from '@/components/confirmCopy';
import { ConfirmSheet } from '@/components/ConfirmSheet';
import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import {
  AppSwitch, Button, Card, Divider, Header, Icon, type IconName, IconButton, Row, safeBack, Screen, Segmented, Sheet, Txt,
} from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { CARD_INSET, radius, space, useTheme } from '@/theme';

import { Spot, SpotScroll } from './Spot';

const SHEET_LIST_MAX = 400;

function IconTile({ name, tone = 'default' }: { name: IconName; tone?: 'default' | 'accent' | 'danger' }) {
  const { colors } = useTheme();
  const backgroundColor = tone === 'accent'
    ? colors.accentSoft
    : tone === 'danger'
      ? colors.dangerSoft
      : colors.surfaceMuted;
  const color = tone === 'accent'
    ? colors.accentText
    : tone === 'danger'
      ? colors.danger
      : colors.textMuted;
  return (
    <View style={[styles.iconTile, { backgroundColor }]}>
      <Icon name={name} size={17} color={color} />
    </View>
  );
}

/** A pushed settings screen: title with a back arrow, and its groups in a scroll view. */
export function SettingsPage({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <Screen>
      <Header title={title} wrapTitle left={<IconButton name="arrow-left" label="뒤로" onPress={safeBack} />} right={right} />
      <ScreenKeyboardAvoid>
        <SpotScroll
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: CARD_INSET, paddingTop: space.xs, gap: space.lg, paddingBottom: space.xxl * 2 }}>
          {children}
        </SpotScroll>
      </ScreenKeyboardAvoid>
    </Screen>
  );
}

/** A named group of settings in one card; `list` packs rows edge to edge with dividers, otherwise blocks get room. */
export function SettingsGroup({ title, children, note, list }: { title?: string; children: ReactNode; note?: string; list?: boolean }) {
  return (
    <View style={styles.group}>
      {title ? <Txt variant="eyebrow" tone="muted" accessibilityRole="header" style={styles.groupTitle}>{title}</Txt> : null}
      <Spot name={title} group>
        <Card style={list ? styles.listCard : styles.card}>{children}</Card>
      </Spot>
      {note ? <Txt variant="small" tone="muted" style={styles.groupNote}>{note}</Txt> : null}
    </View>
  );
}

interface ChoiceBlockProps<T extends string | number | null> {
  icon?: IconName;
  label: string;
  description?: string;
  options: readonly { value: T; label: string; icon?: IconName }[];
  value: T;
  onChange: (value: T) => void;
  /** Values that cannot be chosen right now (taken by another setting). */
  disabled?: readonly T[];
  /** Force inline segmented control (`true`) or key-value sheet picker (`false`). */
  inline?: boolean;
}

/**
 * A setting with named values.
 * Short 2-option controls (or `inline`) render as a compact segmented control; everything else renders as a clean
 * key-value picker row that opens a bottom sheet with checkmarked rows.
 */
export function ChoiceBlock<T extends string | number | null>(props: ChoiceBlockProps<T>) {
  return <Spot name={props.label}><ChoiceRow {...props} /></Spot>;
}

function ChoiceRow<T extends string | number | null>({
  icon, label, description, options, value, onChange, disabled, inline,
}: ChoiceBlockProps<T>) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);

  const allShort = options.length === 2 && options.every((option) => Array.from(option.label).length <= 5);
  const useInline = inline ?? (allShort && !disabled?.length);

  if (useInline) {
    const activeIndex = Math.max(0, options.findIndex((option) => option.value === value));
    return (
      <View style={styles.inlineBlock}>
        <View style={styles.inlineHeader}>
          {icon ? <IconTile name={icon} /> : null}
          <View style={styles.inlineLabelCol}>
            <Txt variant="body">{label}</Txt>
            {description ? <Txt variant="small" tone="muted">{description}</Txt> : null}
          </View>
        </View>
        <Segmented<string>
          value={String(activeIndex)}
          onChange={(indexStr) => {
            const picked = options[Number(indexStr)];
            if (picked && !disabled?.includes(picked.value)) onChange(picked.value);
          }}
          options={options.map((option, index) => ({
            value: String(index),
            label: option.label,
            icon: option.icon,
          }))}
        />
      </View>
    );
  }

  const current = options.find((option) => option.value === value);
  const currentLabel = current?.label ?? '';
  const isMutedValue = value === 'off' || value === 'none' || value === 'hidden' || value === null
    || currentLabel === '꺼짐' || currentLabel === '숨김' || currentLabel === '없음';

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={currentLabel ? `${label}, ${currentLabel}` : label}
        onPress={() => {
          haptic.tap();
          setOpen(true);
        }}
        style={({ pressed }) => [
          styles.choiceRow,
          pressed && { backgroundColor: colors.surfaceMuted },
        ]}>
        {icon ? <IconTile name={icon} /> : null}
        <View style={styles.choiceBody}>
          <View style={styles.choiceMain}>
            <Txt variant="body" style={styles.choiceLabel}>{label}</Txt>
            <View style={styles.choiceTrailing}>
              <View style={[styles.valueBadge, { backgroundColor: isMutedValue ? colors.surfaceMuted : colors.accentSoft }]}>
                <Txt variant="smallStrong" tone={isMutedValue ? 'muted' : 'accent'} numberOfLines={2}>
                  {currentLabel}
                </Txt>
              </View>
              <Icon name="chevron-right" size={16} color={colors.textFaint} />
            </View>
          </View>
          {description ? <Txt variant="small" tone="muted">{description}</Txt> : null}
        </View>
      </Pressable>

      <ChoiceSheet visible={open} onClose={() => setOpen(false)} label={label} description={description}
        options={options} value={value} disabled={disabled} onChange={onChange} />
    </>
  );
}

/** A picker shared by settings rows and controls on the screen they configure. */
export function ChoiceSheet<T extends string | number | null>({
  visible, onClose, label, description, options, value, onChange, disabled,
}: {
  visible: boolean;
  onClose: () => void;
  label: string;
  description?: string;
  options: readonly { value: T; label: string; icon?: IconName }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: readonly T[];
}) {
  const { colors } = useTheme();
  const list = useRef<ScrollViewInstance>(null);
  const chosen = useRef({ y: 0, height: 0 });
  // A long list opens with the current choice in view.
  const reveal = () => {
    const { y, height } = chosen.current;
    if (y + height > SHEET_LIST_MAX) list.current?.scrollTo({ y: y - (SHEET_LIST_MAX - height) / 2, animated: false });
  };
  return (
    <Sheet visible={visible} title={label} onClose={onClose}>
      <ScrollView ref={list} style={styles.sheetList} bounces={false} onContentSizeChange={reveal}>
        {options.map((option, index) => {
          const selected = option.value === value;
          const off = !!disabled?.includes(option.value) && !selected;
          return (
            <View key={String(option.value)} style={off ? styles.disabledOption : undefined}
              onLayout={selected ? ({ nativeEvent }) => { chosen.current = nativeEvent.layout; reveal(); } : undefined}>
              {index > 0 ? <Divider /> : null}
              <Row
                icon={option.icon}
                label={option.label}
                detail={off ? '다른 동작에서 사용 중' : undefined}
                trailing={selected ? <Icon name="check" size={18} color={colors.accentText} /> : undefined}
                onPress={off ? undefined : () => {
                  haptic.tap();
                  onChange(option.value);
                  onClose();
                }}
              />
            </View>
          );
        })}
      </ScrollView>
      {description ? <Txt variant="small" tone="muted" style={styles.sheetDesc}>{description}</Txt> : null}
    </Sheet>
  );
}

/** An on/off setting; the whole line toggles it. */
export function ToggleRow({ icon, label, description, value, onValueChange }: {
  icon?: IconName; label: string; description?: string; value: boolean; onValueChange: (next: boolean) => void;
}) {
  const { colors } = useTheme();
  return (
    <Spot name={label}>
      <Pressable
        accessibilityRole="switch" accessibilityLabel={label} accessibilityState={{ checked: value }}
        onPress={() => {
          haptic.tap();
          onValueChange(!value);
        }}
        style={({ pressed }) => [
          styles.toggleRow,
          pressed && { backgroundColor: colors.surfaceMuted },
        ]}>
        {icon ? <IconTile name={icon} /> : null}
        <View style={styles.toggleBody}>
          <Txt variant="body">{label}</Txt>
          {description ? <Txt variant="small" tone="muted">{description}</Txt> : null}
        </View>
        <AppSwitch label={label} value={value} onValueChange={onValueChange} />
      </Pressable>
    </Spot>
  );
}

/**
 * A row that opens a screen: rounded icon tile, its name, and under the name what it is set to now, so a long name
 * never pushes the value off a narrow phone. Each may take a second line.
 */
export function LinkRow({ icon, leading, label, detail, href, onPress, navigate, external, tone = 'default', disabled }: {
  icon?: IconName; leading?: ReactNode; label: string; detail?: string; href?: Href; onPress?: () => void;
  /** For a tab: go to it inside the tab navigator instead of pushing a second copy. */
  navigate?: boolean;
  /** Opens something outside the app (the phone's settings). */
  external?: boolean;
  tone?: 'default' | 'danger';
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  const open = onPress ?? (() => {
    if (!href) return;
    if (navigate) router.navigate(href);
    else router.push(href);
  });
  return (
    <Spot name={label}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={detail ? `${label}, ${detail}` : label}
        accessibilityState={disabled ? { disabled: true } : undefined}
        disabled={disabled}
        onPress={open}
        style={({ pressed }) => [
          styles.link,
          pressed && !disabled && { backgroundColor: colors.surfaceMuted },
          disabled && styles.disabledRow,
        ]}>
        {leading ?? (icon ? <IconTile name={icon} tone={tone} /> : null)}
        <View style={styles.linkText}>
          <Txt variant="body" tone={tone === 'danger' ? 'danger' : 'default'} numberOfLines={2}>{label}</Txt>
          {detail ? <Txt variant="small" tone="muted" numberOfLines={2}>{detail}</Txt> : null}
        </View>
        {tone === 'danger' ? null : (
          <Icon name={external ? 'external-link' : 'chevron-right'} size={17} color={colors.textFaint} />
        )}
      </Pressable>
    </Spot>
  );
}

/** A plain value line (no action): a name and its value on the right, or below when both do not fit on one line. */
export function InfoRow({ icon, label, value }: { icon?: IconName; label: string; value: string }) {
  return (
    <Spot name={label}>
      <View style={styles.info} accessible accessibilityLabel={`${label} ${value}`}>
        {icon ? <IconTile name={icon} /> : null}
        <Txt variant="body" style={{ flexShrink: 1 }}>{label}</Txt>
        <Txt variant="small" tone="muted" style={styles.infoValue} selectable>{value}</Txt>
      </View>
    </Spot>
  );
}

/**
 * 기본값으로 되돌리기 for one screen: a quiet button, then a sheet that names what goes back. `isDefault` disables
 * it when there is nothing to undo.
 */
export function ResetDefaults({ screen, items, isDefault, onReset }: {
  /** The screen's name, for the sheet title. */
  screen: string;
  /** What will be reset, listed in the sheet. */
  items: readonly string[];
  isDefault: boolean;
  onReset: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <Button
        label="기본값으로 되돌리기" kind="ghost" icon="rotate-ccw" disabled={isDefault}
        onPress={() => setConfirming(true)} />
      <ConfirmSheet visible={confirming} onClose={() => setConfirming(false)} title={`${screen} 설정을 되돌릴까요?`}
        message={confirmCopy.reset} items={items} icon={null} confirmLabel="되돌리기"
        onConfirm={() => {
          haptic.success();
          onReset();
        }} />
    </>
  );
}

const styles = StyleSheet.create({
  group: { gap: 6 },
  groupTitle: { paddingHorizontal: space.xs, paddingBottom: 2 },
  groupNote: { paddingHorizontal: space.xs, paddingTop: 2 },
  card: { paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.md },
  listCard: { paddingHorizontal: space.lg, paddingVertical: space.xs },
  iconTile: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  inlineBlock: { paddingVertical: space.sm, gap: space.xs },
  inlineHeader: { flexDirection: 'row', alignItems: 'center', gap: space.lg },
  inlineLabelCol: { flex: 1, minWidth: 0, gap: 2 },
  choiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    minHeight: 54,
    paddingVertical: space.sm,
    paddingHorizontal: space.sm,
    marginHorizontal: -space.sm,
    borderRadius: radius.sm,
  },
  choiceBody: { flex: 1, minWidth: 0, gap: 3 },
  // The value goes under the name when both do not fit on one line, instead of being cut.
  choiceMain: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.sm, rowGap: 4 },
  choiceLabel: { flexShrink: 1 },
  choiceTrailing: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1, marginLeft: 'auto' },
  valueBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill, flexShrink: 1 },
  sheetList: { maxHeight: SHEET_LIST_MAX },
  sheetDesc: { paddingTop: space.md, paddingBottom: space.xs },
  disabledOption: { opacity: 0.45 },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    minHeight: 52,
    paddingVertical: space.sm,
    paddingHorizontal: space.sm,
    marginHorizontal: -space.sm,
    borderRadius: radius.sm,
  },
  toggleBody: { flex: 1, minWidth: 0, gap: 2 },
  link: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    minHeight: 58,
    paddingVertical: space.sm,
    paddingHorizontal: space.sm,
    marginHorizontal: -space.sm,
    borderRadius: radius.sm,
  },
  disabledRow: { opacity: 0.5 },
  linkText: { flex: 1, minWidth: 0, gap: 2 },
  info: {
    flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', alignContent: 'center', columnGap: space.lg, rowGap: space.xs,
    minHeight: 50, paddingVertical: space.sm,
  },
  infoValue: { flexGrow: 1, flexShrink: 1, minWidth: 0, textAlign: 'right' },
});

