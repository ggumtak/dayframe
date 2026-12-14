import { useSyncExternalStore } from 'react';

import { claimedAccountId } from '@/data/client';
import { rewriteKey } from '@/features/sync/records';
import { uuid } from '@/lib/ids';
import { createLocalStore } from '@/lib/localStore';
import { showToast } from '@/lib/toast';

import { serializeDiaryMap } from './model';
import {
  deleteRewrite, importRewriteDay, mergeRewriteMaps, parseRewriteMap, type RewriteAction, type RewriteEntry,
  rewriteEntries, rewriteId, type RewriteMap, rewriteStatus, selectRewriteVersion, writeHappiness, writeRewrite,
} from './rewrite';

export const rewrites = createLocalStore<RewriteMap>({
  key: rewriteKey,
  initial: {},
  accountScoped: true,
  parse: parseRewriteMap,
  serialize: serializeDiaryMap,
  mergeOnHydrate: mergeRewriteMaps,
  onError: operation => showToast(operation === 'read'
    ? '우정잉 일기를 불러오지 못했어요.' : '우정잉 일기를 저장하지 못했어요. 저장 공간을 확인해 주세요.', { tone: 'error' }),
});

/** Cues subscribe to the status only. No diary text goes into reminders or day reviews. */
export function useRewriteStatus(date: string) {
  const hydrated = rewrites.useHydrated();
  const snapshot = () => rewriteStatus(rewrites.get()[date]);
  const status = useSyncExternalStore(rewrites.subscribe, snapshot, snapshot);
  return hydrated ? status : 'loading';
}

export function saveRewrite(date: string, action: RewriteAction, text: string, base: RewriteEntry | null) {
  const id = base ? rewriteId(base) : uuid();
  const before = rewrites.get()[date];
  rewrites.set(map => writeRewrite(map, date, action, text, new Date().toISOString(), base, id));
  const after = rewrites.get()[date];
  if (base && !base.original && action === 'draft' && !text.trim() && before !== after) {
    const owner = claimedAccountId();
    showToast('초안을 지웠어요.', {
      actionLabel: '실행 취소',
      onAction: () => {
        if (owner !== claimedAccountId()) return;
        rewrites.set(map => {
          const day = map[date];
          if (!day) return map;
          // Restore this draft only. Other entries may have changed since the toast appeared.
          return { ...map, [date]: importRewriteDay(day, base) };
        });
      },
    });
  }
  return rewriteEntries(after).find(entry => rewriteId(entry) === id);
}

export function chooseRewrite(date: string, id: string, index: number) {
  rewrites.set(map => selectRewriteVersion(map, date, index, new Date().toISOString(), id));
}

export function removeRewrite(date: string, id?: string) {
  rewrites.set(map => deleteRewrite(map, date, id));
}

export function saveHappiness(date: string, text: string) {
  const before = rewrites.get()[date]?.happiness;
  rewrites.set(map => writeHappiness(map, date, text, new Date().toISOString()));
  const after = rewrites.get()[date]?.happiness;
  if (!before?.text || after?.text !== '') return;
  const owner = claimedAccountId();
  showToast('행복 기준을 지웠어요.', {
    actionLabel: '실행 취소',
    onAction: () => {
      if (owner !== claimedAccountId()) return;
      rewrites.set(map => map[date]?.happiness === after
        ? writeHappiness(map, date, before.text, new Date().toISOString()) : map);
    },
  });
}
