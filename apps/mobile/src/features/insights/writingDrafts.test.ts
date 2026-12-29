import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dayLines, type LineDay, mergeLineDays, type ResolutionLine, writeLine } from '../../../../../packages/shared/resolutionLines.ts';
import { recordKeys } from '../sync/records.ts';
import type { Insight } from './model.ts';
import {
  BOX, CAPTURE, type Drafts, EMPTY_NOTE, type EveningPage, eveningPage, goneFrom, isBlank, lastUnsavedEvening, lostTexts, noteKey, noteOf, otherLines,
  parseDrafts, readNote, sameDraft, targetOf, tidyDrafts, withOldBox,
} from './writingDraftsModel.ts';

const day = '2026-12-28';
const row = (id: string, resolutionId: string, action: string, n = 0, situation = ''): LineDay =>
  writeLine({}, day, null, { resolutionId, situation, action, kept: true }, id, Date.parse('2026-12-28T12:00:00Z') + n)[day];
/** What the screen keeps while she types, read back after a restart. */
const leave = (page: EveningPage, patch: object, drafts: Drafts = {}): Drafts =>
  parseDrafts(JSON.stringify({ ...drafts, [page.key]: { ...page.left ?? page.saved, ...patch } }));
const tidy = (drafts: Drafts, line?: LineDay, items: Insight[] = []) => tidyDrafts(drafts, items, line ? { [day]: line } : {});
const slot = (page: EveningPage | null) => page?.key.split(':')[2];

test('a draft goes back whole to the 다짐 it was begun for, whatever is chosen by then', () => {
  const page = eveningPage(day, undefined, {}, 'A')!;
  assert.deepEqual(page, { key: `evening:${day}:new:A`, left: null, saved: { day, before: null, resolutionId: 'A', situation: '', action: '', kept: true } });
  const drafts = leave(page, { action: 'A에 대해 쓴 글', kept: false });
  for (const active of ['B', undefined]) {
    const again = eveningPage(day, undefined, tidy(drafts), active)!;
    assert.deepEqual([again.saved, again.left], [page.saved, { ...page.saved, action: 'A에 대해 쓴 글', kept: false }]);
  }
  assert.equal(eveningPage(day, undefined, {}, undefined), null);
  assert.deepEqual(lastUnsavedEvening(drafts, '2026-12-29'), { day, line: undefined });
  assert.equal(lastUnsavedEvening(drafts, day), undefined);
});

test('an evening without writing is no draft, and one whose 다짐 is gone is text to copy, never saved under it', () => {
  const page = eveningPage(day, undefined, {}, 'A')!, item = (id: string, kind: Insight['kind'] = 'resolve') => ({ id, kind, text: id, createdAt: '2026-12-01T00:00:00.000Z' });
  // Only the mode was switched.
  assert.ok(isBlank({ ...page.saved, kept: false }) && !isBlank({ ...page.saved, action: '글' }));
  assert.deepEqual(tidy(leave(page, { kept: false })), {});
  assert.equal(slot(eveningPage(day, undefined, tidy(leave(page, { kept: false })), 'B')), 'new');
  assert.equal(eveningPage(day, undefined, tidy(leave(page, { kept: false })), 'B')?.saved.resolutionId, 'B');

  const drafts = tidy(leave(page, { situation: '회의', action: 'A에 대해 쓴 글' }));
  // A deleted, or made a 깨달음.
  for (const gone of [goneFrom([item('B')]), goneFrom([item('A', 'insight'), item('B')])]) {
    const next = eveningPage(day, undefined, drafts, 'B', undefined, gone)!;
    assert.deepEqual([next.left, next.saved.resolutionId], [null, 'B']);
    assert.deepEqual(lostTexts(drafts, gone).map(([, text]) => text), ['회의\nA에 대해 쓴 글']);
    assert.equal(lastUnsavedEvening(drafts, '2026-12-29', gone), undefined);
    assert.equal(eveningPage(day, undefined, drafts, undefined, undefined, gone), null);
    // What is written for B has a place of its own.
    const both = leave(next, { action: 'B에 대해 쓴 글' }, drafts);
    assert.deepEqual([Object.keys(both).length, eveningPage(day, undefined, both, 'B', undefined, gone)?.left?.action], [2, 'B에 대해 쓴 글']);
  }
  // The deletion was undone: it opens again.
  const back = goneFrom([item('A'), item('B')]);
  assert.deepEqual([eveningPage(day, undefined, drafts, 'B', undefined, back)?.left?.action, lostTexts(drafts, back)], ['A에 대해 쓴 글', []]);
  // A saved line of the deleted one is not opened by itself in place of today's: it stands among the others.
  const line = row('a', 'A', '하나'), gone = goneFrom([item('B')]), fresh = eveningPage(day, line, {}, 'B', undefined, gone)!;
  assert.deepEqual([slot(fresh), fresh.saved.resolutionId, otherLines(line, fresh).length], ['new', 'B', 1]);
  // Nor is what was left of an edit of it, emptied or not. Opened on purpose it goes on, from the list or from another day.
  for (const action of ['', '고치던 글']) {
    const edit = leave(eveningPage(day, line, {}, 'B', 'a', gone)!, { action }), next = eveningPage(day, line, tidy(edit, line), 'B', undefined, gone)!;
    assert.deepEqual([slot(next), next.saved.resolutionId, next.left, otherLines(line, next).map(it => it.id)], ['new', 'B', null, ['a']]);
    assert.equal(eveningPage(day, line, edit, 'B', 'a', gone)?.left?.action, action);
    assert.deepEqual(lastUnsavedEvening(edit, '2026-12-29', gone, { [day]: line }), { day, line: 'a' });
    assert.deepEqual(lostTexts(edit, gone, { [day]: line }), []);
    // Its line was cleared on another phone: nothing is left to open, so the words are shown.
    assert.deepEqual(lostTexts(edit, gone, {}).map(([, text]) => text), action ? [action] : []);
    assert.equal(lastUnsavedEvening(edit, '2026-12-29', gone, {}), undefined);
  }
});

