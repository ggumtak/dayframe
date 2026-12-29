import { MAX_MISTAKE_RAW_CHARS } from './model.ts';

/** One text per box; the 깨달음 box keeps its kind by the name it is stored under. */
export type BoxDrafts = { mistake?: string; insight?: string; resolve?: string };

// Only the 실수노트 box stops at its limit. The others say that a text is too long.
const limits = { mistake: MAX_MISTAKE_RAW_CHARS, insight: Infinity, resolve: Infinity } as const;
const names = Object.keys(limits) as (keyof BoxDrafts)[];

export function parseBoxDrafts(raw: string): BoxDrafts {
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== 'object') return {};
  return mergeBoxDrafts({}, value);
}

/** `before` itself when nothing changes, so an unchanged draft is not written again. A blank text is no draft. */
export function mergeBoxDrafts(before: BoxDrafts, next: object): BoxDrafts {
  const drafts: BoxDrafts = { ...before };
  for (const name of names) {
    if (!Object.hasOwn(next, name)) continue;
    const text = (next as Record<string, unknown>)[name];
    if (typeof text === 'string' && text.trim()) drafts[name] = text.slice(0, limits[name]);
    else delete drafts[name];
  }
  return names.every((name) => drafts[name] === before[name]) ? before : drafts;
}
