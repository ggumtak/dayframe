import { onlineManager } from '@tanstack/react-query';
import { useNavigation } from 'expo-router';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Divider } from '@/components/ui';
import { claimedAccountId, queryClient, sendPendingWrites, usePendingWriteCount, useWritesStalled } from '@/data/client';
import { keys } from '@/data/keys';
import type { RejectedLine } from '@/data/quickBatch';
import { useProfile, useSession } from '@/data/session';
import { useAbout } from '@/features/diagnostics/useAbout';
import { useScreenContext } from '@/features/keyboard';
import { lateDoneIds } from '@/features/focus/lateDone';
import { exceeds, type Left, leftAtSignOut, NOTHING_LEFT, unsentCopy } from '@/features/settings/signOutCheck';
import { InfoRow, LinkRow, SettingsGroup, SettingsPage } from '@/features/settings/SettingsKit';
import { SyncGroup } from '@/features/sync/SyncGroup';
import { retryPendingQuickAdds } from '@/features/widget/render';
import { unsentAdds } from '@/features/widget/store';
import { api, errorMessage } from '@/lib/api';
import { deviceTimeZone } from '@/lib/dates';
import { withJosa } from '@/lib/josa';
import { say } from '@/lib/say';
import { showToast } from '@/lib/toast';
import { useMotion } from '@/theme';

const WRITE_RESUME_TIMEOUT_MS = 8_000;
const STALLED_RESUME_TIMEOUT_MS = 4_000;

/** 계정: who is signed in, the account's time zone, how sync stands, and 로그아웃. */
export default function Account() {
  const { account, signOut } = useSession();
  const { data: profile } = useProfile();
  const [confirm, setConfirm] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // What is left stays while the sheet closes.
  const [unsent, setUnsent] = useState<{ open: boolean; left: Left }>({ open: false, left: NOTHING_LEFT });
  const [updatingZone, setUpdatingZone] = useState(false);
  const online = useSyncExternalStore((notify) => onlineManager.subscribe(notify), () => onlineManager.isOnline(), () => true);
  const pending = usePendingWriteCount();
  const stalled = useWritesStalled();
  const about = useAbout();
  const { sheetDuration } = useMotion();
  const stalledRef = useRef(stalled);
  const mountedRef = useRef(false);
  const navigation = useNavigation();
  useScreenContext('settings');

  useEffect(() => {
    stalledRef.current = stalled;
  }, [stalled]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const zone = profile?.timezone ?? deviceTimeZone();
  const device = deviceTimeZone();

  // Signing out drops queued writes for good, so send them first and ask again when some could not go.
  // `agreed` is what the second question already named: only something newer than that is asked about.
  const handleSignOut = async (agreed?: Left) => {
    const owner = claimedAccountId();
    if (leaving) return;
    setLeaving(true);
    // Android can drop a modal that opens while another is still closing.
    const sheetClosed = new Promise<void>((resolve) => setTimeout(resolve, sheetDuration > 0 ? sheetDuration + 20 : 0));
    try {
      const left = await leftAtSignOut(agreed ? 0 : stalledRef.current ? STALLED_RESUME_TIMEOUT_MS : WRITE_RESUME_TIMEOUT_MS, {
        online: !agreed && onlineManager.isOnline(), sendWrites: sendPendingWrites, sendAdds: retryPendingQuickAdds,
        adds: async () => (owner ? unsentAdds(owner) : []), lateDone: lateDoneIds,
        rejected: () => queryClient.getQueryData<RejectedLine[]>(keys.rejectedQuickAdds)?.map((row) => row.id) ?? [],
      });
      const ask = left && !(agreed && !exceeds(left, agreed));
      if (ask) await sheetClosed;
      // The owner went on to something else, or this is not the account that was asked about any more.
      const now = claimedAccountId();
      if (!mountedRef.current || !navigation.isFocused() || now !== owner) {
        if (now) showToast(unsentCopy.stayed, { why: 'background' });
      } else if (ask) setUnsent({ open: true, left });
      else await signOut();
    } finally {
      setLeaving(false);
    }
  };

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
      say(`시간대를 ${withJosa(device, '으로/로')} 변경했습니다.`);
    } catch (error) {
      showToast(errorMessage(error), { tone: 'error' });
    } finally {
      setUpdatingZone(false);
    }
  };

  return (
    <SettingsPage title="계정">
      <SettingsGroup title="계정" list>
        <InfoRow icon="mail" label="이메일" value={account?.email ?? ''} />
        <Divider inset={48} />
        <InfoRow icon="globe" label="시간대" value={zone === device ? zone : `${zone} (이 기기 ${device})`} />
        {profile && zone !== device ? (
          <>
            <Divider inset={48} />
            <LinkRow
              icon="compass"
              label="이 기기 시간대로 변경"
              detail={updatingZone ? '변경 중' : device}
              disabled={updatingZone}
              onPress={() => void handleUpdateTimeZone()}
            />
          </>
        ) : null}
      </SettingsGroup>

      <SyncGroup lastSync={about.lastSync} />

      <SettingsGroup list>
        <LinkRow
          icon="log-out" label="로그아웃" tone="danger" detail={leaving && pending > 0 ? `보내는 중 ${pending}` : undefined}
          disabled={leaving} onPress={() => setConfirm(true)} />
      </SettingsGroup>

      <ConfirmSheet visible={confirm} onClose={() => setConfirm(false)} title="로그아웃할까요?"
        message="로그아웃하면 이 기기의 미동기화 데이터와 캐시가 지워집니다. 버킷리스트와 가져오기 보관분은 이 기기에 남고 같은 계정으로 다시 로그인하면 볼 수 있습니다."
        confirmLabel="로그아웃" icon="log-out" onConfirm={() => void handleSignOut()} />
      <ConfirmSheet visible={unsent.open} onClose={() => setUnsent(({ left }) => ({ open: false, left }))}
        title={unsentCopy.title(unsent.left)} message={unsentCopy.message(unsent.left)}
        confirmLabel={unsentCopy.confirm} icon="log-out" onConfirm={() => void handleSignOut(unsent.left)} />
    </SettingsPage>
  );
}
