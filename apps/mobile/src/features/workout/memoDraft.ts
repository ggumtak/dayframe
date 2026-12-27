import {
  archive, clean, type Draft, type Entry, memoLimit, monthKey, openDraft, readWorkout, tipLimit, validWriting,
} from '../../../../../packages/shared/workout.ts';
import type { recordDisk } from '../sync/disk.ts';

// The native maxLength counts UTF-16 units. A paste at the limit must not
// leave half a surrogate in the JSON that will eventually reach Postgres.
export function writingInput(raw: string, kind: 'memo' | 'tip') {
  const text = kind === 'memo' ? raw.replace(/[\r\n\u2028\u2029]+/g, ' ') : raw;
  return text.slice(0, kind === 'memo' ? memoLimit : tipLimit).replace(/[\0\uD800-\uDFFF]/gu, '');
}

// Keep tiny, private recovery writes outside the v1 book. Unknown keys
// inside the book would quarantine the whole account on an older client.
export const writingPrefix = (owner: string) => 'local/workout-text-v1/' + encodeURIComponent(owner) + '/';
export type MemoDraft = { session: string; lines: [string, string][] };

export function withMemos(draft: Draft, lines: ReadonlyMap<string, string>): Draft {
  if (!lines.size) return draft;
  const blocks = draft.blocks.map(group => group.map(ex => {
    const text = lines.get(ex.id);
    if (text === undefined || text === (ex.memo ?? '')) return ex;
    const next = { ...ex };
    if (text.trim()) next.memo = text.trim();
    else delete next.memo;
    return next;
  }));
  return { ...draft, blocks };
}

export function resumeMemos(draft: Draft, raw: string | null) {
  if (!raw) return draft;
  let saved;
  try { saved = JSON.parse(raw); } catch { return draft; }
  if (saved?.session !== draft.id || !Array.isArray(saved.lines)) return draft;
  const lines = new Map<string, string>();
  for (const line of saved.lines) {
    if (Array.isArray(line) && typeof line[0] === 'string' && validWriting(line[1], 'memo')) lines.set(line[0], line[1]);
  }
  return withMemos(draft, lines);
}

// History and tip editors have explicit save/cancel. Keep their interrupted
// work local, too. In history, write the set snapshot only on a structural
// edit. Subsequent keystrokes need just the small id -> text journal.
type Access = <T>(fn: (disk: typeof recordDisk, live?: string) => Promise<T>) => Promise<T>;
export function createWritingJournal(owner: string, access: Access, liveKey = 'live') {
  const prefix = writingPrefix(owner);
  const tipKey = (name: string) => prefix + 'tip/' + clean(name);
  const pastKeys = (id: string) => ['row/', 'lines/'].map(part => prefix + part + id);
  let snapshot: Draft | undefined;
  let pending: MemoDraft | undefined;
  return {
    live(value: MemoDraft) {
      pending = value;
      return access(async (disk, live) => {
        if (live !== value.session) throw new Error('Workout changed');
        await disk.setItem(prefix + liveKey, JSON.stringify(value));
      });
    },
    // Retire only the journal incorporated in this particular .active save.
    // A second keystroke may already be waiting on the same disk queue.
    async checkpoint(write: Promise<void>) {
      const saved = pending;
      await write;
      if (!saved || pending !== saved) return;
      await access(async (disk, live) => {
        if (pending !== saved) return;
        if (live === saved.session) await disk.removeItem(prefix + liveKey);
        if (pending === saved) pending = undefined;
      });
    },
    tip: (name: string, text: string | null) => access(disk =>
      text === null ? disk.removeItem(tipKey(name)) : disk.setItem(tipKey(name), JSON.stringify(text))),
    readTip: (name: string) => access(async disk => {
      const raw = await disk.getStrict(tipKey(name));
      const value = raw && JSON.parse(raw);
      return validWriting(value, 'tip') ? value : undefined;
    }),
    history: (draft: Draft, value: MemoDraft) => access(async disk => {
      const source = draft.source;
      if (!source?.start || draft.id !== value.session) throw new Error('Workout changed');
      const [row, lines] = pastKeys(draft.id);
      const writes: [string, string][] = [[lines, JSON.stringify(value)]];
      if (snapshot !== draft) {
        const edited = archive({ ...draft, name: draft.name.trim() || source.name }, false, source.end);
        writes.push([row, JSON.stringify({ source, edited, ids: draft.blocks.flat().map(ex => ex.id) })]);
      }
      await disk.multiSet(writes);
      snapshot = draft;
    }),
    readHistory: (entry: Entry) => access(async disk => {
      const [[, row], [, lines]] = await disk.multiGet(pastKeys(entry.id), true);
      if (!row || !lines) return;
      let saved;
      try { saved = JSON.parse(row); } catch { return; }
      if (!saved) return;
      const { source, edited, ids } = saved;
      const check = (value: Entry) => {
        try { readWorkout(monthKey(entry.start), { version: 1, rows: [value] }); } catch { return false; }
        return value.id === entry.id && value.start === entry.start;
      };
      if (!check(source) || !check(edited) || !Array.isArray(ids) || new Set(ids).size !== ids.length) return;
      const draft = openDraft(edited, false, []);
      const exercises = draft.blocks.flat();
      if (exercises.length !== ids.length || !ids.every(id => typeof id === 'string')) return;
      exercises.forEach((ex, i) => { ex.id = ids[i]; });
      // Keep the original source for saveEntry's conflict-copy guard.
      return resumeMemos({ ...draft, source }, lines);
    }),
    clearHistory: (id: string) => access(async disk => {
      snapshot = undefined;
      await disk.multiRemove(pastKeys(id));
    }),
  };
}
export type WritingJournal = ReturnType<typeof createWritingJournal>;

// One buffer per editor, independent of virtualized card lifetimes. Every
// set operation and finish takes a fresh snapshot, even before the timer.
export function memoBuffer(session: string, save: (draft: MemoDraft) => void) {
  const lines = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: (() => void) | undefined;
  function cancel() {
    clearTimeout(timer);
    timer = undefined;
    pending = undefined;
  }
  function commit() {
    const flush = pending;
    cancel();
    flush?.();
  }
  return {
    read: (id: string) => lines.get(id),
    update(id: string, value: string, flush: () => void) {
      lines.set(id, value);
      save({ session, lines: [...lines] });
      cancel();
      pending = flush;
      timer = setTimeout(commit, 300);
    },
    apply: (draft: Draft) => withMemos(draft, lines),
    commit, cancel, clear: () => lines.clear(),
  };
}
export type MemoBuffer = Pick<ReturnType<typeof memoBuffer>, 'read' | 'update' | 'apply' | 'commit'>;
