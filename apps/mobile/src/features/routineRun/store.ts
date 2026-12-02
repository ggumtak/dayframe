import { createLocalStore } from '@/lib/localStore';

import { normalizeDurations } from './durations';

export interface AllowedApp { package: string; label: string }

/** The apps that may be opened during any routine run, besides each routine's own app. Travels with the account. */
export const routineApps = createLocalStore<AllowedApp[]>({
  key: 'dayframe-routine-apps-v1', initial: [], accountScoped: true,
  parse: raw => {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is AllowedApp => !!item && typeof item === 'object'
      && typeof (item as AllowedApp).package === 'string' && typeof (item as AllowedApp).label === 'string');
  },
});

/** The 루틴 실행 lengths the owner entered (minutes), offered for every habit. Travels with the account. */
export const routineDurations = createLocalStore<number[]>({
  key: 'dayframe-routine-durations-v1', initial: [], accountScoped: true,
  parse: (raw) => normalizeDurations(JSON.parse(raw)),
});
