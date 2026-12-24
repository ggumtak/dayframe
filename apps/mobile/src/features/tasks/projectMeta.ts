import type { IconName } from '@/components/ui';
import { takeBackFields, takeBackIn } from '@/features/ai/takeBack';
import { createLocalStore } from '@/lib/localStore';

import { LIST_COLORS, LIST_ICONS } from './listColors';

export interface ProjectMeta {
  color: string;
  icon: IconName;
  checklistMode?: boolean;
  pinned?: boolean;
  showProgress?: boolean;
  checkOnlyDefault?: boolean;
}

/** The values a list's colour is stored as (see listColors.ts for how they are drawn). */
export const PROJECT_COLORS = LIST_COLORS.map((color) => color.stored);

export const PROJECT_ICONS: readonly IconName[] = LIST_ICONS;

const KEY = 'dayframe-project-meta-v1';

function parseProjectMetaMap(raw: string): Record<string, ProjectMeta> {
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  return parsed as Record<string, ProjectMeta>;
}

const store = createLocalStore<Record<string, ProjectMeta>>({
  key: KEY,
  initial: {},
  parse: parseProjectMetaMap,
  accountScoped: true,
});

export const resolvedListChecks = async (id: string) => (await store.getWhenReady())[id]?.checkOnlyDefault === true;

export const listChecks = (id?: string | null) => !!id && store.get()[id]?.checkOnlyDefault === true;

export const getProjectMeta = (id: string): ProjectMeta | undefined => store.get()[id];

export type ListLook = Pick<ProjectMeta, 'color' | 'icon'>;

/** Resolves once the stored looks are read. Written before that, one list's look would replace all of them. */
export const projectMetaReady = () => store.getWhenReady().then(() => true, () => false);

export function setProjectMeta(projectId: string, meta: ProjectMeta): void {
  store.set((prev) => ({ ...prev, [projectId]: meta }));
}

export function patchProjectMeta(projectId: string, patch: Partial<ProjectMeta>): void {
  store.set((prev) => {
    const existing = prev[projectId];
    const base: ProjectMeta = existing ?? { color: PROJECT_COLORS[0], icon: 'hash' };
    return { ...prev, [projectId]: { ...base, ...patch } };
  });
}

/** 실행 취소 of a change from `before` to `after`. False when something newer stays. */
export const undoProjectMeta = (id: string, before: ProjectMeta | undefined, after: ProjectMeta) => takeBackIn(store, (all) => {
  const { value, whole } = takeBackFields(all[id], before, after);
  const { [id]: _, ...rest } = all;
  return { value: value ? { ...rest, [id]: value } : rest, whole };
});

export function deleteProjectMeta(projectId: string): void {
  store.set((prev) => {
    if (!(projectId in prev)) return prev;
    const next = { ...prev };
    delete next[projectId];
    return next;
  });
}

export function useProjectMetaMap(): Record<string, ProjectMeta> {
  return store.useValue();
}
