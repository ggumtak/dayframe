import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dayLines, type LineDay, mergeLineDays, type ResolutionLine, writeLine } from '../../../../../packages/shared/resolutionLines.ts';
import { type EditDrafts, lastUnsavedEvening, parseEditDrafts, putEditDraft } from '../diary/editDraftsModel.ts';
import { aboutPage, eveningKey, type EveningPage, eveningPage, otherLines } from './eveningDraft.ts';

const day = '2026-12-28';
const row = (id: string, resolutionId: string, action: string, n = 0): LineDay =>
  writeLine({}, day, null, { resolutionId, situation: '', action, kept: true }, id, Date.parse('2026-12-28T12:00:00Z') + n)[day];
/** What the screen keeps while she types, read back after a restart. */
const leave = (page: EveningPage, texts: { situation?: string; action?: string }, kept = page.kept, drafts: EditDrafts = {}) => {
  let all = putEditDraft(drafts, eveningKey(day, page.slot, 'about'), { from: '', text: aboutPage(page, kept) });
  for (const part of ['situation', 'action'] as const) {
    if (texts[part] !== undefined) all = putEditDraft(all, eveningKey(day, page.slot, part), { from: page.before?.[part] ?? '', text: texts[part] });
  }
  return parseEditDrafts(JSON.stringify(all));
};

test('a draft goes back to the 다짐 it was begun for, whatever is chosen by then', () => {
  const page = eveningPage(day, undefined, {}, 'A')!;
  assert.deepEqual(page, { slot: 'new', resolutionId: 'A', kept: true, before: null });
  const drafts = leave(page, { action: 'A에 대해 쓴 글' }, false);
  assert.deepEqual(eveningPage(day, undefined, drafts, 'B'), { ...page, kept: false });
  assert.deepEqual(eveningPage(day, undefined, drafts, undefined), { ...page, kept: false });
  assert.equal(eveningPage(day, undefined, {}, undefined), null);
  assert.equal(lastUnsavedEvening(drafts, '2026-12-29'), day);
});

test('an edit goes back to its own line, also after that line was changed on another phone', () => {
  const first = row('a', 'A', '하나'), page = eveningPage(day, first, {}, 'B')!;
  assert.deepEqual([page.slot, page.resolutionId, page.before?.id], ['a', 'A', 'a']);
  const drafts = leave(page, { action: '고치던 글' });
  const later = writeLine({ [day]: first }, day, dayLines(first)[0], { resolutionId: 'A', situation: '', action: '다른 폰', kept: true }, 'b')[day];
  const again = eveningPage(day, later, drafts, 'B')!;
  assert.deepEqual([again.slot, again.before?.action], ['a', '하나']);
  assert.deepEqual(otherLines(later, again), []);
  // Saved from there, both texts stay.
  const saved = writeLine({ [day]: later }, day, again.before, { ...again.before!, action: '고치던 글' }, 'c')[day];
  assert.deepEqual(dayLines(saved).map(line => line.action).sort(), ['고치던 글', '다른 폰']);
});

test('a day with two lines opens the one asked for and shows the other', () => {
  const both = mergeLineDays(row('a', 'A', '하나'), row('b', 'B', '둘', 1000));
  const open = (active?: string, asked?: string) => eveningPage(day, both, {}, active, asked)!;
  assert.deepEqual([open('A').slot, open('B').slot, open('C').slot, open('B', 'a').slot, open('B', 'gone').slot], ['a', 'b', 'b', 'a', 'b']);
  assert.deepEqual(otherLines(both, open('A')).map((line: ResolutionLine) => line.id), ['b']);
  // The one asked for wins over an unsaved text of the other, and that text is still there after.
  const drafts = leave(open('A'), { action: '하나 더' });
  assert.deepEqual([eveningPage(day, both, drafts, 'B', 'b')!.slot, eveningPage(day, both, drafts, 'B')!.slot], ['b', 'a']);
});

test('nothing left to continue: unchanged, blank or saved by now', () => {
  const saved = row('a', 'A', '하나'), page = eveningPage(day, saved, {}, 'A')!, fresh = eveningPage(day, undefined, {}, 'A')!;
  assert.deepEqual(eveningPage(day, saved, leave(page, {}), 'A'), page);
  assert.equal(eveningPage(day, undefined, leave(fresh, {}, false), 'B')!.resolutionId, 'B');
  // The save reached the disk and the app was stopped before the draft went.
  assert.equal(eveningPage(day, saved, leave(fresh, { action: '하나' }), 'A')!.slot, 'a');
  // Only 다음엔 was chosen for a written line: that waits as well.
  assert.equal(eveningPage(day, saved, leave(page, {}, false), 'B')!.kept, false);
  // Without its note a text still opens.
  const { [eveningKey(day, 'new', 'about')]: _gone, ...bare } = leave(fresh, { action: '글' });
  assert.deepEqual(eveningPage(day, undefined, bare, 'A'), fresh);
});
