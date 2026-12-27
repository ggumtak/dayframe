import { type Href, router } from 'expo-router';
import { type ReactNode, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, TextInput, type TextStyle, View } from 'react-native';

import { Card, Divider, Header, Icon, IconButton, safeBack, Screen, Txt } from '@/components/ui';
import { useProfile, useSession } from '@/data/session';
import { AssistantButton } from '@/features/ai/assistantSource';
import { useScreenContext } from '@/features/keyboard';
import { availableScreens, searchSettings, SETTINGS_DOMAINS, type SettingsHit, settingsScreen } from '@/features/settings/settingsIndex';
import { LinkRow } from '@/features/settings/SettingsKit';
import { hiddenTabs, TAB_ICONS, TAB_LABELS } from '@/features/settings/tabBar';
import { useTabBarConfig } from '@/features/settings/tabBarStore';
import { useSettingsSummaries } from '@/features/settings/useSettingsSummaries';
import { useOtaPending } from '@/features/update/ota';
import { useUpdate } from '@/features/update/useUpdate';
import { deviceTimeZone } from '@/lib/dates';
import { CARD_INSET, radius, space, type, useTheme } from '@/theme';

const ANDROID = Platform.OS === 'android';

/** The page of a hit, opened at the very row that was looked for. */
const hitHref = (hit: SettingsHit) => ({ pathname: hit.route, params: hit.at ? { spot: hit.at } : {} }) as Href;

/**
 * 설정: a search over every setting, the account, and six cards of settings screens. Each row says what its screen is
 * set to now, so most questions are answered without opening it.
 */
export default function Settings() {
  const { colors } = useTheme();
  const [query, setQuery] = useState('');
  const hidden = hiddenTabs(useTabBarConfig());
  const summaries = useSettingsSummaries();
  const update = useUpdate();
  const otaReady = useOtaPending() || update.ota === 'ready';
  const hits = useMemo(() => searchSettings(query, { android: ANDROID }), [query]);
  const screens = useMemo(() => availableScreens(ANDROID), []);

  useScreenContext('settings');

  return (
    <Screen>
      <Header title="설정" right={<AssistantButton />} left={<IconButton name="arrow-left" label="뒤로" onPress={safeBack} />} />
      <View style={styles.searchWrap}>
        <View style={[styles.search, { backgroundColor: colors.surfaceMuted, borderColor: colors.border }]}>
          <Icon name="search" size={16} color={colors.textFaint} />
          <TextInput
            value={query} onChangeText={setQuery} placeholder="설정 검색" placeholderTextColor={colors.textFaint}
            accessibilityLabel="설정 검색" returnKeyType="search" autoCorrect={false}
            onSubmitEditing={() => { if (hits[0]) router.push(hitHref(hits[0])); }}
            style={[type.body as TextStyle, styles.searchInput, { color: colors.text }, Platform.select({ web: { outlineStyle: 'none' } as object, default: {} })]} />
          {query ? (
            <IconButton name="x" label="검색어 지우기" size={16} color={colors.textMuted} onPress={() => setQuery('')} style={styles.clear} />
          ) : null}
        </View>
      </View>

      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        {query.trim() ? (
          hits.length ? (
            <Card style={styles.list}>
              {hits.map((hit, index) => (
                <View key={hit.key}>
                  {index > 0 ? <Divider inset={48} /> : null}
                  <LinkRow icon={hit.icon} label={hit.label} detail={hit.where} href={hitHref(hit)} />
                </View>
              ))}
            </Card>
          ) : (
            <Txt tone="muted" style={{ paddingVertical: space.lg, textAlign: 'center' }}>검색 결과가 없어요.</Txt>
          )
        ) : (
          <>
            {otaReady || update.available ? (
              <Card style={styles.list}>
                <LinkRow
                  icon="download" label={otaReady ? '업데이트 준비됨' : '새 버전 업데이트'}
                  detail={otaReady ? '다시 시작하면 적용돼요.' : update.release ? `버전 ${update.release.version}` : undefined}
                  href="/app-update" />
              </Card>
            ) : null}

            <ProfileCard />

            {hidden.length ? (
              <Group title="숨긴 탭">
                {hidden.map((tab, index) => (
                  <View key={tab}>
                    {index > 0 ? <Divider inset={48} /> : null}
                    <LinkRow icon={TAB_ICONS[tab]} label={TAB_LABELS[tab]} href={`/${tab}` as never} navigate />
                  </View>
                ))}
              </Group>
            ) : null}

            {SETTINGS_DOMAINS.map((domain) => {
              const rows = screens.filter((screen) => screen.domain === domain.id);
              if (!rows.length) return null;
              return (
                <Group key={domain.id} title={domain.title}>
                  {rows.map((screen, index) => (
                    <View key={screen.id}>
                      {index > 0 ? <Divider inset={48} /> : null}
                      <LinkRow icon={screen.icon} label={screen.title} detail={summaries[screen.id]} href={screen.route as never} />
                    </View>
                  ))}
                </Group>
              );
            })}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

/** The account in one card; it opens 계정 (time zone, sync, 로그아웃). */
function ProfileCard() {
  const { colors } = useTheme();
  const { account } = useSession();
  const { data: profile } = useProfile();
  const email = account?.email ?? '';
  const zone = profile?.timezone ?? deviceTimeZone();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={`${settingsScreen('account').title}, ${email}, ${zone}`}
      onPress={() => router.push('/settings/account')}
      style={({ pressed }) => [styles.profile, { backgroundColor: pressed ? colors.surfaceMuted : colors.surface, borderColor: colors.border }]}>
      <View style={[styles.avatar, { backgroundColor: colors.accentSoft }]}>
        <Txt variant="bodyStrong" tone="accent">{email ? email[0].toUpperCase() : '?'}</Txt>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt variant="bodyStrong" numberOfLines={1}>{email || '계정'}</Txt>
        <View style={styles.inline}>
          <Icon name="globe" size={13} color={colors.textMuted} />
          <Txt variant="small" tone="muted" numberOfLines={1}>{zone}</Txt>
        </View>
      </View>
      <Icon name="chevron-right" size={18} color={colors.textFaint} />
    </Pressable>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.group}>
      <Txt variant="eyebrow" tone="muted" accessibilityRole="header" style={styles.groupTitle}>{title}</Txt>
      <Card style={styles.list}>{children}</Card>
    </View>
  );
}

const styles = StyleSheet.create({
  searchWrap: { paddingHorizontal: CARD_INSET, paddingBottom: space.sm },
  search: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm, borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth, paddingLeft: space.md, paddingRight: space.xs, height: 44,
  },
  searchInput: { flex: 1, paddingVertical: 0 },
  clear: { width: 32, height: 32 },
  content: { padding: CARD_INSET, paddingTop: space.xs, gap: space.lg, paddingBottom: space.xxl * 2 },
  group: { gap: 6 },
  groupTitle: { paddingHorizontal: space.xs, paddingBottom: 2 },
  list: { paddingVertical: space.xs },
  profile: {
    flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth,
  },
  avatar: { width: 44, height: 44, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
