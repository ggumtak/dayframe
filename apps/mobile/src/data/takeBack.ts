import { onlineManager, type QueryClient } from '@tanstack/react-query';

import { MutationAbortedError } from '../lib/apiErrors.ts';

/**
 * Undo of a write that never left this phone: takes it out of the queue, and off the disk, so nothing is sent. Sending
 * the opposite instead would overwrite what another device recorded meanwhile. Only the very write `written` (the object
 * given to `mutate`), only while offline before its first try, and only when no later write `touches` the same record.
 * False when it may have been sent: then the undo has to be sent too.
 */
export function takeBackWrite<Vars>(
  client: QueryClient, mutationKey: readonly unknown[], written: Vars, touches: (vars: Vars) => boolean,
): boolean {
  if (onlineManager.isOnline()) return false;
  const cache = client.getMutationCache();
  const last = cache.findAll({ mutationKey, status: 'pending' }).filter((item) => touches(item.state.variables as Vars)).at(-1);
  if (!last || last.state.variables !== written || !last.state.isPaused || last.state.failureCount > 0) return false;
  cache.remove(last);
  // It ends without a request once the phone is online: whoever waits for the queue would otherwise wait for it.
  last.setOptions({
    ...last.options, scope: undefined, mutationFn: () => Promise.reject(new MutationAbortedError()),
    onMutate: undefined, onSuccess: undefined, onError: undefined, onSettled: undefined,
  });
  const stop = onlineManager.subscribe((online) => {
    if (online) void last.continue().then(stop, stop);
  });
  return true;
}
