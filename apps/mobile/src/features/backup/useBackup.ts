import * as Updates from 'expo-updates';
import { useState } from 'react';
import { DevSettings } from 'react-native';

import { recordError } from '@/features/diagnostics/errorLog';
import { errorMessage } from '@/lib/api';
import { showToast } from '@/lib/toast';

import { describeBackup, exportBackup, pickBackup, restoreBackup } from './backup';
import type { BackupFile } from './format';

const pickMessages = {
  'not-json': '백업 파일이 아닙니다.',
  'not-backup': '백업 파일이 아닙니다.',
  'newer-version': '새 버전 앱에서 만든 백업입니다. 앱을 업데이트한 뒤 가져와 주세요.',
  unreadable: '파일을 읽지 못했습니다.',
} as const;

const restart = () => {
  Updates.reloadAsync().catch(() => DevSettings.reload());
};

/** 백업 내보내기 / 가져오기 for the settings screen. Import waits for `confirm` after the file checks out. */
export function useBackup() {
  const [busy, setBusy] = useState<'export' | 'import' | null>(null);
  const [pending, setPending] = useState<{ backup: BackupFile; summary: string } | null>(null);

  const fail = (error: unknown, context: string) => {
    recordError(error, 'error', context);
    showToast(errorMessage(error), { tone: 'error' });
  };

  const exportNow = async () => {
    if (busy) return;
    setBusy('export');
    try {
      const result = await exportBackup();
      if (result.saved) showToast('백업을 저장했습니다');
    } catch (error) {
      fail(error, '백업 내보내기');
    } finally {
      setBusy(null);
    }
  };

  const pick = async () => {
    if (busy) return;
    try {
      const result = await pickBackup();
      if (result.ok) setPending({ backup: result.backup, summary: describeBackup(result.backup) });
      else if (result.reason !== 'cancelled') showToast(pickMessages[result.reason], { tone: 'error' });
    } catch (error) {
      fail(error, '백업 가져오기');
    }
  };

  const confirm = async () => {
    if (!pending || busy) return;
    setBusy('import');
    try {
      const result = await restoreBackup(pending.backup);
      setPending(null);
      const message = result.restored > 0 ? `${result.restored}개 복원했습니다` : '새로 복원할 항목이 없습니다';
      showToast(message, result.deviceRestored ? { actionLabel: '다시 시작', onAction: restart } : {});
    } catch (error) {
      fail(error, '백업 복원');
    } finally {
      setBusy(null);
    }
  };

  return {
    exporting: busy === 'export',
    importing: busy === 'import',
    /** The checked file waiting for the owner's go-ahead. */
    pending: pending?.summary ?? null,
    exportNow: () => void exportNow(),
    pick: () => void pick(),
    confirm: () => void confirm(),
    cancel: () => setPending(null),
  };
}
