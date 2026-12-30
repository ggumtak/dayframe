import { router } from 'expo-router';
import { useState } from 'react';
import { PixelRatio, Pressable, type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native';

import { Icon, Row, Txt } from '@/components/ui';
import { useHabitMetaMap } from '@/features/habits/habitMeta';
import { AppPickerSheet } from '@/features/routineRun/AppPicker';
import { haptic } from '@/lib/haptics';
import { useLayout } from '@/lib/layoutContext';
import { radius, space, useTheme } from '@/theme';

import { appLinkCopy as copy } from './copy';
import { appLinksAvailable, openHabitApp, openTaskApp } from './launch';
import { appName, habitApps, type LinkedApp } from './model';
import { setTaskApp, useTaskApp } from './taskApps';

/** Opens a linked app and nothing else: beside ▶ on a row, with the app's name under the icon to say what it opens. */
export function OpenAppButton({ link, onPress, onPressIn, muted, style }: {
  link: LinkedApp; onPress: () => void; onPressIn?: () => void; muted?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={copy.openLabel(appName(link))} onPressIn={onPressIn}
      onPress={(event) => {
        event.stopPropagation();
        onPress();
      }}
      style={({ pressed }) => [styles.button, styles.named, style, pressed && { backgroundColor: colors.surfaceMuted }]}>
      <Icon name="external-link" size={17} color={muted ? colors.textFaint : colors.textMuted} />
      <Txt variant="small" tone={muted ? 'faint' : 'muted'} numberOfLines={1} maxFontSizeMultiplier={1.1} style={styles.name}>{appName(link)}</Txt>
    </Pressable>
  );
}

/** The same on a line of its own: a habit card has no room beside ▶ without cutting the habit's name. */
export function OpenAppLine({ link, onPress }: { link: LinkedApp; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={copy.openLabel(appName(link))}
      onPress={(event) => {
        event.stopPropagation();
        onPress();
      }}
      style={({ pressed }) => [styles.openLine, { borderColor: colors.border }, pressed && { backgroundColor: colors.surfaceMuted }]}>
      <Icon name="external-link" size={17} color={colors.textMuted} />
      <Txt variant="small" tone="muted" numberOfLines={2} style={styles.value}>{copy.open(appName(link))}</Txt>
    </Pressable>
  );
}

/** Two buttons side by side would cut a habit row's name on a narrow screen or with large text. */
export function useRoomForAppButton(): boolean {
  const { column } = useLayout();
  return column.width / Math.max(1, PixelRatio.getFontScale()) >= 340;
}

function OpenAppRow({ link, onPress }: { link: LinkedApp; onPress: () => void }) {
  return (
    <Row
      icon="external-link" label={copy.open(appName(link))} detail={copy.openOnly} detailBelow
      onPress={() => {
        haptic.tap();
        onPress();
      }} />
  );
}

/** The app of a task on its own screen: choose it, change it, clear it, open it. */
export function TaskAppRow({ taskId, checkOnly }: { taskId: string; checkOnly: boolean }) {
  const { colors } = useTheme();
  const link = useTaskApp(taskId);
  const [picking, setPicking] = useState(false);
  if (!appLinksAvailable) return null;
  const value = link ? appName(link) : copy.none;
  return (
    <View>
      <View style={styles.line}>
        <Pressable
          accessibilityRole="button" accessibilityLabel={`${copy.link}, ${value}`}
          onPress={() => {
            haptic.tap();
            setPicking(true);
          }}
          style={({ pressed }) => [styles.link, pressed && { backgroundColor: colors.surfaceMuted }]}>
          <Icon name="smartphone" size={20} color={link ? colors.accentText : colors.textMuted} />
          <View style={styles.text}>
            <View style={styles.names}>
              <Txt>{copy.link}</Txt>
              <Txt variant="small" tone={link ? 'accent' : 'muted'} numberOfLines={2} style={styles.value}>{value}</Txt>
            </View>
            {link && !checkOnly ? <Txt variant="caption" tone="muted">{copy.onStart}</Txt> : null}
          </View>
          <Icon name="chevron-right" size={16} color={colors.textFaint} />
        </Pressable>
        {link ? (
          <Pressable
            accessibilityRole="button" accessibilityLabel={copy.unlink}
            onPress={() => {
              haptic.tap();
              setTaskApp(taskId, undefined);
            }}
            style={({ pressed }) => [styles.button, pressed && { backgroundColor: colors.surfaceMuted }]}>
            <Icon name="x" size={16} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </View>
      {link ? <OpenAppRow link={link} onPress={() => openTaskApp(taskId)} /> : null}
      <AppPickerSheet
        visible={picking} title={copy.pick} selected={link ? [link.app] : undefined} onClose={() => setPicking(false)}
        onPick={(app) => {
          haptic.success();
          setTaskApp(taskId, { app: app.package, appLabel: app.label });
          setPicking(false);
        }} />
    </View>
  );
}

/** The open row of a task's menu, when it has an app. `run` closes the menu first. */
export function TaskAppMenuRow({ taskId, run }: { taskId: string; run: (act: () => void) => void }) {
  const link = useTaskApp(taskId);
  return appLinksAvailable && link ? <OpenAppRow link={link} onPress={() => run(() => openTaskApp(taskId))} /> : null;
}

/** One open row for each app of a habit. Without any, `linkable` leads to the habit's screen, where one is chosen. */
export function HabitAppRows({ habitId, linkable = false, onLeave }: { habitId: string; linkable?: boolean; onLeave?: () => void }) {
  const links = habitApps(useHabitMetaMap()[habitId]);
  if (!appLinksAvailable) return null;
  if (!links.length) {
    return linkable ? (
      <Row
        icon="smartphone" label={copy.linkHabit}
        onPress={() => {
          haptic.tap();
          onLeave?.();
          router.push({ pathname: '/habit/[id]', params: { id: habitId, part: 'run' } });
        }} />
    ) : null;
  }
  return links.map(link => (
    <OpenAppRow
      key={link.app} link={link}
      onPress={() => {
        onLeave?.();
        openHabitApp(habitId, link);
      }} />
  ));
}

const styles = StyleSheet.create({
  button: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm, flexShrink: 0 },
  named: { width: 56, gap: 2 },
  name: { maxWidth: 54, textAlign: 'center' },
  openLine: {
    minHeight: 48, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: space.sm, maxWidth: '100%',
    paddingHorizontal: space.md, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.sm,
  },
  line: { flexDirection: 'row', alignItems: 'center' },
  link: { flex: 1, minWidth: 0, minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: space.md, borderRadius: radius.sm },
  text: { flex: 1, minWidth: 0, paddingVertical: space.xs },
  names: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: space.sm },
  value: { flexShrink: 1 },
});
