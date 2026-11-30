import { createLocalStore } from '@/lib/localStore';

export const todayOrder = createLocalStore<string[]>({
  key: 'dayframe-today-order-v1', initial: [], accountScoped: true,
  parse: raw => {
    const ids: unknown = JSON.parse(raw);
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  },
});
