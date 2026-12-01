import { uuid } from '@/lib/ids';
import { createLocalStore } from '@/lib/localStore';

export interface BreakIdea { id: string; text: string }

/** Things to do on a break (stretch, water, a short walk). Synced with the account. */
export const breakIdeas = createLocalStore<BreakIdea[]>({
  key: 'dayframe-break-ideas-v1', initial: [], accountScoped: true,
  parse: raw => {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is BreakIdea => !!item && typeof item === 'object'
      && typeof (item as BreakIdea).id === 'string' && typeof (item as BreakIdea).text === 'string');
  },
});

export function addBreakIdea(text: string): void {
  const body = text.trim().slice(0, 120);
  if (body) breakIdeas.set((list) => [...list, { id: uuid(), text: body }]);
}

export function removeBreakIdea(id: string): BreakIdea | undefined {
  const removed = breakIdeas.get().find((item) => item.id === id);
  breakIdeas.set((list) => list.filter((item) => item.id !== id));
  return removed;
}

export function restoreBreakIdea(item: BreakIdea, index: number): void {
  breakIdeas.set((list) => {
    if (list.some((old) => old.id === item.id)) return list;
    const next = [...list];
    next.splice(Math.min(index, next.length), 0, item);
    return next;
  });
}

/** Suggestions offered while the list is empty. */
export const BREAK_IDEA_SAMPLES = ['물 한 잔', '스트레칭', '창밖 보기', '눈 감고 심호흡', '잠깐 걷기'];
