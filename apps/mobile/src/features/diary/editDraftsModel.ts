/**
 * A change to a saved entry that was left without saving, or a new 하루의 다짐 begun from nothing.
 * `from` is the entry's text when the change began: with it a
 * later save still sees that the entry was changed elsewhere meanwhile, and leaves that text alone.
 */
export type EditDraft = { from: string; text: string };
/** A new 하루의 다짐 has no entry yet. There is one such text, wherever its sheet is opened. */
export const NEW_RESOLUTION = 'resolution:new';
/** `moment` and `meaning` stand beside an insight, by its id or the box they were written in. */
export type EditDraftKey = `${'insight' | 'mistake' | 'moment' | 'meaning' | 'capture' | 'evening'}:${string}` | typeof NEW_RESOLUTION;
export const extraDraftKeys = (id: string): EditDraftKey[] => [`moment:${id}`, `meaning:${id}`];
export const insightDraftKeys = (id: string): EditDraftKey[] => [`insight:${id}`, ...extraDraftKeys(id)];
export type EditDrafts = Record<string, EditDraft>;

/** Under the text box when it opened with a draft. */
export const EDIT_RESUMED = '지난번에 수정하다 저장 안 한 글이에요.\n취소하면 지워지고 저장된 글은 그대로예요.';
export const NEW_RESUMED = '지난번에 쓰다가 저장 안 한 글이에요.\n취소하면 이 글은 지워져요.';

const isText = (value: unknown): value is string => typeof value === 'string';

export function parseEditDrafts(raw: string): EditDrafts {
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(Object.entries(value).flatMap(([key, draft]) =>
    (key === NEW_RESOLUTION || /^(insight|mistake|moment|meaning|capture|evening):./.test(key)) && isText(draft?.from) && isText(draft.text) && draft.text.trim()
      ? [[key, { from: draft.from, text: draft.text }]] : []));
}

/** The latest day before `today` whose 오늘의 한 줄 was begun and left. */
export function lastUnsavedEvening(drafts: EditDrafts, today: string): string | undefined {
  return Object.keys(drafts).flatMap((key) => /^evening:(\d{4}-\d{2}-\d{2}):.+:(situation|action)$/.exec(key)?.[1] ?? [])
    .filter((day) => day < today).sort().at(-1);
}

/** `before` itself when nothing changes, so it is not written again. A blank or unchanged text is no draft. */
export function putEditDraft(before: EditDrafts, key: string, draft: EditDraft | null): EditDrafts {
  const old = before[key];
  if (draft?.text.trim() && draft.text.trim() !== draft.from.trim()) {
    return old?.from === draft.from && old.text === draft.text ? before : { ...before, [key]: { from: draft.from, text: draft.text } };
  }
  if (!old) return before;
  const { [key]: _gone, ...rest } = before;
  return rest;
}

/** Two texts of one box, nothing lost and nothing twice. */
export function joinTexts(earlier: string, later: string): string {
  if (!earlier.trim() || later.includes(earlier.trim())) return later;
  return !later.trim() || earlier.includes(later.trim()) ? earlier : earlier.trimEnd() + '\n\n' + later;
}

/** Typed before the stored drafts could be read: it goes after what waited in the same box, never over it. */
export function mergeEarlyDrafts(stored: EditDrafts, early: EditDrafts): EditDrafts {
  const result = { ...stored };
  for (const [key, draft] of Object.entries(early)) {
    const old = stored[key];
    // An address and the note of an evening page are not texts.
    result[key] = old && !/:(link|about)$/.test(key) ? { from: old.from, text: joinTexts(old.text, draft.text) } : draft;
  }
  return result;
}

/** What the edit sheet opens with. A draft that says what is saved by now has nothing left to continue. */
export function startEdit(drafts: EditDrafts, key: string, saved: string): EditDraft & { resumed: boolean } {
  const draft = drafts[key];
  return draft && draft.text.trim() !== saved.trim() ? { ...draft, resumed: true } : { from: saved, text: saved, resumed: false };
}
