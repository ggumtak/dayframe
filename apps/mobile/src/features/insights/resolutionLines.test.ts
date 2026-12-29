import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  cleanBlank, cleanLines, hasWriting, hydrateLines, importLine, lineText, type LineWriting, linesOf, mergeLines, parseLines, type ResolutionLine,
  resolutionLinesKey, writeLine,
} from '../../../../../packages/shared/resolutionLines.ts';
import { mergeDevice, sanitizeDevice } from '../backup/device.ts';
import { type Json, mergeRecord, pack, readRecords } from '../sync/records.ts';

const day = '2026-12-28', t = (n: number) => Date.parse('2026-12-28T12:00:00.000Z') + n * 1000;
const say = (situation: string, action = '', extra: Partial<LineWriting> = {}): LineWriting =>
  ({ resolutionId: 'r', situation, action, kept: true, ...extra });
const first = (writing: LineWriting, n = 0) => writeLine({}, day, writing, t(n))[day];
const edit = (line: ResolutionLine, writing: LineWriting, n: number) => writeLine({ [day]: line }, day, writing, t(n))[day];
/** The same answer on both devices, and again after either sends it back. */
function both(a: ResolutionLine, b: ResolutionLine, base?: ResolutionLine) {
  const merged = mergeLines(a, b, base);
  assert.deepEqual(mergeLines(b, a, base), merged);
  assert.deepEqual(mergeLines(a, merged, base), merged);
  assert.deepEqual(mergeLines(merged, b, b), merged);
  return merged;
}

test('a line reads as one sentence, also with one blank', () => {
  assert.equal(lineText(say('답장이 짧게 왔을', '하던 일을 계속했다.')), '답장이 짧게 왔을 때, 나는 하던 일을 계속했다.');
  assert.equal(lineText(say('답장이 짧게 왔을')), '답장이 짧게 왔을 때');
  assert.equal(lineText(say('', '하던 일을 계속했다.')), '나는 하던 일을 계속했다.');
  assert.equal(lineText(say('회의가 길어질', '물부터 마시기', { kept: false })), '회의가 길어질 때, 다음엔 물부터 마시기');
  assert.equal(cleanBlank('situation', ' 답장이\n짧게  왔을 때, '), '답장이 짧게 왔을');
  assert.equal(cleanBlank('action', '나는 하던 일을\u0000 계속했다'), '하던 일을 계속했다');
  assert.equal(cleanBlank('action', '나는'), '나는');
});

test('writing keeps the day once, clearing leaves an explicit empty row, and fields of a later version stay', () => {
  const map = writeLine({}, day, say('가', '나'), t(0));
  assert.equal(writeLine(map, day, say(' 가 ', '나'), t(1)), map);
  assert.deepEqual(writeLine({}, day, say(' ', '')), {});
  assert.deepEqual(writeLine({}, '2026-02-30', say('가')), {});
  const cleared = writeLine(map, day, say('', ''), t(1))[day];
  assert.ok(!hasWriting(cleared));
  assert.deepEqual(cleared.from, [map[day].at]);
  // An earlier clock still gives a later version.
  assert.ok(edit(map[day], say('다'), -500).at > map[day].at);
  const later = parseLines({ [day]: { ...map[day], mood: 3, from: 'x' }, bad: map[day], '2026-12-27': { situation: 1 } });
  assert.deepEqual(later, { [day]: { ...map[day], mood: 3 } });
  assert.equal((writeLine(later, day, say('라'), t(2))[day] as ResolutionLine & { mood?: number }).mood, 3);
});

test('an edit replaces what it was made from, whatever the base says', () => {
  const a = first(say('가', '나')), b = edit(a, say('가', '다'), 1), c = edit(b, say('가', '라'), 2);
  assert.deepEqual(both(a, c), c);
  assert.deepEqual(both(b, c, a), c);
  const gone = edit(c, say('', ''), 3);
  assert.deepEqual(both(a, gone), gone);
});

