import type { QueryClient } from '@tanstack/react-query';

import { writes } from './keys.ts';

/**
 * Whether a screen that opens may read the focus records again. While a start, an end or a delete made here still waits,
 * the server does not know it yet: its answer would bring back a timer that is over, or take away one that runs.
 * The last write to land reads them again by itself (`settle`).
 */
export const mayRereadFocus = (client: Pick<QueryClient, 'isMutating'>) =>
  client.isMutating({ mutationKey: writes.startFocus.slice(0, 2) }) === 0;

/** The same for coming back to the app and for the connection returning: neither may read over a write that waits. */
export function rereadFocus(client: Pick<QueryClient, 'isMutating'>) {
  const may = () => mayRereadFocus(client);
  return { refetchOnMount: may, refetchOnWindowFocus: may, refetchOnReconnect: may };
}
