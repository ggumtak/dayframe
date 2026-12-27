import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

import { claimedAccountId } from '@/data/client';
import { useSession } from '@/data/session';
import { ApiFailure, errorMessage } from '@/lib/api';
import { whileBusy } from '@/lib/inUse';
import { dismissToast, getToastSnapshot, showToast } from '@/lib/toast';

import { stepCopy } from '../habitSteps/copy';
import { copy as meditationCopy } from '../meditation/copy';
import * as noteCopy from '../notes/copy';
import type { BackupFile } from './format';
import { readLastBackup, saveLastBackup } from './lastBackup';
import { transferKey } from './offlineHistory';

const messages = new Map([
  ['not-json', 'Dayframe 백업 파일을 선택해 주세요.'],
  ['not-backup', '파일이 손상됐거나 형식이 맞지 않아요. 원본을 확인해 주세요.'],
  ['newer-version', '더 최신 버전의 파일이에요. 앱을 업데이트한 뒤 다시 선택해 주세요.'],
  ['too-large', '백업 크기 제한을 넘었어요. 원본 파일을 보관해 주세요.'],
  ['owner', '백업을 만든 계정으로 로그인해 주세요.'],
  ['changed', '기록이 바뀌어 중단했어요. 같은 파일로 다시 시도해 주세요.'],
  ['busy', meditationCopy.busy],
  ['pending-task', '아직 저장 중인 할 일이 있어요. 동기화 후 다시 백업해 주세요.'],
  ['offline', '인터넷 연결 후 다시 시도해 주세요.'],
]);
type Action = 'export' | 'pick' | 'import' | 'send';
const failed: Record<Action, string> = {
  export: '저장하지 못했어요. 폴더와 남은 용량을 확인해 주세요.',
  pick: '파일을 읽지 못했어요. 원본 파일을 확인해 주세요.',
  import: '가져오기가 중단됐어요. 같은 파일을 다시 선택하면 이어서 추가해요.',
  send: '기기에 보관 중이에요. 연결 후 다시 보내 주세요.',
};
// A picker can outlive the screen. Never let a second screen start an overlapping transfer.
let transferring = false;

async function readPending(owner: string) {
  const marker = await AsyncStorage.getItem(transferKey(owner));
  return !!marker && JSON.parse(marker).pending === true;
}

export function useBackup() {
  const owner = useSession().account?.id;
  const [busy, setBusy] = useState<Action | null>(null);
  const [pending, setPending] = useState<{ file: BackupFile; summary: string } | null>(null);
  const [hasPending, setHasPending] = useState(false);
  /** Undefined until read, null when this phone remembers none. */
  const [lastBackup, setLastBackup] = useState<number | null>();
  useEffect(() => {
    if (!owner) return;
    let active = true;
    void readLastBackup(owner).then(at => { if (active) setLastBackup(at); });
    void readPending(owner).then(value => {
      if (active) setHasPending(value);
    }).catch(() => showToast('보관한 기록을 읽지 못했어요. 원본 파일을 보관해 주세요.', { tone: 'error' }));
    return () => { active = false; };
  }, [owner]);

  const run = async (action: Action) => {
    if (!owner || transferring) return;
    transferring = true;
    setBusy(action);
    try {
      const transfer = await import('./backup');
      if (action === 'export') {
        const result = await transfer.exportBackup(owner);
        if (result.saved) {
          const at = Date.now();
          saveLastBackup(owner, at);
          setLastBackup(at);
        }
        if (result.saved) showToast(result.incompleteSteps ? stepCopy.partial : result.incompleteNotes ? noteCopy.backupPartial : result.partial ? '오프라인 · 기기에 있는 데이터만 저장했어요.' : '백업 파일을 저장했어요.', { why: 'unseen' });
      } else if (action === 'pick') {
        const preview = await transfer.pickBackup(owner);
        if (preview && getToastSnapshot().toast?.tone === 'error') dismissToast();
        setPending(preview);
      } else if (action === 'import' && pending) {
        const result = await transfer.restoreBackup(owner, pending.file);
        setPending(null);
        showToast(result.warning || (result.added ? `${result.added}개를 이 기기에 추가했어요.` : '새로 추가할 데이터가 없어요.'), { why: 'unseen' });
      } else if (action === 'send') {
        const result = await transfer.sendPending(owner);
        showToast(result.failed ? `${result.failed}개가 남았어요. 다시 보내 주세요.` : `계정에 ${result.added}개를 추가했어요.`, { tone: result.failed ? 'error' : 'default', why: 'unseen' });
      }
    } catch (error) {
      if (action === 'import') setPending(null);
      const message = error instanceof Error && messages.get(error.message);
      showToast(message || (error instanceof ApiFailure ? errorMessage(error) : failed[action]), { tone: 'error' });
    } finally {
      if (action === 'import' || action === 'send') {
        const waiting = await readPending(owner).catch(() => true);
        if (owner === claimedAccountId()) setHasPending(waiting);
      }
      transferring = false;
      setBusy(null);
    }
  };

  return {
    busy, hasPending, lastBackup,
    pending: pending?.file.owner === owner ? pending?.summary : undefined,
    exportNow: () => void whileBusy(() => run('export')),
    pick: () => void whileBusy(() => run('pick')),
    confirm: () => void whileBusy(() => run('import')),
    send: () => void whileBusy(() => run('send')),
    cancel: () => setPending(null),
  };
}
