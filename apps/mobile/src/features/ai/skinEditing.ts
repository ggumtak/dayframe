import { type Block, type File, parseRoutine, type Routine, type Section } from '../../../../../packages/shared/skincare.ts';
import { uid } from '../../../../../packages/shared/workout.ts';
import { same } from '../sync/records.ts';
import { AFTER_EXERCISE, BEFORE_EXERCISE } from '../skin/copy.ts';
import { fileOf, restoreSkin, save, type SkinBook } from '../skin/state.ts';
import { recordCopy as c } from './recordCopy.ts';

// 에일리 names one line of the 피부 document, or one half day of its week. Everything it does not name is copied from
// the stored document itself, so a line that was cut from the request can never be lost or rewritten.
type Kind = 'title' | 'subtitle' | 'paragraph' | 'bullet' | 'step' | 'cell' | 'closing';
type Line = { n: number; kind: Kind; where: string; text: string; id?: string };
type Change = { text?: string; remove?: boolean; after?: string[] };
export type SkinTargets = { owner: string; document: Routine; lines: Map<string, { line: Line; view: unknown }>; routines: Pick<Section, 'id' | 'title'>[] };
export type SkinEdit = { kind: 'edit_skin_routine'; owner: string; seen: Routine; title: string; detail: string } & (
  { line: number; edit: Change } | { day: number; half: number; routine: string });

export class RoutineChanged extends Error {}
export const SKIN_PARAMS = ['skin_action', 'skin_text', 'skin_day', 'skin_half', 'skin_routine'] as const;
const days = ['월', '화', '수', '목', '금', '토', '일'];
const halves = ['아침', '저녁'];
/** Only a list can take a new line or lose one: a paragraph or a table cell is reworded. */
const listed = (kind: Kind) => kind === 'step' || kind === 'bullet';

/** What the request and the cards call a section. Two with the same title are told apart by their order. */
function sectionNames(doc: Routine) {
  const all = [...doc.routines, ...(doc.exercise ? [doc.exercise] : []), ...(doc.alternative ? [doc.alternative] : []), ...(doc.references ?? [])];
  return (row: { title: string }) => {
    const twins: { title: string }[] = all.filter(other => other.title === row.title);
    return twins.length > 1 ? c.nth(row.title, twins.indexOf(row) + 1) : row.title;
  };
}

/** Every text of the document in reading order, and the same walk to rebuild it with some of them changed. */
function rebuild(doc: Routine, change: (line: Line) => Change | undefined) {
  let n = 0;
  const text = (kind: Kind, where: string, value: string) => change({ n: n++, kind, where, text: value })?.text ?? value;
  const heading = (row: { title: string; subtitle?: string }, where: string) => ({
    title: text('title', where, row.title), ...(row.subtitle !== undefined && { subtitle: text('subtitle', where, row.subtitle) }),
  });
  const list = <T extends string | { id: string; text: string }>(items: T[], kind: Kind, where: string, put: (value: string, item?: T) => unknown) =>
    items.flatMap(item => {
      const own = change({ n: n++, kind, where, ...(typeof item === 'string' ? { text: item } : { id: item.id, text: item.text }) });
      return [...(own?.remove ? [] : [own?.text === undefined ? item : put(own.text, item)]), ...(own?.after ?? []).map(value => put(value))];
    });
  const blocks = (rows: Block[], where: string): unknown[] => rows.flatMap((block): unknown[] => {
    if ('paragraph' in block) return [{ paragraph: text('paragraph', where, block.paragraph) }];
    if ('table' in block) return [{ table: block.table.map(row => row.map(cell => text('cell', where, cell))) }];
    if ('bullets' in block) {
      const bullets = list(block.bullets, 'bullet', where, value => value);
      return bullets.length ? [{ bullets }] : [];
    }
    // A reworded step keeps its ID, and with it today's check.
    const steps = list(block.steps, 'step', where, (value, step) => step ? { ...step, text: value } : value);
    return steps.length ? [{ steps }] : [];
  });
  const name = sectionNames(doc);
  const section = (row: Section) => ({ id: row.id, ...heading(row, name(row)), blocks: blocks(row.blocks, name(row)) });
  return {
    ...heading(doc, ''),
    ...(doc.intro && { intro: blocks(doc.intro, '') }),
    routines: doc.routines.map(section), week: doc.week,
    ...(doc.exercise && { exercise: { ...heading(doc.exercise, name(doc.exercise)),
      before: blocks(doc.exercise.before, name(doc.exercise) + ' · ' + BEFORE_EXERCISE),
      after: blocks(doc.exercise.after, name(doc.exercise) + ' · ' + AFTER_EXERCISE) } }),
    ...(doc.alternative && { alternative: section(doc.alternative) }),
    ...(doc.references && { references: doc.references.map(section) }),
    ...(doc.closing !== undefined && { closing: text('closing', '', doc.closing) }),
  };
}

