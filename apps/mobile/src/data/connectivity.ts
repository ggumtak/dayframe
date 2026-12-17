/** Wait briefly for Android's first connection report to avoid a cold offline refetch.
 * If NetInfo never reports, fall back to Query's normal optimistic startup. A real
 * offline event, even a late one, always wins over the fallback. */
export function observeConnectivity(
  listen: (notify: (state: { isConnected: boolean | null }) => void) => () => void,
  setOnline: (value: boolean) => void, graceMs = 1500,
) {
  const timer = setTimeout(() => setOnline(true), graceMs);
  const unsubscribe = listen(state => {
    clearTimeout(timer);
    setOnline(state.isConnected !== false);
  });
  return () => {
    clearTimeout(timer);
    unsubscribe();
  };
}
