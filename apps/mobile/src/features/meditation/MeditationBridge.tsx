import { onlineManager, useIsRestoring } from '@tanstack/react-query';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { claimedAccountId, queryClient } from '@/data/client';
import { useSession } from '@/data/session';
import { dayTypes } from '@/features/dayType/store';
import { useFocusStatus } from '@/features/focus/runtime';
import { restStore } from '@/features/focus/rest';
import { useHabitMetaHydrated } from '@/features/habits/habitMeta';
import { accessMeditation } from '@/features/sync/storage';
import { taskRun } from '@/features/taskRun/store';
import { accountInsert, accountRead, ApiFailure, settleMeditation } from '@/lib/api';
import type { FocusSession } from '@/lib/shared';
import { showToast } from '@/lib/toast';

import { copy } from './copy';
import { conflicts, refreshPlan } from './pending';
import { reconcile, type Receipt, waiting } from './settlement';
import { onSettingConflict } from './state';
import { ready } from './targets';
import { attach, audio, command, invoke, report, useMeditation } from './transport';

async function read<T>(owner: string, path: string) {
  try { return await accountRead<T>(owner, path); }
  catch (e) { if (e instanceof ApiFailure && e.status === 404) return; throw e; }
}

const workers = new Set<string>();
const announced = new Set<string>();
const stoppedElsewhere = new Set<string>(); // By a timer on another device.
const pendingWrites = () => queryClient.getMutationCache().findAll({ status: 'pending', mutationKey: ['write'] })
  .map(m => ({ mutationKey: m.options.mutationKey, status: m.state.status, variables: m.state.variables }));
async function drain(owner: string, current: () => boolean) {
  if (workers.has(owner) || !onlineManager.isOnline() || !current()) return;
  workers.add(owner);
  try {
    const blocked = new Set<string>();
    for (const r of await audio.pending(owner)) {
      if (r.owner !== owner || !current()) return;
      const target = r.spec.target?.id ?? r.id;
      if (blocked.has(target)) continue;
      const valid = () => current() && !pendingWrites().some(w => conflicts(r, w));
      // A row waiting for the owner's 확인 is final. Later sessions still save and settle on their own evidence.
      if (r.step === 'review') continue;
      if (!valid()) { blocked.add(target); continue; }
      try {
        await reconcile(r, {
          current: valid,
          checkpoint: async (id, step, patch) => { await invoke(owner, 'checkpoint', { id, step, patch }); },
          insert: row => accountInsert(owner, 'focus_sessions', row),
          read: id => read<FocusSession>(owner, '/focus-sessions/' + id),
          missing: async t => !await read(owner, '/' + t.kind + 's/' + t.id),
          apply: async request => {
            try { return (await settleMeditation(owner, request)).result; }
            catch (e) {
              if (e instanceof ApiFailure && [400, 409, 422].includes(e.status)) return 'review';
              throw e;
            }
          },
          refresh: async receipt => {
            await Promise.all(refreshPlan(receipt, pendingWrites()).map(({ queryKey, defer }) =>
              queryClient.invalidateQueries({ queryKey, refetchType: defer ? 'none' : 'active' }, { throwOnError: true })));
            if (!current() || announced.has(receipt.id)) return;
            announced.add(receipt.id);
            showToast(resultMessage(receipt), { why: 'background' });
          },
          ack: async id => { await invoke(owner, 'ack', { id }); },
        });
      } catch { blocked.add(target); }
    }
  } finally { workers.delete(owner); }
}
function resultMessage(r: Receipt) {
  const mins = Math.floor(r.active / 60000);
  const name = r.spec.name;
  if (r.result === 'review') return copy.review;
  if (r.result === 'skipped') return copy.changed;
  return r.result === 'applied' && name
    ? mins + '분 명상을 마치고 ‘' + name + '’도 완료했어요.'
    : (stoppedElsewhere.has(r.id) ? copy.otherDevice + ' ' : '') + mins + '분 명상을 마쳤어요.';
}

export function MeditationBridge() {
  const owner = useSession().account?.id;
  const restoring = useIsRestoring();
  const meta = useHabitMetaHydrated();
  const runs = taskRun.useHydrated();
  const day = dayTypes.useHydrated();
  const rest = restStore.useHydrated();
  const { running } = useFocusStatus();
  const state = useMeditation();
  useEffect(() => {
    ready(!!owner && !restoring && meta && runs && day && rest);
    return () => ready(false);
  }, [owner, restoring, meta, runs, day, rest]);
  useEffect(() => {
    if (!owner || restoring) return;
    const off = onSettingConflict(() => showToast(copy.conflict, { why: 'background' }));
    void accessMeditation(owner).catch(() => {});
    if (!audio.available) return off;
    let active = true;
    let bound = false;
    let warned = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let wait = 3000;
    const valid = () => active && claimedAccountId() === owner;
    const refresh = async () => {
      if (!valid() || AppState.currentState !== 'active') return;
      clearTimeout(retry);
      try {
        const value = await (bound ? invoke(owner, 'snapshot') : attach(owner));
        if (!valid()) return;
        bound = true;
        if (!value.pending) return;
        await drain(owner, valid);
        const left = await invoke(owner, 'snapshot');
        if (!valid() || !waiting(left.pending, await audio.pending(owner))) return;
      } catch {
        if (!bound && !warned && valid()) { warned = true; showToast(copy.error, { tone: 'error' }); }
      }
      if (!valid()) return;
      clearTimeout(retry);
      retry = setTimeout(refresh, wait);
      wait = Math.min(60000, wait * 2);
    };
    const subscription = audio.subscribe(refresh);
    const app = AppState.addEventListener('change', status => {
      if (status === 'active') void refresh();
      else { clearTimeout(retry); void audio.stopPreview(); }
    });
    const network = onlineManager.subscribe(up => { if (up) void refresh(); });
    void refresh();
    return () => { active = false; clearTimeout(retry); network(); subscription?.remove(); app.remove(); off(); };
  }, [owner, restoring]);
  const live = state?.owner === owner ? state?.live : undefined;
  useEffect(() => {
    // Another device started a timer. Stop here, keep the minutes and leave the linked item alone.
    if (!running || !live || live.phase === 'preparing' || stoppedElsewhere.has(live.id)) return;
    stoppedElsewhere.add(live.id);
    report(command(live, 'stop', { outcome: 'save' }).then(
      left => showToast(copy.otherDevice + (left.pending ? '' : ' ' + copy.short), { why: 'background' }),
      error => { stoppedElsewhere.delete(live.id); throw error; }));
  }, [running, live]);
  return null;
}
