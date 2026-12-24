import { accountApi } from '@/lib/api';
import { ApiFailure, MutationAbortedError } from '@/lib/apiErrors';

import { claimedAccountId } from './client';

/**
 * One write of the signed-in account. Its text goes out only with that account's token, and `current` stops the write
 * between requests: signed out, it waits in the queue like any 401; under another account it ends.
 */
export function accountWrite() {
  const owner = claimedAccountId();
  const current = () => {
    const now = claimedAccountId();
    if (!now) throw new ApiFailure(401, 'UNAUTHORIZED', 'No session');
    if (now !== owner) throw new MutationAbortedError();
    return true;
  };
  current();
  return { owner: owner!, api: accountApi(owner!), current };
}
export type AccountWrite = ReturnType<typeof accountWrite>;
