import { useRecordSyncStatus } from '@/features/sync/useRecordSync';
import { type Href, router } from 'expo-router';
import { type ReactNode, useMemo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';

import { AiIcon } from '@/components/AiIcon';
import { Button, Card, Divider, FoldHeader, Header, Icon, type IconName, IconButton, Row, Screen, Sheet, Txt } from '@/components/ui';
import { useProfile, useSession } from '@/data/session';
import { AI_ROUTES, useAiKeyStatus } from '@/features/ai';
import { useBackup } from '@/features/backup/useBackup';
import { useAbout } from '@/features/diagnostics/useAbout';
import { useKeyboard, useScreenContext } from '@/features/keyboard';
import { RemindersCard } from '@/features/reminders/RemindersCard';
import { useReminderSettings } from '@/features/reminders/settings';
import { accentPalette, MODE_LABELS } from '@/features/settings/palettes';
import type { PersonalPrefs, StartupTab } from '@/features/settings/prefs';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { hiddenTabs, TAB_ICONS, TAB_LABELS, visibleTabs } from '@/features/settings/tabBar';
import { useTabBarConfig } from '@/features/settings/tabBarStore';
import { useOtaPending } from '@/features/update/ota';
import { useUpdate } from '@/features/update/useUpdate';
import { deviceTimeZone } from '@/lib/dates';
import { radius, space, useTheme } from '@/theme';

const STARTUP_LABELS: Record<StartupTab, string> = {
  index: '오늘',
  rpg: '퀘스트',
  inbox: '목록',
  upcoming: '예정',
  habits: '습관',
  focus: '집중',
  diary: '일기',
  last: '마지막 탭',
};

function summarizePersonalPrefs(prefs: PersonalPrefs): string | undefined {
  const parts: string[] = [];
  if (prefs.dayStartHour > 0) parts.push(`${prefs.dayStartHour}시 시작`);
  if (prefs.startOfWeek === 'sunday') parts.push('일요일');
  if (prefs.timeFormat === '24h') parts.push('24시간');
  if (
    prefs.swipeLeft !== 'complete'
    || prefs.swipeRightPrimary !== 'schedule'
    || prefs.swipeRightSecondary !== 'delete'
  ) {
    parts.push('스와이프');
  }
  if (prefs.todayHabitsPosition === 'top') parts.push('습관 상단');
  else if (prefs.todayHabitsPosition === 'list') parts.push('습관 목록');
  else if (prefs.todayHabitsPosition === 'hidden') parts.push('습관 숨김');
  if (!prefs.singleKeyShortcuts) parts.push('단일 키 끔');
  return parts.length > 0 ? parts.slice(0, 2).join(' · ') : undefined;
}

export default function Settings() {
  const { colors, mode, accent } = useTheme();
  const { account, signOut } = useSession();
  const { data: profile } = useProfile();
  const [confirm, setConfirm] = useState(false);
  const [remindersOpen, setRemindersOpen] = useState(false);
  const personal = usePersonalPrefs();
  const tabBar = useTabBarConfig();
  const hidden = hiddenTabs(tabBar);
  const aiKey = useAiKeyStatus();
  const reminderSettings = useReminderSettings();
  const update = useUpdate();
  const otaReady = useOtaPending() || update.ota === 'ready';
  const [infoOpen, setInfoOpen] = useState(false);
  const { openHelp } = useKeyboard();
  const email = account?.email ?? '';
  const backup = useBackup();

  useScreenContext('settings');

  const personalSummary = useMemo(() => summarizePersonalPrefs(personal), [personal]);

  const tabBarDetail = useMemo(() => {
    const visible = visibleTabs(tabBar).length;
    return personal.startupTab !== 'index' ? `탭 ${visible}개 · ${STARTUP_LABELS[personal.startupTab]}` : `탭 ${visible}개`;
  }, [personal.startupTab, tabBar]);

  const reminderDetail = Platform.OS !== 'android' ? 'Android 전용' : reminderSettings.enabled ? '켜짐' : '꺼짐';

  return (
    <Screen>
      <Header title="설정" left={<IconButton name="arrow-left" label="뒤로" onPress={() => router.back()} />} />
      <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.lg, paddingBottom: space.xxl * 2 }}>
        <Button label={otaReady ? '업데이트 적용' : update.available ? '새 버전 업데이트' : '업데이트 확인'}
          icon="download" kind="secondary" onPress={() => {
            if (!otaReady && !update.available && update.phase.name === 'idle') update.check();
            router.push('/app-update');
          }} />
        <View style={styles.account}>
          <View style={[styles.avatar, { backgroundColor: colors.surfaceMuted }]}>
            <Txt variant="bodyStrong">{email ? email[0].toUpperCase() : '?'}</Txt>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Txt variant="bodyStrong" numberOfLines={1} accessibilityLabel={`이메일 ${email}`}>{email}</Txt>
            <View style={styles.inline}>
              <Icon name="globe" size={13} color={colors.textMuted} />
              <Txt variant="small" tone="muted" numberOfLines={1} accessibilityLabel={`시간대 ${profile?.timezone ?? deviceTimeZone()}`}>
                {profile?.timezone ?? deviceTimeZone()}
              </Txt>
            </View>
          </View>
        </View>

        <Group title="일반">
          <Card style={styles.list}>
            <LinkRow
              icon="sliders"
              label="맞춤 설정"
              detail={personalSummary}
              href="/personalization" />
            <Divider inset={32} />
            <LinkRow
              icon="droplet"
              label="외관"
              detail={`${MODE_LABELS[mode]} · ${accentPalette(accent).label}`}
              href="/appearance" />
            <Divider inset={32} />
            <LinkRow
              icon="sidebar"
              label="탭 바"
              detail={tabBarDetail}
              href="/tab-bar" />
            <Divider inset={32} />
            {Platform.OS === 'android' ? <>
              <LinkRow icon="shield" label="집중 앱 차단" href="/focus-block" />
              <Divider inset={32} />
            </> : null}
            <Row
              icon="command" label="키보드 단축키"
              trailing={<Icon name="chevron-right" size={18} color={colors.textFaint} />}
              onPress={openHelp} />
          </Card>
        </Group>

        <View style={{ gap: space.xs }}>
          <View style={{ marginHorizontal: -space.lg, marginTop: -space.md }}>
            <FoldHeader
              title="알림"
              titleTone="muted"
              detail={reminderDetail}
              open={remindersOpen}
              onToggle={() => setRemindersOpen((open) => !open)}
              label="알림 설정" />
          </View>
          {remindersOpen ? <RemindersCard /> : null}
        </View>

        <Group title="도구">
          <Card style={styles.list}>
            <LinkRow leading={<AiIcon size={18} color={colors.textMuted} />} label="AI 비서" detail={aiKey.ready && !aiKey.hasKey ? 'API 키 필요' : undefined} href={AI_ROUTES.hub} />
            <Divider inset={32} />
            <LinkRow icon="cpu" label="AI 연결" href="/ai" />
            <Divider inset={32} />
            <LinkRow icon="check-circle" label="완료 기록" href="/completed" />
            <Divider inset={32} />
            <LinkRow icon="star" label="습관 갤러리" href="/routines" />
          </Card>
        </Group>

        {hidden.length ? (
          <Group title="숨긴 탭">
            <Card style={styles.list}>
              {hidden.map((tab, index) => (
                <View key={tab}>
                  {index > 0 ? <Divider inset={32} /> : null}
                  <LinkRow icon={TAB_ICONS[tab]} label={TAB_LABELS[tab]} href={`/${tab}`} navigate />
                </View>
              ))}
            </Card>
          </Group>
        ) : null}

        <Group title="계정">
          <Card style={styles.list}>
            <Row icon="log-out" label="로그아웃" tone="danger" onPress={() => setConfirm(true)} />
          </Card>
        </Group>

        <Group title="백업">
          <Card style={styles.list}>
            <Row
              icon="upload" label="백업 내보내기" detail={backup.exporting ? '저장 중' : undefined}
              onPress={backup.exporting ? undefined : backup.exportNow} />
            <Divider inset={32} />
            <Row
              icon="download" label="백업 가져오기" detail={backup.importing ? '복원 중' : undefined}
              onPress={backup.importing ? undefined : backup.pick} />
          </Card>
        </Group>

        <View>
          <FoldHeader title="앱 정보" open={infoOpen} onToggle={() => setInfoOpen(!infoOpen)} label="앱 정보" />
          {infoOpen ? <Diagnostics /> : null}
        </View>
      </ScrollView>

      <Sheet visible={!!backup.pending} onClose={backup.cancel} title="백업을 가져올까요?">
        <Txt tone="muted" style={{ marginBottom: space.lg }}>
          {backup.pending}
        </Txt>
        <View style={{ gap: space.sm }}>
          <Button label="가져오기" kind="secondary" icon="download" loading={backup.importing} onPress={backup.confirm} />
          <Button label="취소" kind="ghost" disabled={backup.importing} onPress={backup.cancel} />
        </View>
      </Sheet>

      <Sheet visible={confirm} onClose={() => setConfirm(false)} title="로그아웃할까요?">
        <Txt tone="muted" style={{ marginBottom: space.lg }}>
          로그아웃하면 이 기기의 미동기화 데이터와 캐시가 지워집니다.
        </Txt>
        <View style={{ gap: space.sm }}>
          <Button
            label="로그아웃" kind="danger"
            onPress={() => {
              setConfirm(false);
              void signOut();
            }} />
          <Button label="취소" kind="secondary" onPress={() => setConfirm(false)} />
        </View>
      </Sheet>
    </Screen>
  );
}