test('an emptied blank is still empty the next time', () => {
  const line = row('a', 'A', '쉬었다', 0, '회의가 길어질'), page = eveningPage(day, line, {}, 'A')!;
  const again = eveningPage(day, line, tidy(leave(page, { situation: '', action: '걸었다' }), line), 'A')!;
  assert.deepEqual([again.left?.situation, again.left?.action, again.saved.situation], ['', '걸었다', '회의가 길어질']);
  const item: Insight = { id: 'i', kind: 'insight', text: '말', createdAt: '2026-12-01T00:00:00.000Z', moment: '버스에서', meaning: '천천히' };
  const { saved } = noteOf(item, {}), drafts = tidy({ [noteKey('i')]: { ...saved, moment: '' } }, undefined, [item]);
  assert.equal(noteOf(item, drafts).left?.moment, '');
  // The other note was changed elsewhere meanwhile: untouched here, it follows.
  const now = noteOf({ ...item, meaning: '다른 폰' }, drafts);
  assert.deepEqual([now.left?.moment, now.left?.meaning, now.left?.from], ['', '다른 폰', { moment: '버스에서', meaning: '다른 폰' }]);
  assert.equal(noteOf(item, { [noteKey('i')]: saved }).left, null, 'nothing changed');
});

test('an edit goes back to its own line, also after that line was changed on another phone', () => {
  const first = row('a', 'A', '하나'), page = eveningPage(day, first, {}, 'B')!;
  assert.deepEqual([slot(page), page.saved.resolutionId, page.saved.before?.id], ['a', 'A', 'a']);
  const later = writeLine({ [day]: first }, day, dayLines(first)[0], { resolutionId: 'A', situation: '', action: '다른 폰', kept: true }, 'b')[day];
  const again = eveningPage(day, later, tidy(leave(page, { action: '고치던 글' }), later), 'B')!;
  assert.deepEqual([slot(again), again.saved.before?.action], ['a', '하나']);
  assert.deepEqual(otherLines(later, again), []);
  // Saved from there, both texts stay.
  const saved = writeLine({ [day]: later }, day, again.saved.before, again.left!, 'c')[day];
  assert.deepEqual(dayLines(saved).map(line => line.action).sort(), ['고치던 글', '다른 폰']);
});

test('a day with two lines opens the one asked for and shows the other', () => {
  const both = mergeLineDays(row('a', 'A', '하나'), row('b', 'B', '둘', 1000));
  const open = (active?: string, asked?: string, drafts: Drafts = {}) => eveningPage(day, both, drafts, active, asked)!;
  assert.deepEqual([open('A'), open('B'), open('C'), open('B', 'a'), open('B', 'gone')].map(slot), ['a', 'b', 'b', 'a', 'b']);
  assert.deepEqual(otherLines(both, open('A')).map((line: ResolutionLine) => line.id), ['b']);
  // The one asked for wins over an unsaved text of the other, and that text is still there after.
  const drafts = leave(open('A'), { action: '하나 더' });
  assert.deepEqual([open('B', 'b', drafts), open('B', undefined, drafts)].map(slot), ['b', 'a']);
});

