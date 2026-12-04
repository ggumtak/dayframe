import { onlineManager } from '@tanstack/react-query';
import { useState, useSyncExternalStore } from 'react';
import { View } from 'react-native';

import { Button, Divider, Row, Sheet, Txt } from '@/components/ui';
import { queryClient, resumeWrites, usePendingWriteCount, useWritesStalled } from '@/data/client';
import { keys } from '@/data/keys';
import { useProfile, useSession } from '@/data/session';
import { useAbout } from '@/features/diagnostics/useAbout';
import { useScreenContext } from '@/features/keyboard';
import { InfoRow, SettingsGroup, SettingsPage } from '@/features/settings/SettingsKit';
import { useRecordSyncStatus } from '@/features/sync/useRecordSync';
import { api, errorMessage } from '@/lib/api';
import { deviceTimeZone } from '@/lib/dates';
import { withJosa } from '@/lib/josa';
import { showToast } from '@/lib/toast';
import { space } from '@/theme';

/** 계정: who is signed in, the account's time zone, how sync stands, and 로그아웃. */
export default function Account() {
  const { account, signOut } = useSession();
  const { data: profile } = useProfile();
  const [confirm, setConfirm] = useState(false);
  const [updatingZone, setUpdatingZone] = useState(false);
  const [syncing, setSyncing] = useState(false);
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

  const handleUpdateTimeZone = async () => {
    if (updatingZone) return;
    if (!online) {
      showToast('오프라인 상태에서는 시간대를 변경할 수 없습니다.', { tone: 'error' });
      return;
    }
    setUpdatingZone(true);
    try {
      const updated = await api.updateMe({ timezone: device });
      queryClient.setQueryData(keys.me, updated);
      showToast(`시간대를 ${withJosa(device, '으로/로')} 변경했습니다.`);
    } catch (error) {
      showToast(errorMessage(error), { tone: 'error' });
    } finally {
      setUpdatingZone(false);
    }
  };

  const handleSyncNow = async () => {
    if (syncing) return;
    if (!online) {
      showToast('오프라인 상태에서는 동기화할 수 없습니다.', { tone: 'error' });
      return;
    }
    setSyncing(true);
    try {
      await resumeWrites();
      await queryClient.refetchQueries({ predicate: (query) => query.queryKey[0] !== keys.update[0] });
      showToast('동기화를 완료했습니다.');
    } catch (error) {
      showToast(errorMessage(error), { tone: 'error' });
    } finally {
      setSyncing(false);
    }
  };

  return (
    <SettingsPage title="계정">
      <SettingsGroup title="계정" list>
        <InfoRow icon="mail" label="이메일" value={account?.email ?? ''} />
        <Divider inset={32} />
        <InfoRow icon="globe" label="시간대" value={zone === device ? zone : `${zone} (이 기기 ${device})`} />
        {profile && zone !== device ? (
          <>
            <Divider inset={32} />
            <Row
              icon="compass"
              label="이 기기 시간대로 변경"
              detail={updatingZone ? '변경 중' : device}
              onPress={updatingZone ? undefined : () => void handleUpdateTimeZone()}
            />
          </>
        ) : null}
      </SettingsGroup>

      <SettingsGroup title="동기화" list>
        <InfoRow icon="cloud" label="할 일 · 습관" value={sync} />
        <Divider inset={32} />
        <InfoRow icon="refresh-cw" label="마지막 동기화" value={about.lastSync} />
        <Divider inset={32} />
        <InfoRow icon="book-open" label="일기 · 개인 기록" value={records} />
        <Divider inset={32} />
        <Row
          icon="refresh-cw"
          label="지금 동기화"
          detail={syncing ? '동기화 중' : undefined}
          onPress={syncing ? undefined : () => void handleSyncNow()}
        />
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
            label="로그아웃" kind="danger" icon="log-out"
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
