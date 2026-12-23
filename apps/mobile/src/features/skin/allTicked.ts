import { createLocalStore } from '@/lib/localStore';

import { parseTicked, type Ticked } from './state';

/** What the 모두 완료 box ticked today, on this phone only: leaving the screen or closing the app keeps it. */
export const allTicked = createLocalStore<Ticked | null>({
  key: 'dayframe-skin-all-ticked-v1', initial: null, accountScoped: true, parse: (raw) => parseTicked(JSON.parse(raw)),
});
