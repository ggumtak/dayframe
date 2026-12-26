import * as Clipboard from 'expo-clipboard';
import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { AppState } from 'react-native';

import { showCopied } from '@/lib/copiedToast';
import { showToast } from '@/lib/toast';

import FocusLiveNotification from '../../../modules/focus-live-notification';
import { chipSummary } from '../focus/chipStatus';
import { guardReport } from '../focusGuard/report';
import { appInfo, readChipStatus, versionLines } from './appInfo';
import { readErrorLog, useErrorLog } from './errorLog';
import { useLastSync } from './lastSync';
import { formatReport, relativeTime } from './log';
import { requestLog } from './requestLog';

/** The settings "정보" rows: versions, last sync, and the error log. */
export function useAbout() {
  const info = useMemo(() => appInfo(), []);
  const lastSync = useLastSync();
  const errors = useErrorLog();
  // "3분 전" keeps up while the screen stays open.
  const [now, setNow] = useState(() => Date.now());
  // Read again on coming back, so the row is right after a trip to the phone's settings.
  const [chip, setChip] = useState(() => chipSummary(readChipStatus()));
  useFocusEffect(useCallback(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const update = (state: string) => {
      clearInterval(timer);
      if (state !== 'active') return;
      setChip(chipSummary(readChipStatus()));
      setNow(Date.now());
      timer = setInterval(() => setNow(Date.now()), 30_000);
    };
    const sub = AppState.addEventListener('change', update);
    update(AppState.currentState ?? 'active');
    return () => { sub.remove(); clearInterval(timer); };
  }, []));

  const copyLog = async () => {
    try {
      const [entries] = await Promise.all([readErrorLog(), requestLog.load()]);
      await Clipboard.setStringAsync(formatReport(entries, versionLines(), new Date(), requestLog.snapshot()) + guardReport());
      showCopied('복사했습니다');
    } catch {
      showToast('복사하지 못했습니다', { tone: 'error' });
    }
  };

  return {
    version: info.version,
    update: info.update,
    lastSync: lastSync === null ? '없음' : relativeTime(lastSync, Math.max(now, lastSync)),
    /** Refreshed twice a minute, for other times on the same page. */
    now,
    errorCount: errors.length,
    copyLog: () => void copyLog(),
    chip: chip.label,
    openChipSettings: chip.fixable && FocusLiveNotification?.openChipSettings
      ? () => { try { FocusLiveNotification?.openChipSettings?.(); } catch { showToast('휴대폰 설정에서 Dayframe 알림을 열어 주세요.', { why: 'blocked' }); } }
      : undefined,
  };
}
