import { createLocalStore } from '@/lib/localStore';

import { parseSetCount } from './setCountModel';

/** How many 뽀모도로 sets one press of 집중 시작 runs on this phone; null goes on until stopped. Not synced. */
export const focusSetCount = createLocalStore<number | null>({
  key: 'dayframe-focus-set-count-v1', initial: null, accountScoped: true, parse: (raw) => parseSetCount(JSON.parse(raw)),
});
