import { onlineManager } from '@tanstack/react-query';
import { useNavigation } from 'expo-router';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Divider } from '@/components/ui';
import { claimedAccountId, queryClient, resumeWrites, sendPendingWrites, usePendingWriteCount, useWritesStalled } from '@/data/client';
import { keys } from '@/data/keys';
import type { RejectedLine } from '@/data/quickBatch';
import { useProfile, useSession } from '@/data/session';
import { useAbout } from '@/features/diagnostics/useAbout';
import { useScreenContext } from '@/features/keyboard';
import { syncPreferences } from '@/features/settings/accountPreferences';
import { type Fields, safeFields } from '@/features/settings/preferenceFields';
import { exceeds, type Left, leftAtSignOut, NOTHING_LEFT, unsentCopy, withTimeout } from '@/features/settings/signOutCheck';
import { InfoRow, LinkRow, SettingsGroup, SettingsPage } from '@/features/settings/SettingsKit';
import { syncFetchJson } from '@/features/sync/http';
import { exchangeRecords, reloadWidgetRecord } from '@/features/sync/storage';
import { useRecordSyncStatus } from '@/features/sync/useRecordSync';
import { redrawWidgets, retryPendingQuickAdds } from '@/features/widget/render';
import { unsentAdds } from '@/features/widget/store';
import { api, errorMessage } from '@/lib/api';
import { auth } from '@/lib/auth';
import { deviceTimeZone } from '@/lib/dates';
import { env } from '@/lib/env';
import { withJosa } from '@/lib/josa';
import { say } from '@/lib/say';
import { showToast } from '@/lib/toast';
import { useMotion } from '@/theme';

const WRITE_RESUME_TIMEOUT_MS = 8_000;
const STALLED_RESUME_TIMEOUT_MS = 4_000;
const MANUAL_SYNC_TIMEOUT_MS = 15_000;
const MAX_RECORD_EXCHANGE_ROUNDS = 10;

