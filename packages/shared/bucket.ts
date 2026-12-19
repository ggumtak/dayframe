export type Wish = { id: string; title: string; done: boolean };
export type BucketWish = Wish & { alternatives?: string[] };
export type List = { wishes: BucketWish[]; deletedIds: string[] };

export const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
// JSONB cannot represent NUL or lone surrogates. Reject a bad row before storing a
// change that would make every subsequent account sync fail.
const text = (x: unknown): x is string => typeof x === 'string' && !!x.trim() && !x.includes('\0') && !/[\uD800-\uDFFF]/u.test(x);
export const validId = (x: unknown): x is string => text(x) && x.length <= 128;
export const validTitle = (x: unknown): x is string => text(x) && x.length <= 300;
function unique(x: unknown, check: (v: unknown) => v is string): x is string[] {
  return Array.isArray(x) && x.every(check) && new Set(x).size === x.length;
}
export const validIds = (x: unknown): x is string[] => unique(x, validId);

export function parseList(value: unknown): List {
  if (!object(value) || !validIds(value.deletedIds) || !Array.isArray(value.wishes)) throw new Error('Invalid bucket list');
  const seen = new Set(value.deletedIds);
  const wishes = value.wishes.map(row => {
    if (!object(row) || !validId(row.id) || seen.has(row.id) || !validTitle(row.title) || typeof row.done !== 'boolean'
      || (row.alternatives !== undefined && !unique(row.alternatives, validTitle))) throw new Error('Invalid wish');
    seen.add(row.id);
    return { id: row.id, title: row.title, done: row.done, ...(row.alternatives ? { alternatives: [...row.alternatives] } : {}) };
  });
  return { wishes, deletedIds: [...value.deletedIds] };
}
