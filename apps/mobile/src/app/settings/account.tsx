import { onlineManager } from '@tanstack/react-query';
import { useState, useSyncExternalStore } from 'react';
import { View } from 'react-native';

import { Button, Divider, Row, Sheet, Txt } from '@/components/ui';
import { usePendingWriteCount, useWritesStalled } from '@/data/client';
import { useProfile, useSession } from '@/data/session';
import { useAbout } from '@/features/diagnostics/useAbout';
import { useScreenContext } from '@/features/keyboard';
import { InfoRow, SettingsGroup, SettingsPage } from '@/features/settings/SettingsKit';
import { useRecordSyncStatus } from '@/features/sync/useRecordSync';
import { deviceTimeZone } from '@/lib/dates';
import { space } from '@/theme';

/** 계정: who is signed in, the account's time zone, how sync stands, and 로그아웃. */
export default function Account() {
  const { account, signOut } = useSession();
  const { data: profile } = useProfile();
  const [confirm, setConfirm] = useState(false);
  const online = useSyncExternalStore((notify) => onlineManager.subscribe(notify), () => onlineManager.isOnline(), () => true);
  const pending = usePendingWriteCount();
  const stalled = useWritesStalled();
  const about = useAbout();
  const records = useRecordSyncStatus();
  useScreenContext('settings');

  const zone = profile?.timezone ?? deviceTimeZone();
  const device = deviceTimeZone();
  const sync = !online ? '오프라인' + (pending > 0 ? ` · 대기 ${pending}` : '')
    : stalled ? '동기화 지연' : pending > 0 ? `보내는 중 ${pending}` : '최신';

  return (
    <SettingsPage title="계정">
      <SettingsGroup title="계정" list>
        <InfoRow icon="mail" label="이메일" value={account?.email ?? ''} />
        <Divider inset={32} />
        <InfoRow icon="globe" label="시간대" value={zone === device ? zone : `${zone} (이 기기 ${device})`} />
      </SettingsGroup>

      <SettingsGroup title="동기화" list>
        <InfoRow icon="cloud" label="할 일 · 습관" value={sync} />
        <Divider inset={32} />
        <InfoRow icon="refresh-cw" label="마지막 동기화" value={about.lastSync} />
        <Divider inset={32} />
        <InfoRow icon="book-open" label="일기 · 개인 기록" value={records} />
      </SettingsGroup>

      <SettingsGroup list>
        <Row icon="log-out" label="로그아웃" tone="danger" onPress={() => setConfirm(true)} />
      </SettingsGroup>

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
    </SettingsPage>
  );
}