test('what was saved while the app stopped is no draft any more, also after a later correction', () => {
  const fresh = eveningPage(day, undefined, {}, 'A')!, saved = row('a', 'A', '하나');
  const sent = leave(fresh, { action: '하나', sent: 'a' });
  assert.deepEqual(tidy(sent, saved), {});
  const same = leave(fresh, { action: '하나' });
  assert.equal(tidy(same, saved), same, 'the same words alone say nothing');
  const corrected = writeLine({ [day]: saved }, day, dayLines(saved)[0], { ...dayLines(saved)[0], action: '둘' }, 'b')[day];
  const cleared = writeLine({ [day]: corrected }, day, dayLines(corrected)[0], { ...dayLines(corrected)[0], action: '' }, 'c')[day];
  assert.deepEqual([tidy(sent, corrected), tidy(sent, cleared)], [{}, {}]);
  assert.deepEqual(tidy(leave(eveningPage(day, saved, {}, 'A')!, { action: '' }), cleared), {}, 'a clear');
  assert.equal(tidy(sent), sent, 'not saved: it waits');
  assert.equal(slot(eveningPage(day, saved, tidy(sent, saved), 'A')), 'a');
  // Something else under the same day stays.
  const other = leave(fresh, { action: '둘' });
  assert.equal(tidy(other, saved), other);

  const item: Insight = { id: 'i', kind: 'insight', text: '천천히', createdAt: '2026-12-01T00:00:00.000Z', moment: '버스에서' };
  const note = { ...EMPTY_NOTE, text: '천천히 ', moment: '버스에서' };
  const sentNote = { ...note, sent: 'i' };
  assert.deepEqual(tidy({ [CAPTURE]: sentNote, [BOX]: sentNote, [noteKey('i')]: note }, undefined, [item]), {});
  const waiting = { [CAPTURE]: note, [BOX]: note, [noteKey('i')]: { ...note, moment: '집에서' } };
  assert.equal(tidy(waiting, undefined, [item]), waiting);
});

test('broken or unknown content never opens a box: it is shown as text and stays until it is thrown away', () => {
  const good = leave(eveningPage(day, undefined, {}, 'A')!, { action: '글' }), [key] = Object.keys(good), draft = good[key] as object;
  const bad: [string, unknown, string][] = [
    [key, { ...draft, before: { ids: ['e'] } }, '글'],
    ['evening:2026-02-30:new', { ...draft, day: '2026-02-30' }, '글'],
    [`evening:${day}:a`, { ...draft, situation: 3 }, '글'],
    ['evening:2026-12-27:new', draft, '글'],
    [CAPTURE, { text: '적던 말', moment: ['x'], link: 'https://a.b' }, '적던 말\nhttps://a.b'],
    [noteKey('i'), [1], '[1]'],
    ['later:x', { words: '나중 판' }, '{"words":"나중 판"}'],
  ];
  for (const [at, value, text] of bad) {
    const kept = tidy({ [at]: value });
    assert.deepEqual(lostTexts(kept).map(([, words]) => words), [text]);
    assert.equal(tidy(kept), kept, 'once');
    assert.equal(lastUnsavedEvening(kept, '2027-01-01'), undefined);
    assert.equal(eveningPage(day, undefined, kept, 'A')?.left, null);
    // The box is free for new writing, which does not touch it.
    assert.equal(lostTexts(tidy({ ...kept, [key]: draft })).length, 1);
  }
  assert.deepEqual(lostTexts(parseDrafts('{"evening:적던')), [['lost:', '{"evening:적던']]);
  assert.deepEqual([parseDrafts('null'), lostTexts(good), lostTexts({ x: null })], [{}, [], []]);
  assert.equal(readNote({ text: '글' }), null);
});

test('words of an older 깨달음 box join what the box holds, once', () => {
  const old = { kind: 'resolve' as const, text: '하루에 한 번은 걷기' }, notes = { ...EMPTY_NOTE, moment: '집에서' };
  const taken = withOldBox(notes, old);
  assert.deepEqual([taken, withOldBox(null, old)], [{ ...notes, ...old }, { ...EMPTY_NOTE, ...old }]);
  assert.deepEqual([withOldBox(taken, old), readNote(taken)], [taken, taken]);
  assert.equal(withOldBox({ ...notes, text: '새 글' }, old).text, '하루에 한 번은 걷기\n\n새 글');
});

test('every line of a day is one target to save', () => {
  assert.deepEqual([`evening:${day}:new`, `evening:${day}:a`, noteKey('i'), CAPTURE].map(targetOf), [`evening:${day}`, `evening:${day}`, 'note:i', CAPTURE]);
});

test('only the very same writing counts as saved, and it stays on this phone', () => {
  const note = { ...EMPTY_NOTE, text: '글', shares: ['1'] };
  assert.ok(sameDraft(note, { ...note, sent: 'i', shares: [] }));
  for (const change of [{ text: '글 ' }, { moment: '집' }, { link: 'https://a.b' }]) assert.ok(!sameDraft(note, { ...note, ...change }));
  assert.ok(!sameDraft(undefined, note) && !recordKeys.includes('dayframe-writing-drafts-v1'));
});
