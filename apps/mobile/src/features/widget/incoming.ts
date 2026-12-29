// STAND-IN: the widget branch brings the real file, which replaces this one at the merge.
// Previews hand over shares in `globalThis.shares`: { [id]: text }, or null for a read that fails.
const held = globalThis as { shares?: Record<string, string> | null };

export async function readShares(ids: string[]): Promise<{ id: string; text: string }[]> {
  if (held.shares === null) throw new Error('unread');
  return ids.flatMap(id => held.shares?.[id] === undefined ? [] : [{ id, text: held.shares[id] }]);
}
export async function acceptShares(ids: string[]): Promise<void> {
  for (const id of ids) delete held.shares?.[id];
}