function Diagnostics() {
  const records = useRecordSyncStatus();
  const about = useAbout();
  return (
    <Card style={styles.list}>
      <Row icon="package" label="실행 중인 업데이트" detail={about.update} />
      <Divider inset={32} />
      <Row icon="book-open" label="일기 · 개인 기록 동기화" detail={records} />
      <Divider inset={32} />
      <Row icon="refresh-cw" label="마지막 동기화" detail={about.lastSync} />
      <Divider inset={32} />
      {Platform.OS === 'android' ? <>
        <Row icon="clock" label="상태바 타이머" detail={about.chip} onPress={about.openChipSettings} />
        <Divider inset={32} />
      </> : null}
      <Row icon="copy" label="오류 기록 복사" detail={`${about.errorCount}개`} onPress={about.copyLog} />
    </Card>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ gap: space.sm }}>
      <Txt variant="eyebrow" tone="muted" accessibilityRole="header">{title}</Txt>
      {children}
    </View>
  );
}

/**
 * A settings row that opens another screen. `navigate` is for tab screens: it goes to the tab inside the
 * existing tab navigator, the way the habit screen opens 집중, rather than pushing a second copy.
 */
function LinkRow({ icon, leading, label, detail, href, navigate }: {
  icon?: IconName; leading?: ReactNode; label: string; detail?: string; href: Href; navigate?: boolean;
}) {
  const { colors } = useTheme();
  const open = () => (navigate ? router.navigate(href) : router.push(href));
  return (
    <Row
      icon={icon} leading={leading} label={label} detail={detail}
      trailing={<Icon name="chevron-right" size={18} color={colors.textFaint} />}
      onPress={open} />
  );
}

const styles = StyleSheet.create({
  account: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  avatar: { width: 44, height: 44, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  list: { paddingVertical: space.xs },
});
