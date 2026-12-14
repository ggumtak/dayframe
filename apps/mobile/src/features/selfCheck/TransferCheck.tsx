import { QueryClient } from '@tanstack/react-query';
import { File, Paths } from 'expo-file-system';
import { useEffect, useState } from 'react';

import { TaskRow } from '@/components/TaskRow';
import { Screen, Txt } from '@/components/ui';
import { buildBackup } from '@/features/backup/format';
import { cachedData, emptyData } from '@/features/backup/offlineData';
import { createOfflineStore } from '@/features/backup/offlineStore';
import { readBackupFile, writeBackupFile } from '@/features/backup/streamIO';
import { bucketFor, importWishes } from '@/features/bucket/bucket';
import { BucketList } from '@/features/bucket/BucketList';
import { recordDisk } from '@/features/sync/disk';
import { diaryKey, rewriteKey, same } from '@/features/sync/records';
import type { Habit, Task } from '@/lib/shared';

// PR smoke builds only. No URI, account or record is supplied by the deep link.
// Exercise native file I/O without requesting a folder grant or creating a session.
const owner = 'self-check-transfer';
const wishes = [
  { id: 'smoke-sea', title: '바다 보기', done: true },
  { id: 'smoke-mountain', title: '등산하기', done: false },
];
const deleted = { id: 'smoke-deleted', title: '삭제한 소망', done: false };
type Step = 'transfer-export' | 'transfer-import' | 'transfer-restart' | 'transfer-rows';
type Props = { step: Step; task: Task; habit: Habit };

async function check(step: Step, task: Task, habit: Habit) {
  if (step === 'transfer-restart') return 'bucket' as const;
  // This client has no API, auth, persister or mutations. The transfer store
  // uses its own owner-prefixed disk pages across AVD process restarts.
  const client = new QueryClient();
  const store = createOfflineStore(recordDisk, client, () => owner);
  if (step === 'transfer-rows') {
    await store.hydrateTransfer(owner);
    const data = cachedData(client, owner);
    if (data.tasks.length !== 2 || data.habits[0]?.id !== habit.id || data.projects[0]?.id !== 'smoke-list'
      || data.task_completions[0]?.task.id !== 'smoke-complete') throw new Error('Transfer cache mismatch');
    return data.tasks[0];
  }
  const file = new File(Paths.cache, 'dayframe-self-check.jsonl');
  // Span multiple native 64 KiB blocks. Never restore the diary into shared preferences.
  const date = '2026-12-12';
  const stamp = date + 'T00:00:00Z';
  const entry = { date, content: '여행🌊'.repeat(9_000), promptUsed: null, createdAt: stamp, updatedAt: stamp };
  const rewrite = { date, original: '비를 맞았다.', rewrite: '따뜻한 차를 마셨다.', createdAt: stamp, updatedAt: stamp,
    more: [{ date, original: '버스를 놓쳤다.', rewrite: '노을을 봤다.', createdAt: stamp, updatedAt: stamp, id: 'second' }] };
  const device = { [diaryKey]: JSON.stringify({ [date]: entry }), [rewriteKey]: JSON.stringify({ [date]: rewrite }) };
  if (step === 'transfer-export') {
    const project = { id: 'smoke-list', user_id: owner, name: '여행', position: 0, created_at: stamp };
    const open = { ...task, user_id: owner, title: '가방 챙기기', project_id: project.id };
    const done = { ...open, id: 'smoke-complete', title: '안내문 확인', completed_at: stamp };
    const backup = buildBackup({
      ...emptyData(), projects: [project], tasks: [open, done], habits: [{ ...habit, user_id: owner }],
      task_completions: [{ task: done, completed_at: stamp, occurrence_due_at: null }],
    }, device, { version: '3.4.1', update: 'test' }, new Date(), { owner, bucket: wishes, deletedIds: [deleted.id], partial: true });
    file.create();
    await writeBackupFile(file, backup);
    return 'saved' as const;
  }
  if ((await bucketFor(owner).read()).length) throw new Error('Expected an empty bucket');
  const backup = await readBackupFile(file);
  if (backup.version !== 2 || backup.owner !== owner || !same(backup.bucket, wishes)
    || !same(backup.device, device) || !same(backup.deletedIds, [deleted.id])) {
    throw new Error('Synthetic file mismatch');
  }
  const first = await importWishes(owner, backup.bucket, backup.deletedIds);
  const repeat = await importWishes(owner, backup.bucket, backup.deletedIds);
  const stale = await importWishes(owner, [deleted]);
  const staged = await store.stageOffline(owner, backup.server);
  const restaged = await store.stageOffline(owner, backup.server);
  if (first.added !== wishes.length || repeat.added || repeat.skipped !== wishes.length || stale.added
    || staged.added !== 5 || restaged.added) {
    throw new Error('Repeated import mismatch');
  }
  file.delete();
  return 'bucket' as const;
}

const ignore = () => {};

export function TransferCheck({ step, task, habit }: Props) {
  const [status, setStatus] = useState<'running' | 'saved' | 'bucket' | 'failed' | Task>('running');
  useEffect(() => {
    check(step, task, habit).then(setStatus, error => {
      console.error('DAYFRAME_SELF_CHECK_TRANSFER', step, error);
      setStatus('failed');
    });
  }, [step, task, habit]);
  if (status === 'bucket') return <BucketList owner={owner} />;
  if (typeof status === 'object') return (
    <Screen><TaskRow task={status} onPress={ignore} onComplete={ignore} onFocus={ignore} swipeEnabled={false} /></Screen>
  );
  return <Screen><Txt>{status === 'saved' ? '합성 파일 저장 완료' : status === 'running' ? '전송 검사 중' : '전송 검사 실패'}</Txt></Screen>;
}
