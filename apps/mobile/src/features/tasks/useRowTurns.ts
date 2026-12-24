import { startTransition, useEffect, useMemo, useState } from 'react';

/** Rows drawn at once when a screen of several lists opens: about a screenful. */
export const ROWS_FIRST = 14;

/**
 * For a screen with many lists under each other: the lists of the first screenful draw their rows at once and the ones
 * below in a few turns, each larger than the last, so opening it never waits for all. Gives the keys of the lists that
 * still wait. `screen` changes when the screen shows other lists.
 */
export function useRowTurns(screen: string, lists: readonly { key: string; rows: number }[]): ReadonlySet<string> {
  const [state, setState] = useState({ screen, rows: ROWS_FIRST });
  const rows = state.screen === screen ? state.rows : ROWS_FIRST;
  const waiting = useMemo(() => {
    const later = new Set<string>();
    let above = 0;
    for (const list of lists) {
      if (above >= rows) later.add(list.key);
      above += list.rows;
    }
    return later;
  }, [lists, rows]);
  const done = !waiting.size;
  useEffect(() => {
    if (!done) startTransition(() => setState({ screen, rows: rows * 4 }));
  }, [screen, rows, done]);
  return waiting;
}