/** What the request carries: the week first, so it survives a cut, then each line whole with its own target. */
export function skinAttachment(document: Routine, owner: string, checks: unknown) {
  const lines: SkinTargets['lines'] = new Map();
  const sections: { in: string; lines: unknown[] }[] = [];
  rebuild(document, line => {
    if (line.text.trim() || line.kind === 'cell') {
      // A step goes by its own ID. No stored ID can hold a "#".
      const id = line.id ?? '#' + line.n, view = line.id ? { id, text: line.text } : { id, kind: line.kind, text: line.text };
      lines.set(id, { line, view });
      if (sections.at(-1)?.in !== line.where) sections.push({ in: line.where, lines: [] });
      sections.at(-1)!.lines.push(view);
    }
    return undefined;
  });
  const name = sectionNames(document), routines = document.routines.map(row => ({ id: row.id, title: name(row) }));
  const names = new Map(routines.map(row => [row.id, row.title]));
  const record = {
    routines,
    week: document.week.map(([morning, evening], day) => [days[day], names.get(morning), names.get(evening)]),
    checks, sections,
  };
  return { record, skin: { owner, document, lines, routines } satisfies SkinTargets };
}

export function parseSkinEdit(id: string, fields: ReadonlyMap<string, unknown>, { owner, document, lines, routines }: SkinTargets,
  shown: (view: unknown) => boolean): SkinEdit | null {
  const get = (key: string) => typeof fields.get(key) === 'string' ? (fields.get(key) as string).trim() : '';
  const only = (...keys: string[]) => fields.size === keys.length && keys.every(key => !!get(key));
  const action = get('skin_action'), base = { kind: 'edit_skin_routine' as const, owner, seen: document };
  const valid = (edit: SkinEdit) => {
    try { editSkin(document, [edit]); return edit; } catch { return null; }
  };
  if (action === 'week') {
    const day = Number(get('skin_day')) - 1, half = ['morning', 'evening'].indexOf(get('skin_half'));
    const routine = routines.find(row => row.id === get('skin_routine'));
    if (id !== 'skin-week' || !only('skin_action', 'skin_day', 'skin_half', 'skin_routine') || !days[day] || half < 0 || !routine
      || !shown({ id: routine.id, title: routine.title }) || document.week[day][half] === routine.id) return null;
    const before = routines.find(row => row.id === document.week[day][half]);
    return valid({ ...base, day, half, routine: routine.id, title: [before?.title, routine.title].join(' → '),
      detail: c.week(days[day], halves[half], routine.title) });
  }
  const target = lines.get(id);
  if (!target || !shown(target.view)) return null;
  const { line } = target, text = get('skin_text');
  // The same words twice under one heading: the card says which of them.
  const twins = [...lines.values()].filter(other => other.line.where === line.where && other.line.text === line.text);
  const shownText = twins.length > 1 ? c.nth(line.text, twins.indexOf(target) + 1) : line.text;
  if (action === 'remove') {
    if (!only('skin_action') || !listed(line.kind)) return null;
    return valid({ ...base, line: line.n, edit: { remove: true }, title: line.where, detail: c.skinRemove(shownText) });
  }
  if (!only('skin_action', 'skin_text')) return null;
  if (action === 'add_after' && listed(line.kind)) {
    return valid({ ...base, line: line.n, edit: { after: [text] }, title: [line.where, text].filter(Boolean).join(' · '), detail: c.skinAdd(shownText) });
  }
  if (action !== 'replace' || text === line.text) return null;
  return valid({ ...base, line: line.n, edit: { text }, title: line.where || line.text, detail: shownText + ' → ' + text });
}

/** All chosen edits at once, on the document they were made from. Two that touch the same place are refused. */
export function editSkin(seen: Routine, edits: SkinEdit[], generate: () => string = uid): Routine {
  const changes = new Map<number, Change>(), week = seen.week.map(row => [...row] as [string, string]), touched = new Set<string>();
  for (const edit of edits) {
    if (edit.seen !== seen) throw new RoutineChanged();
    if ('routine' in edit) {
      const place = edit.day + '/' + edit.half;
      if (touched.has(place)) throw new RoutineChanged();
      touched.add(place);
      week[edit.day][edit.half] = edit.routine;
      continue;
    }
    const prior = changes.get(edit.line), { after, ...own } = edit.edit;
    if (prior && Object.keys(own).length && ('text' in prior || 'remove' in prior)) throw new RoutineChanged();
    changes.set(edit.line, { ...prior, ...own, ...((prior?.after || after) && { after: [...prior?.after ?? [], ...after ?? []] }) });
  }
  return parseRoutine({ ...rebuild(seen, line => changes.get(line.n)), week }, generate);
}

/** On the newest stored document only: one that changed since the request is left alone. */
export function applySkin(book: SkinBook, owner: string, edits: SkinEdit[]) {
  const before = fileOf(book), seen = edits[0]?.seen;
  if (!before || !seen || edits.some(edit => edit.owner !== owner) || !same(before.document, seen)) throw new RoutineChanged();
  const next = save(book, before.document, editSkin(seen, edits));
  const after = fileOf(next)!;
  return { book: next, undo: [(now: SkinBook) => undoSkin(now, before, after)] };
}

function undoSkin(book: SkinBook, before: File, after: File) {
  if (!same(fileOf(book), after)) throw new RoutineChanged();
  return restoreSkin(book, before);
}
