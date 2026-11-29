import * as Clipboard from 'expo-clipboard';
import { useEffect, useMemo, useState } from 'react';

import { showToast } from '@/lib/toast';

import { appInfo, versionLines } from './appInfo';
import { readErrorLog, useErrorLog } from './errorLog';
import { useLastSync } from './lastSync';
import { formatReport, relativeTime } from './log';

/** The settings "정보" rows: versions, last sync, and the error log. */
export function useAbout() {
  const info = useMemo(() => appInfo(), []);
  const lastSync = useLastSync();
  const errors = useErrorLog();
  // "3분 전" keeps up while the screen stays open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const copyLog = async () => {
    try {
      const entries = await readErrorLog();
      await Clipboard.setStringAsync(formatReport(entries, versionLines(), new Date()));
      showToast('복사했습니다');
    } catch {
      showToast('복사하지 못했습니다', { tone: 'error' });
    }
  };

  return {
    version: info.version,
    update: info.update,
    lastSync: lastSync === null ? '없음' : relativeTime(lastSync, Math.max(now, lastSync)),
    errorCount: errors.length,
    copyLog: () => void copyLog(),
  };
}
