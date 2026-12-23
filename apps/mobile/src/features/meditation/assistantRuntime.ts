import { AppState } from 'react-native';
import type { Task, Habit } from '@/lib/shared';
import { keys } from '@/data/keys';
import { queryClient, claimedAccountId } from '@/data/client';
import { accessMeditation } from '@/features/sync/storage';
import { uuid } from '@/lib/ids';
import { changeSettings, settings } from './state';
import { context, prepare, startMeditation } from './targets';
import { audio, command, invoke, snapshot } from './transport';
import type { MeditationApproval, MeditationContext } from './assistant';

// Only the in-memory approval cache sees the device token. The model receives safeMeditation().
const approvals = new Map<string, { identity: string; targets: Map<string, string> }>();
function versions() {
  const tasks = queryClient.getQueryData<Task[]>(keys.tasks) ?? [];
  const habits = queryClient.getQueryData<Habit[]>(keys.habits) ?? [];
  return new Map([
    ...tasks.filter(t => !t.completed_at).map(t => ['task/' + t.id, JSON.stringify([t.updated_at,t.title,t.occurrence_at])] as const),
    ...habits.filter(h => !h.archived_at).map(h => ['habit/' + h.id, JSON.stringify([h.created_at,h.name,h.cadence,h.target_count,h.start_date])] as const),
  ]);
}
function identity(owner: string) {
  const live = snapshot()?.live;
  return JSON.stringify([context(owner).fingerprint, live?.id, live?.generation, live?.phase, live?.reason]);
}
export async function meditationWorkspace(owner: string): Promise<MeditationContext | undefined> {
  try {
    if (audio.available) await invoke(owner, 'snapshot');
    await prepare(owner);
    const { spec, target } = context(owner);
    const state = snapshot();
    const key = uuid();
    if (approvals.size >= 24) approvals.delete(approvals.keys().next().value!);
    approvals.set(key, { identity: identity(owner), targets: versions() });
    return { key, settings: spec.settings, available: !!state, local: !!state?.local, running: state?.live?.phase,
      duration: state?.live ? state.live.total / 60000 : undefined, target: [target.name, target.detail].filter(Boolean).join(' · '),
      eligible: !!target.proof && !target.overdue && !target.repeat, speaker: state?.live?.reason === 'route' };
  } catch { return; }
}
export async function applyMeditation(op: MeditationApproval) {
  const owner = claimedAccountId();
  if (!owner || AppState.currentState !== 'active') return false;
  const expected = approvals.get(op.meditation);
  approvals.delete(op.meditation);
  if (audio.available) await invoke(owner, 'snapshot');
  if (!expected || identity(owner) !== expected.identity) return false;
  if (op.patch) {
    const clearLocal = op.patch.soundId && snapshot()?.local;
    if (clearLocal && snapshot()?.live) return false;
    const before = context(owner).spec.settings;
    await accessMeditation(owner, book => {
      if (JSON.stringify(settings(book)) !== JSON.stringify(before)) throw Error('Stale settings');
      const next = changeSettings(book, op.patch!);
      const target = op.patch!.completionTarget;
      if (target && target.kind !== 'none') {
        const id = target.kind + '/' + target.id;
        if (!expected.targets.has(id) || expected.targets.get(id) !== versions().get(id)) throw Error('Stale target');
      }
      return next;
    });
    if (clearLocal) await invoke(owner, 'select', { id: '' });
    return true;
  }
  if (op.kind === 'start_focus') {
    const { target, fingerprint } = context(owner, op.minutes);
    await startMeditation(owner, fingerprint, !!target.proof && !target.overdue && !target.repeat, op.minutes);
    return true;
  }
  const live = snapshot()?.live;
  if (!live) return false;
  if (op.kind === 'finish_focus') await command(live, 'stop', { outcome: 'save' });
  else if (op.kind === 'pause_focus') await command(live, 'pause');
  else {
    // Only a still-current approval that displayed the speaker warning can confirm it.
    const result = await command(live, 'resume', { confirmed: live.reason === 'route' });
    if (result.live?.phase !== 'playing') return false;
  }
  return true;
}