test('two lines written apart both stay in one, the later first', () => {
  const a = first(say('가', '나')), b = first(say('다', '라'), 5);
  const merged = both(a, b);
  assert.equal(lineText(merged), '다 때, 나는 라 / 가 때, 나는 나');
  // Shortened by her: the parts do not come back.
  const short = edit(merged, say('다', '라'), 9);
  assert.deepEqual(both(short, a), short);
  // One side changed since the common version; a server's writer may not name what it was made from.
  const other = { ...say('마'), at: new Date(t(7)).toISOString() };
  assert.deepEqual(both(a, other, a), other);
  // Cleared here, written there: the writing stays.
  const cleared = edit(first(say('가'), 0), say('', ''), 6);
  assert.deepEqual(both(cleared, b), b);
  assert.deepEqual(hydrateLines({ [day]: a }, { [day]: c(a), '2026-12-27': b }), { [day]: c(a), '2026-12-27': b });
  function c(line: ResolutionLine) { return edit(line, say('새로'), 20); }
});

test('sync holds one row a day, merges it here and never takes a missing row for a deletion', () => {
  const a = first(say('가', '나')), key = resolutionLinesKey + '/' + day;
  const raw = JSON.stringify({ [day]: a, nonsense: 1 });
  assert.deepEqual(readRecords(resolutionLinesKey, raw), { [key]: a });
  assert.equal(pack(resolutionLinesKey, { [key]: a as unknown as Json, 'dayframe-diary-entries-v1/2026-12-28': {} }), JSON.stringify({ [day]: a }));
  const json = (line: ResolutionLine) => line as unknown as Json;
  assert.deepEqual(mergeRecord(key, null, json(a), null), a);
  assert.deepEqual(mergeRecord(key, json(a), null, null), a);
  const b = edit(a, say('가', '다'), 1);
  assert.deepEqual(mergeRecord(key, json(a), json(a), json(b)), b);
});

test('a backup carries lines and the fields beside a 깨달음, and restoring never undoes a clear or loses a line', () => {
  const a = first(say('가', '나')), insight = { id: 'i', kind: 'resolve', text: '말', createdAt: a.at, moment: '버스에서', meaning: '천천히', link: 'https://youtu.be/x' };
  const file = sanitizeDevice({
    [resolutionLinesKey]: JSON.stringify({ [day]: { ...a, extra: 1 }, '2026-12-27': edit(a, say('', ''), 1) }),
    'dayframe-insights-v1': JSON.stringify([{ ...insight, extra: 1, secret: 'x' }, { ...insight, id: 'j', moment: 3, meaning: ' ', link: 'javascript:1' }]),
  });
  assert.deepEqual(JSON.parse(file[resolutionLinesKey]), { [day]: a });
  assert.deepEqual(JSON.parse(file['dayframe-insights-v1']), [insight, { id: 'j', kind: 'resolve', text: '말', createdAt: a.at }]);
  assert.equal(sanitizeDevice({ [resolutionLinesKey]: '{}' })[resolutionLinesKey], undefined);

  const restore = (here: ResolutionLine) =>
    JSON.parse(mergeDevice({ [resolutionLinesKey]: JSON.stringify({ [day]: here }) }, file)[resolutionLinesKey] ?? 'null')?.[day] ?? here;
  const newer = edit(a, say('가', '고침'), 1), cleared = edit(a, say('', ''), 1);
  assert.deepEqual(restore(newer), newer);
  assert.deepEqual(restore(cleared), cleared);
  assert.equal(lineText(restore(first(say('다'), 3))), '가 때, 나는 나 / 다 때');
  assert.deepEqual(JSON.parse(mergeDevice({}, file)[resolutionLinesKey]), { [day]: a });
  assert.deepEqual(importLine(cleared, a), cleared);
  assert.deepEqual(cleanLines({ [day]: { ...a, action: '나\u0000' } })[day].action, '나');
});

test('the lines of one 다짐 within a week, oldest first', () => {
  const a = first(say('가')), other = first(say('나', '', { resolutionId: 'q' }));
  const map = { '2026-12-27': a, '2026-12-21': a, '2026-12-20': a, '2026-12-25': other, '2026-12-26': edit(a, say('', ''), 1) };
  assert.deepEqual(linesOf(map, 'r', '2026-12-21', '2026-12-27').map(row => row.day), ['2026-12-21', '2026-12-27']);
  assert.equal(linesOf(map, 'r').length, 3);
});
