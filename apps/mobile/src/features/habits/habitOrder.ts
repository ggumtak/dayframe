import { createLocalStore } from '@/lib/localStore';

import { orderByIds } from './order';

/** The owner's own order of habits (ids). The server keeps none, so it travels with the account's records. */
export const habitOrder = createLocalStore<string[]>({
  key: 'dayframe-habit-order-v1', initial: [], accountScoped: true,
  parse: raw => {
    const ids: unknown = JSON.parse(raw);
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  },
});

export { orderByIds };
