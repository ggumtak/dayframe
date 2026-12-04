import { createLocalStore } from '@/lib/localStore';

export const todayOrder = createLocalStore<string[]>({
  key: 'dayframe-today-order-v1', initial: [], accountScoped: true,
  // A drop in the first moments of a cold start (before the saved order was read) keeps its rows in front and the rest of
  // the saved order after them, instead of replacing it.
  mergeOnHydrate: (stored, early) => [...early, ...stored.filter((key) => !early.includes(key))],
  parse: raw => {
    const ids: unknown = JSON.parse(raw);
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  },
});
