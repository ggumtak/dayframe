import { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, View } from 'react-native';

import { Button, Card, Chip, Divider, Header, Icon, IconButton, safeBack, Screen, Txt } from '@/components/ui';
import { QuietSetting } from '@/features/focusGuard/QuietSetting';
import { apps, guard, guardSettings, scopes } from '@/features/focusGuard/settings';
import { useScreenContext } from '@/features/keyboard';
import { AppPickerSheet } from '@/features/routineRun/AppPicker';
import { routineApps } from '@/features/routineRun/store';
import { setPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { ToggleRow } from '@/features/settings/SettingsKit';
import { Spot, SpotScroll } from '@/features/settings/Spot';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { CARD_INSET, space, useTheme } from '@/theme';

/** One of the screen's two parts: blocking apps while focusing, and the apps a routine run lets through. */
function Section({ title }: { title: string }) {
  return (
    <Spot name={title}>
      <Txt variant="eyebrow" tone="muted" accessibilityRole="header" style={styles.sectionTitle}>
        {title}
      </Txt>
    </Spot>
  );
}

const allAppKeys = Object.keys(apps);

/** 앱 차단 · 루틴 허용 앱 (Android): what is blocked while focusing, and what a routine run allows and hides. */
export default function FocusBlock() {
  const { colors } = useTheme();
  useScreenContext('settings');
  const settings = guardSettings.useValue();
  const { focusBlockUntilRoutinesDone } = usePersonalPrefs();
  const [enabled, setEnabled] = useState(() => guard?.isEnabled() ?? false);
  const allowed = routineApps.useValue();
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      setEnabled(guard?.isEnabled() ?? false);
    });
    return () => sub.remove();
  }, []);

  function toggle(field: keyof typeof settings, key: string) {
    guardSettings.set((previous) => {
      const list = previous[field];
      return { ...previous, [field]: list.includes(key) ? list.filter((item) => item !== key) : [...list, key] };
    });
  }

  const allAppsSelected = settings.apps.length === allAppKeys.length;

  return (
    <Screen>
      <Header title="앱 차단 · 루틴 허용 앱" wrapTitle left={<IconButton name="arrow-left" label="뒤로" onPress={safeBack} />} />
      <SpotScroll contentContainerStyle={styles.scroll}>
        <Section title="집중 중 차단할 앱" />
        <Card style={styles.card}>
          <View style={styles.cardHead}>
            <Icon name={enabled ? 'shield' : 'shield-off'} size={18} color={enabled ? colors.accentText : colors.textMuted} />
            <Txt variant="bodyStrong" style={{ flex: 1 }}>
              {enabled ? '이 기기에서 차단 켜짐' : '이 기기에서 차단 꺼짐'}
            </Txt>
          </View>
          <Txt variant="small" tone="muted">
            {enabled
              ? '차단 중에 선택한 앱을 열면 홈으로 돌아가요.'
              : '접근성 설정에서 ‘Dayframe 집중 앱 차단’을 켜 주세요.'}
          </Txt>
          <Button
            label="접근성 설정 열기"
            kind="secondary"
            onPress={() => {
              try {
                if (guard) guard.openSettings();
                else showToast('Android 앱에서 사용할 수 있어요.', { why: 'blocked' });
              } catch {
                showToast('휴대폰 접근성 설정에서 Dayframe 집중 앱 차단을 선택해 주세요.', { why: 'blocked' });
              }
            }} />
        </Card>

        <Card style={styles.card}>
          <View style={styles.cardHead}>
            <Txt variant="bodyStrong">차단할 앱</Txt>
            <Txt variant="meta" tone="faint" tabular>{settings.apps.length}</Txt>
            <View style={{ flex: 1 }} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={allAppsSelected ? '차단할 앱 모두 해제' : '차단할 앱 모두 선택'}
              hitSlop={8}
              onPress={() => {
                haptic.tap();
                guardSettings.set((prev) => ({ ...prev, apps: allAppsSelected ? [] : [...allAppKeys] }));
              }}>
              <Txt variant="caption" tone="accent" style={{ fontWeight: '600' }}>
                {allAppsSelected ? '모두 해제' : '모두 선택'}
              </Txt>
            </Pressable>
          </View>
          <View style={styles.chipWrap}>
            {Object.entries(apps).map(([key, label]) => (
              <Chip key={key} label={label} selected={settings.apps.includes(key)} onPress={() => toggle('apps', key)} />
            ))}
          </View>
        </Card>

        <Card style={styles.card}>
          <View style={styles.cardHead}>
            <Txt variant="bodyStrong">차단할 때</Txt>
            <Txt variant="meta" tone="faint" tabular>{settings.scopes.length}</Txt>
          </View>
          <View style={styles.chipWrap}>
            {Object.entries(scopes).map(([key, label]) => (
              <Chip key={key} label={label} selected={settings.scopes.includes(key)} onPress={() => toggle('scopes', key)} />
            ))}
          </View>
          <Txt variant="small" tone="muted">짧은 휴식에는 유지되고, 긴 휴식이 시작되거나 뽀모도로가 끝나면 풀려요.</Txt>
          <Divider />
          <ToggleRow
            label="오늘 루틴 완료까지 계속 차단"
            value={focusBlockUntilRoutinesDone}
            description={focusBlockUntilRoutinesDone
              ? '오늘 루틴을 다 마칠 때까지 차단해요 (긴 휴식 제외).'
              : '뽀모도로·루틴을 실행할 때만 차단해요.'}
            onValueChange={(next) => setPersonalPrefs({ focusBlockUntilRoutinesDone: next })} />
        </Card>

        <Section title="허용 앱 · 집중 · 루틴 중 알림" />
        <Card style={styles.card}>
          <View style={styles.cardHead}>
            <Txt variant="bodyStrong">허용 앱</Txt>
            {allowed.length > 0 ? <Txt variant="meta" tone="faint" tabular>{allowed.length}</Txt> : null}
          </View>
          <Txt variant="small" tone="muted">루틴 중 열 수 있고 집중·루틴 중에도 알림을 받을 앱이에요.</Txt>
          <View style={styles.chipWrap}>
            {allowed.map((app) => (
              <Chip
                key={app.package} icon="x" label={app.label} selected
                accessibilityLabel={`${app.label} 허용 앱에서 빼기`}
                onPress={() => routineApps.set((list) => list.filter((item) => item.package !== app.package))} />
            ))}
            <Chip icon="plus" label="앱 추가" onPress={() => setPicking(true)} />
          </View>
        </Card>
        <Card style={styles.card}>
          <QuietSetting />
        </Card>
      </SpotScroll>
      <AppPickerSheet
        visible={picking}
        multi
        title="루틴 중에 열어도 되는 앱"
        selected={allowed.map((app) => app.package)}
        onPick={(app) => routineApps.set((list) => (list.some((item) => item.package === app.package)
          ? list.filter((item) => item.package !== app.package)
          : [...list, { package: app.package, label: app.label }]))}
        onClose={() => setPicking(false)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: CARD_INSET, paddingTop: space.xs, gap: space.md, paddingBottom: space.xxl * 2 },
  sectionTitle: { marginTop: space.sm, paddingHorizontal: space.xs },
  card: { gap: space.sm },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
