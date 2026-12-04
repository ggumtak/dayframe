import { type Href, router } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import {
  AppSwitch, Button, Card, Chip, Header, Icon, type IconName, IconButton, safeBack, Screen, Sheet, Txt,
} from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { CARD_INSET, space, useTheme } from '@/theme';

/** A pushed settings screen: title with a back arrow, and its groups in a scroll view. */
export function SettingsPage({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <Screen>
      <Header title={title} left={<IconButton name="arrow-left" label="뒤로" onPress={safeBack} />} right={right} />
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: CARD_INSET, paddingTop: space.xs, gap: space.lg, paddingBottom: space.xxl * 2 }}>
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

/** A named group of settings in one card; `list` packs rows edge to edge (link rows), otherwise blocks get room. */
export function SettingsGroup({ title, children, note, list }: { title?: string; children: ReactNode; note?: string; list?: boolean }) {
  return (
    <View style={{ gap: space.sm }}>
      {title ? <Txt variant="eyebrow" tone="muted" accessibilityRole="header" style={styles.groupTitle}>{title}</Txt> : null}
      <Card style={list ? styles.listCard : styles.card}>{children}</Card>
      {note ? <Txt variant="small" tone="muted" style={styles.groupTitle}>{note}</Txt> : null}
    </View>
  );
}

/** A setting with a few named values: its label, the values as chips, and an optional line under them. */
export function ChoiceBlock<T extends string | number | null>({ label, description, options, value, onChange, disabled }: {
  label: string;
  description?: string;
  options: readonly { value: T; label: string; icon?: IconName }[];
  value: T;
  onChange: (value: T) => void;
  /** Values that cannot be chosen right now (taken by another setting). */
  disabled?: readonly T[];
}) {
  return (
    <View style={styles.block} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <Txt variant="body">{label}</Txt>
      <View style={styles.chips}>
        {options.map((option) => {
          const off = !!disabled?.includes(option.value) && option.value !== value;
          return (
            <Chip
              key={String(option.value)} label={option.label} icon={option.icon} selected={!off && value === option.value}
              disabled={off} onPress={() => onChange(option.value)} />
          );
        })}
      </View>
      {description ? <Txt variant="small" tone="muted">{description}</Txt> : null}
    </View>
  );
}

/** An on/off setting; the whole line toggles it. */
export function ToggleRow({ label, description, value, onValueChange }: {
  label: string; description?: string; value: boolean; onValueChange: (next: boolean) => void;
}) {
  return (
    <View style={{ gap: 2 }}>
      <Pressable
        accessibilityRole="switch" accessibilityLabel={label} accessibilityState={{ checked: value }}
        onPress={() => {
          haptic.tap();
          onValueChange(!value);
        }}
        style={styles.toggleRow}>
        <Txt variant="body" style={{ flex: 1 }}>{label}</Txt>
        <AppSwitch label={label} value={value} onValueChange={onValueChange} />
      </Pressable>
      {description ? <Txt variant="small" tone="muted">{description}</Txt> : null}
    </View>
  );
}

/**
 * A row that opens a screen: icon, its name, and under the name what it is set to now (one line, cut at the end), so
 * a long name never pushes the value off a narrow phone.
 */
export function LinkRow({ icon, leading, label, detail, href, onPress, navigate, external }: {
  icon?: IconName; leading?: ReactNode; label: string; detail?: string; href?: Href; onPress?: () => void;
  /** For a tab: go to it inside the tab navigator instead of pushing a second copy. */
  navigate?: boolean;
  /** Opens something outside the app (the phone's settings). */
  external?: boolean;
}) {
  const { colors } = useTheme();
  const open = onPress ?? (() => {
    if (!href) return;
    if (navigate) router.navigate(href);
    else router.push(href);
  });
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={detail ? `${label}, ${detail}` : label} onPress={open}
      style={({ pressed }) => [styles.link, pressed && { backgroundColor: colors.surfaceMuted }]}>
      {leading ?? (icon ? <Icon name={icon} size={20} color={colors.textMuted} /> : null)}
      <View style={styles.linkText}>
        <Txt variant="body" numberOfLines={1}>{label}</Txt>
        {detail ? <Txt variant="small" tone="muted" numberOfLines={1}>{detail}</Txt> : null}
      </View>
      <Icon name={external ? 'external-link' : 'chevron-right'} size={18} color={colors.textFaint} />
    </Pressable>
  );
}

/** A plain value line (no action): a name and its value on the right. */
export function InfoRow({ icon, label, value }: { icon?: IconName; label: string; value: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.info} accessible accessibilityLabel={`${label} ${value}`}>
      {icon ? <Icon name={icon} size={20} color={colors.textMuted} /> : null}
      <Txt variant="body" style={{ flexShrink: 0 }}>{label}</Txt>
      <Txt variant="small" tone="muted" numberOfLines={1} style={styles.infoValue} selectable>{value}</Txt>
    </View>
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
      <Sheet visible={confirming} onClose={() => setConfirming(false)} title={`${screen} 설정을 되돌릴까요?`}>
        <Txt tone="muted" style={{ marginBottom: space.lg }}>
          {items.join(', ')}만 기본값으로 돌아가요. 다른 화면의 설정은 그대로예요.
        </Txt>
        <View style={{ gap: space.sm }}>
          <Button
            label="되돌리기" kind="danger"
            onPress={() => {
              setConfirming(false);
              haptic.success();
              onReset();
            }} />
          <Button label="취소" kind="secondary" onPress={() => setConfirming(false)} />
        </View>
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  groupTitle: { paddingHorizontal: space.xs },
  card: { paddingVertical: space.md, gap: space.md },
  listCard: { paddingVertical: space.xs },
  block: { gap: space.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 40 },
  link: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56, paddingVertical: space.sm },
  linkText: { flex: 1, gap: 1 },
  info: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 48 },
  infoValue: { flex: 1, textAlign: 'right' },
});
