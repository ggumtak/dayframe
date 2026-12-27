import { onlineManager } from '@tanstack/react-query';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { Divider } from '@/components/ui';
import { queryClient, resumeWrites, usePendingWriteCount, useWritesStalled } from '@/data/client';
import { keys } from '@/data/keys';
import { useSession } from '@/data/session';
import { syncPreferences } from '@/features/settings/accountPreferences';
import { type Fields, safeFields } from '@/features/settings/preferenceFields';
import { InfoRow, LinkRow, SettingsGroup } from '@/features/settings/SettingsKit';
import { withTimeout } from '@/features/settings/signOutCheck';
import { redrawWidgets } from '@/features/widget/render';
import { errorMessage } from '@/lib/api';
import { auth } from '@/lib/auth';
import { env } from '@/lib/env';
import { showToast } from '@/lib/toast';

import { syncFetchJson } from './http';
import { exchangeRecords, reloadWidgetRecord } from './storage';
import { useRecordSyncStatus } from './useRecordSync';

const WRITE_RESUME_TIMEOUT_MS = 8_000;
const STALLED_RESUME_TIMEOUT_MS = 4_000;
const MANUAL_SYNC_TIMEOUT_MS = 15_000;
const MAX_RECORD_EXCHANGE_ROUNDS = 10;

/** How sync stands and 지금 동기화, the same on 계정 and on 데이터 · 백업 · 동기화. */
export function SyncGroup({ lastSync, note }: { lastSync: string; note?: string }) {
  const { account } = useSession();
  const [syncing, setSyncing] = useState(false);
  const online = useSyncExternalStore((notify) => onlineManager.subscribe(notify), () => onlineManager.isOnline(), () => true);
  const pending = usePendingWriteCount();
  const stalled = useWritesStalled();
  const records = useRecordSyncStatus();
  const stalledRef = useRef(stalled);
  const syncAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    stalledRef.current = stalled;
  }, [stalled]);

  useEffect(() => () => syncAbortRef.current?.abort(), []);

  const sync = !online ? '오프라인' + (pending > 0 ? ` · 대기 ${pending}개` : '')
    : stalled ? '동기화 지연' : pending > 0 ? `${pending}개 동기화 중` : '최신';

  const handleSyncNow = async () => {
    if (syncing) return;
    if (!online) {
      showToast('오프라인 상태에서는 동기화할 수 없어요.', { tone: 'error' });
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
        showToast('시간이 오래 걸려 동기화가 끝났는지 확인하지 못했어요. 일부만 반영됐거나 마저 끝날 수 있어요.', { tone: 'error' });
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
        showToast('일부 바뀐 내용의 동기화가 늦어지고 있어요. 자동으로 다시 시도해요.', { tone: 'error' });
        return;
      }

      showToast('동기화를 완료했어요.', { why: 'unseen' });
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
    <SettingsGroup title="동기화" list note={note}>
      <InfoRow icon="cloud" label="할 일 · 습관" value={sync} />
      <Divider inset={48} />
      <InfoRow icon="refresh-cw" label="마지막 동기화" value={lastSync} />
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
  );
}
