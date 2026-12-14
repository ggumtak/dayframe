import { useSyncExternalStore } from 'react';

import { rewriteKey } from '@/features/sync/records';
import { createLocalStore } from '@/lib/localStore';
import { showToast } from '@/lib/toast';

import { serializeDiaryMap } from './model';
import {
  deleteRewrite, mergeRewriteMaps, parseRewriteMap, type RewriteAction, type RewriteEntry, type RewriteMap,
  selectRewriteVersion, writeRewrite,
} from './rewrite';

export const rewrites = createLocalStore<RewriteMap>({
  key: rewriteKey,
  initial: {},
  accountScoped: true,
  parse: parseRewriteMap,
  serialize: serializeDiaryMap,
  mergeOnHydrate: mergeRewriteMaps,
  onError: operation => showToast(operation === 'read'
    ? '덮어쓰기를 불러오지 못했어요.' : '덮어쓰기를 저장하지 못했어요. 저장 공간을 확인해 주세요.', { tone: 'error' }),
});

/** Cues subscribe to the status only. No diary text goes into reminders or day reviews. */
export function useRewriteStatus(date: string) {
  const hydrated = rewrites.useHydrated();
  const snapshot = () => {
    const entry = rewrites.get()[date];
    return entry?.rewrite ? 'done' : entry ? 'draft' : 'empty';
  };
  const status = useSyncExternalStore(rewrites.subscribe, snapshot, snapshot);
  return hydrated ? status : 'loading';
}

export function saveRewrite(date: string, action: RewriteAction, text: string, base: RewriteEntry | null) {
  const before = rewrites.get()[date];
  rewrites.set(map => writeRewrite(map, date, action, text, new Date().toISOString(), base));
  const after = rewrites.get();
  if (before && !after[date]) {
    showToast('초안을 지웠어요.', {
      actionLabel: '실행 취소',
      onAction: () => rewrites.set(map => map === after ? { ...map, [date]: before } : map),
    });
  }
  return after[date];
}

export function chooseRewrite(date: string, index: number) {
  rewrites.set(map => selectRewriteVersion(map, date, index, new Date().toISOString()));
}

export function removeRewrite(date: string) {
  rewrites.set(map => deleteRewrite(map, date));
}
