import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Chip, Icon, type IconName, Txt } from '@/components/ui';
import { useScreenContext } from '@/features/keyboard';
import { groupDefaults, groupIsDefault, type StartupTab } from '@/features/settings/prefs';
import { setPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { ResetDefaults, SettingsGroup, SettingsPage } from '@/features/settings/SettingsKit';
import {
  DEFAULT_TAB_BAR, fitTabs, isDefaultTabBar, moveTab, setTabHidden, TAB_ICONS, TAB_LABELS, type MovableTab, visibleTabs,
} from '@/features/settings/tabBar';
import { setTabBarConfig, useTabBarConfig } from '@/features/settings/tabBarStore';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

const STARTUP_TAB_OPTIONS: readonly { value: StartupTab; label: string; icon: IconName }[] = [
  { value: 'index', label: TAB_LABELS.index, icon: TAB_ICONS.index },
  { value: 'inbox', label: TAB_LABELS.inbox, icon: TAB_ICONS.inbox },
  { value: 'upcoming', label: TAB_LABELS.upcoming, icon: TAB_ICONS.upcoming },
  { value: 'habits', label: TAB_LABELS.habits, icon: TAB_ICONS.habits },
  { value: 'focus', label: TAB_LABELS.focus, icon: TAB_ICONS.focus },
  { value: 'growth', label: TAB_LABELS.growth, icon: TAB_ICONS.growth },
  { value: 'skin', label: TAB_LABELS.skin, icon: TAB_ICONS.skin },
  { value: 'workout', label: TAB_LABELS.workout, icon: TAB_ICONS.workout },
  { value: 'diary', label: TAB_LABELS.diary, icon: TAB_ICONS.diary },
  { value: 'last', label: '마지막 탭', icon: 'rotate-ccw' },
];

/** 탭 바 및 시작 화면: which tabs sit in the bottom bar and in what order (할 일 always first), and where the app opens. */
export default function TabBarSettings() {
  const { colors } = useTheme();
  const config = useTabBarConfig();
  const personalPrefs = usePersonalPrefs();
  const last = config.order.length - 1;
  useScreenContext('settings');

  return (
    <SettingsPage title="탭 바 및 시작 화면">
      <BarPreview />

      <SettingsGroup title="탭 구성" list>
        <View
          accessible
          accessibilityLabel={`${TAB_LABELS.index} 탭, 고정`}
          style={styles.row}>
          <View style={styles.leadingSlot}>
            <Icon name="lock" size={16} color={colors.textFaint} />
          </View>
          <Icon name={TAB_ICONS.index} size={20} color={colors.textMuted} />
          <Txt style={{ flex: 1 }}>{TAB_LABELS.index}</Txt>
          <Txt variant="small" tone="faint">고정</Txt>
        </View>
        {config.order.map((tab, index) => {
          const hidden = config.hidden.includes(tab);
          const label = TAB_LABELS[tab];
          return (
            <View key={tab} style={[styles.row, { borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
              <Pressable
                accessibilityRole="switch" accessibilityLabel={`${label} 탭 표시`} accessibilityState={{ checked: !hidden }}
                hitSlop={6}
                onPress={() => {
                  haptic.tap();
                  const hiding = !hidden;
                  setTabBarConfig(setTabHidden(config, tab, hiding));
                  if (hiding && personalPrefs.startupTab === tab) {
                    setPersonalPrefs({ startupTab: 'index' });
                    showToast(`${label} 탭을 숨겨 시작 화면을 할 일로 바꿨습니다.`);
                  }
                }}
                style={({ pressed }) => [styles.toggle, pressed && { opacity: 0.6 }]}>
                <View style={styles.leadingSlot}>
                  <Icon name={hidden ? 'circle' : 'check-circle'} size={22} color={hidden ? colors.textFaint : colors.accentText} />
                </View>
                <Icon name={TAB_ICONS[tab]} size={20} color={hidden ? colors.textFaint : colors.textMuted} />
                <Txt tone={hidden ? 'faint' : 'default'} style={{ flex: 1 }}>{label}</Txt>
                {hidden ? <Txt variant="small" tone="faint">숨김</Txt> : null}
              </Pressable>
              <MoveButton tab={tab} label={label} direction={-1} disabled={index === 0} />
              <MoveButton tab={tab} label={label} direction={1} disabled={index === last} />
            </View>
          );
        })}
      </SettingsGroup>

      <SettingsGroup title="시작 화면">
        <View style={styles.chipWrap}>
          {STARTUP_TAB_OPTIONS.map((option) => {
            const selected = personalPrefs.startupTab === option.value;
            // A hidden tab cannot be where the app opens (one already chosen stays shown as chosen).
            const hiddenTab = option.value !== 'last' && option.value !== 'index' && config.hidden.includes(option.value);
            return (
              <Chip
                key={option.value}
                icon={option.icon}
                label={option.label}
                selected={selected}
                disabled={hiddenTab && !selected}
                onPress={() => setPersonalPrefs({ startupTab: option.value })}
              />
            );
          })}
        </View>
      </SettingsGroup>

      <ResetDefaults
        screen="탭 바 및 시작 화면" items={['탭 구성', '탭 순서', '시작 화면']}
        isDefault={isDefaultTabBar(config) && groupIsDefault(personalPrefs, 'tabBar')}
        onReset={() => {
          setTabBarConfig(DEFAULT_TAB_BAR);
          setPersonalPrefs(groupDefaults('tabBar'));
          showToast('탭 바 및 시작 화면을 기본값으로 되돌렸습니다.');
        }} />
    </SettingsPage>
  );
}

function MoveButton({ tab, label, direction, disabled }: { tab: MovableTab; label: string; direction: -1 | 1; disabled: boolean }) {
  const { colors } = useTheme();
  const config = useTabBarConfig();
  const name: IconName = direction < 0 ? 'chevron-up' : 'chevron-down';
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={`${label} 탭 ${direction < 0 ? '앞으로' : '뒤로'} 이동`}
      accessibilityState={{ disabled }} disabled={disabled} hitSlop={6}
      onPress={() => {
        haptic.tap();
        setTabBarConfig(moveTab(config, tab, direction));
      }}
      style={({ pressed }) => [styles.move, pressed && { backgroundColor: colors.surfaceMuted }]}>
      <Icon name={name} size={20} color={disabled ? colors.border : colors.textMuted} />
    </Pressable>
  );
}

/** The bar as it will look (icon and label, the first one selected, as in the real bar), so a change shows before going back. */
function BarPreview() {
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const { bar, more } = fitTabs(visibleTabs(useTabBarConfig()), width, fontScale);
  const tabs = [...bar, ...(more.length ? ['more' as const] : [])];
  return (
    <View
      accessible accessibilityLabel={`탭 바 미리보기: ${tabs.map((tab) => tab === 'more' ? '더' : TAB_LABELS[tab]).join(', ')}`}
      style={[styles.preview, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      {tabs.map((tab, index) => (
        <View key={tab} style={styles.previewTab}>
          <Icon name={tab === 'more' ? 'more-horizontal' : TAB_ICONS[tab]} size={20} color={index === 0 ? colors.accentText : colors.textFaint} />
          <Txt
            variant="caption" tone={index === 0 ? 'accent' : 'faint'} numberOfLines={1}
            style={[styles.previewLabel, index === 0 && { fontWeight: '700' }]}>
            {tab === 'more' ? '더' : TAB_LABELS[tab]}
          </Txt>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52 },
  leadingSlot: { width: 22, alignItems: 'center', justifyContent: 'center' },
  toggle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52 },
  move: { width: 36, height: 36, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  // Mirrors the real bar: tabs share the width but stop growing, so a short bar stays centred.
  preview: {
    flexDirection: 'row', justifyContent: 'center', alignItems: 'center', height: 58, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth,
  },
  previewTab: { flex: 1, maxWidth: 112, alignItems: 'center', gap: 2 },
  previewLabel: { fontSize: 10, lineHeight: 12 },
});