/** 계정: who is signed in, the account's time zone, how sync stands, and 로그아웃. */
export default function Account() {
  const { account, signOut } = useSession();
  const { data: profile } = useProfile();
  const [confirm, setConfirm] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // What is left stays while the sheet closes.
  const [unsent, setUnsent] = useState<{ open: boolean; left: Left }>({ open: false, left: NOTHING_LEFT });
  const [updatingZone, setUpdatingZone] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const online = useSyncExternalStore((notify) => onlineManager.subscribe(notify), () => onlineManager.isOnline(), () => true);
  const pending = usePendingWriteCount();
  const stalled = useWritesStalled();
  const about = useAbout();
  const records = useRecordSyncStatus();
  const { sheetDuration } = useMotion();
  const stalledRef = useRef(stalled);
  const syncAbortRef = useRef<AbortController | null>(null);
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
      syncAbortRef.current?.abort();
    };
  }, []);

  const zone = profile?.timezone ?? deviceTimeZone();
  const device = deviceTimeZone();
  const sync = !online ? '오프라인' + (pending > 0 ? ` · 대기 ${pending}` : '')
    : stalled ? '동기화 지연' : pending > 0 ? `보내는 중 ${pending}` : '최신';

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
        adds: async () => (owner ? unsentAdds(owner) : []),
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

  const handleSyncNow = async () => {
    if (syncing) return;
    if (!online) {
      showToast('오프라인 상태에서는 동기화할 수 없습니다.', { tone: 'error' });
      return;
    }
    const controller = new AbortController();
    syncAbortRef.current?.abort();
    syncAbortRef.current = controller;
    setSyncing(true);
    try {
      // Bound resumeWrites so a stalled 5xx mutation retrying with backoff never hangs manual sync forever.
      const resumeResult = await withTimeout(
        resumeWrites(),
        stalledRef.current ? STALLED_RESUME_TIMEOUT_MS : WRITE_RESUME_TIMEOUT_MS,
      );
      if (controller.signal.aborted) return;

      const accountId = account?.id;
      const refetchTask = withTimeout(
        queryClient.refetchQueries(
          { predicate: (query) => query.queryKey[0] !== keys.update[0] },
          { throwOnError: true },
        ),
        MANUAL_SYNC_TIMEOUT_MS,
      );

      const prefsTask = accountId
        ? syncPreferences(accountId, async (patch?: Fields) => {
          const user = await syncFetchJson<{ id?: string; user_metadata?: unknown }>({
            url: env.supabaseUrl + '/auth/v1/user',
            method: patch ? 'PUT' : 'GET',
            apikey: env.supabaseKey,
            body: patch ? JSON.stringify({ data: patch }) : undefined,
            accountId,
            signal: controller.signal,
            timeoutMs: MANUAL_SYNC_TIMEOUT_MS,
            errorLabel: 'Account preferences unavailable',
            getSession: () => auth.getSession(),
            refreshSession: () => auth.refreshSession(),
          });
          if (user?.id !== accountId) throw new Error('Session changed');
          return safeFields(user.user_metadata);
        }).then((changed) => {
          if (!controller.signal.aborted && changed?.some((key) =>
            ['dayframe-accent', 'dayframe-focus-prefs', 'dayframe-personal-prefs-v1'].includes(key))) {
            return redrawWidgets();
          }
        })
        : Promise.resolve();

      const recordsTask = accountId
        ? (async () => {
          await reloadWidgetRecord(accountId);
          for (let round = 0; round < MAX_RECORD_EXCHANGE_ROUNDS; round += 1) {
            if (controller.signal.aborted) break;
            const more = await exchangeRecords(accountId, (known, changes) => syncFetchJson({
              url: env.supabaseUrl + '/rest/v1/rpc/dayframe_exchange_records',
              method: 'POST',
              apikey: env.supabaseKey,
              body: JSON.stringify({ known, changes }),
              accountId,
              signal: controller.signal,
              timeoutMs: MANUAL_SYNC_TIMEOUT_MS,
              errorLabel: 'Record exchange failed',
              getSession: () => auth.getSession(),
              refreshSession: () => auth.refreshSession(),
            }));
            if (!more) break;
          }
        })()
        : Promise.resolve();

      const [refetchSettled, prefsSettled, recordsSettled] = await Promise.allSettled([
        refetchTask,
        prefsTask,
        recordsTask,
      ]);
      if (controller.signal.aborted) return;

      if (refetchSettled.status === 'rejected') {
        showToast(errorMessage(refetchSettled.reason), { tone: 'error' });
        return;
      }
      if (refetchSettled.value.timedOut) {
        showToast('동기화 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.', { tone: 'error' });
        return;
      }
      if (recordsSettled.status === 'rejected') {
        showToast(errorMessage(recordsSettled.reason), { tone: 'error' });
        return;
      }
      if (prefsSettled.status === 'rejected') {
        showToast(errorMessage(prefsSettled.reason), { tone: 'error' });
        return;
      }

      const remainingWrites = queryClient.getMutationCache().getAll()
        .filter((mutation) => mutation.state.status === 'pending')
        .length;
      if (resumeResult.timedOut || stalledRef.current || remainingWrites > 0) {
        showToast('일부 변경사항의 동기화가 지연되고 있습니다. 자동으로 다시 시도합니다.', { tone: 'error' });
        return;
      }

      showToast('동기화를 완료했습니다.', { why: 'unseen' });
    } catch (error) {
      if (!controller.signal.aborted) {
        showToast(errorMessage(error), { tone: 'error' });
      }
    } finally {
      if (syncAbortRef.current === controller) {
        syncAbortRef.current = null;
        if (!controller.signal.aborted) setSyncing(false);
      }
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

      <SettingsGroup title="동기화" list>
        <InfoRow icon="cloud" label="할 일 · 습관" value={sync} />
        <Divider inset={48} />
        <InfoRow icon="refresh-cw" label="마지막 동기화" value={about.lastSync} />
        <Divider inset={48} />
        <InfoRow icon="book-open" label="일기 · 개인 기록" value={records} />
        <Divider inset={48} />
        <LinkRow
          icon="refresh-cw"
          label="지금 동기화"
          detail={syncing ? '동기화 중' : undefined}
          disabled={syncing}
          onPress={() => void handleSyncNow()}
        />
      </SettingsGroup>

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
