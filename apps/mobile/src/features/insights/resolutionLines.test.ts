import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  dayLines, hydrateLines, importLineDay, type LineDay, lineText, type LineWriting, linesOf, mergeLineDays, parseLines,
  resolutionLinesKey, writeLine,
} from '../../../../../packages/shared/resolutionLines.ts';
import { mergeDevice, sanitizeDevice } from '../backup/device.ts';
import { type Json, mergeRecord, pack, readRecords } from '../sync/records.ts';

const day = '2026-12-28', t = (n: number) => Date.parse('2026-12-28T12:00:00.000Z') + n * 1000;
const say = (situation: string, action = '', extra: Partial<LineWriting> = {}): LineWriting =>
  ({ resolutionId: 'r', situation, action, kept: true, ...extra });
const first = (id: string, writing: LineWriting, n = 0): LineDay => writeLine({}, day, null, writing, id, t(n))[day];
/** Writes over the latest line of the row. */
const edit = (row: LineDay, id: string, writing: LineWriting, n = 1): LineDay => writeLine({ [day]: row }, day, dayLines(row)[0], writing, id, t(n))[day];
const texts = (row: LineDay | undefined) => dayLines(row).map(lineText).sort();
/** The same answer on both devices, and again after either sends it back. */
function both(a: LineDay, b: LineDay) {
  const merged = mergeLineDays(a, b);
  assert.deepEqual(mergeLineDays(b, a), merged);
  assert.deepEqual(mergeLineDays(a, merged), merged);
  assert.deepEqual(mergeLineDays(merged, b), merged);
  return merged;
}

test('a line reads as one sentence, also with one blank, and what was typed is kept as it is', () => {
  assert.equal(lineText(say('답장이 짧게 왔을', '하던 일을 계속했다.')), '답장이 짧게 왔을 때, 나는 하던 일을 계속했다.');
  assert.equal(lineText(say('답장이 짧게 왔을')), '답장이 짧게 왔을 때');
  assert.equal(lineText(say('', '하던 일을 계속했다.')), '나는 하던 일을 계속했다.');
  assert.equal(lineText(say('회의가 길어질', '물부터 마시기', { kept: false })), '회의가 길어질 때, 다음엔 물부터 마시기');
  // Her own 때, 나는 or 다음엔 is not doubled, and none of her words is taken out.
  assert.equal(lineText(say(' 답장이\n짧게  왔을 때, ', '나는 하던 일을 계속했다')), '답장이 짧게 왔을 때, 나는 하던 일을 계속했다');
  assert.equal(lineText(say('', '다음엔 쉬겠다')), '나는 다음엔 쉬겠다');
  assert.equal(lineText(say('', '나는 다음엔 쉬겠다')), '나는 다음엔 쉬겠다');
  assert.equal(lineText(say('', '다음엔 쉬기', { kept: false })), '다음엔 쉬기');
  assert.equal(lineText(say('', '나는')), '나는');
  const typed = say(' 답장이\n짧게  왔을 때, ', '다음엔 쉬겠다 ');
  const [line] = dayLines(first('a', typed));
  assert.deepEqual([line.situation, line.action], [typed.situation, typed.action]);
  assert.equal(dayLines(first('a', say('', '계속\u0000 했다')))[0].action, '계속 했다', 'the server refuses this one');
});

test('writing over a line, clearing it, and fields of a later version', () => {
  const a = first('a', say('가', '나'));
  assert.equal(writeLine({ [day]: a }, day, dayLines(a)[0], say('가', '나'), 'x')[day], a);
  assert.deepEqual(writeLine({}, day, null, say(' ', ''), 'x'), {});
  assert.deepEqual(writeLine({}, '2026-02-30', null, say('가'), 'x'), {});
  const b = edit(a, 'b', say('가', '다'), -500);
  assert.deepEqual([b.edits.map(row => [row.id, row.from, row.since]), b.gone], [[['b', ['a'], { situation: 'a' }]], undefined]);
  const cleared = edit(b, 'x', say('', ''));
  assert.deepEqual(cleared, { edits: [], gone: ['a', 'b'] });
  // A line stays with its 다짐.
  assert.equal(dayLines(edit(a, 'b', say('다', '', { resolutionId: 'q' })))[0].resolutionId, 'r');
  const later = parseLines({ [day]: { edits: [{ ...a.edits[0], mood: 3 }] }, bad: a, '2026-12-27': { situation: 1 } });
  assert.deepEqual(later, { [day]: { edits: [{ ...a.edits[0], mood: 3 }] } });
  // A day is read whole or not at all.
  const [line] = a.edits, { kept: _kept, ...unsaid } = line;
  const damaged: unknown[] = [null, { id: 1 }, unsaid, ...[{ kept: 'yes' }, { at: '어제' }, { from: 'x' }, { from: [''] }, { from: ['a'] }, { from: ['z\u0000'] },
    { since: { action: 1 } }, { resolutionId: '' }, { situation: '가\ud800' }, { mood: '\u0000' }].map(change => ({ ...line, ...change }))];
  for (const edit of damaged) assert.deepEqual(parseLines({ [day]: { edits: [{ ...line, id: 'whole' }, edit] } }), {}, JSON.stringify(edit));
  for (const gone of ['a', [1], ['a']]) assert.deepEqual(parseLines({ [day]: { ...a, gone } }), {});
  assert.equal((edit(later[day], 'b', say('라')).edits[0] as { mood?: number }).mood, 3);
});

test('two edits on one phone never erase what the other wrote, whatever the clocks say', () => {
  // The finding: same clock after a correction, two edits here and one there.
  const base = first('a', say('가', '나'), 0);
  const here = edit(edit(base, 'b', say('가', '하나'), -90), 'c', say('가', '둘'), -90), there = edit(base, 'd', say('가', '셋'), -90);
  assert.deepEqual(texts(both(here, there)), ['가 때, 나는 둘', '가 때, 나는 셋']);
  assert.deepEqual(texts(both(base, here)), ['가 때, 나는 둘']);
});

test('changed blanks meet in one line, and only real differences stay as two, never one glued text', () => {
  const long = '가'.repeat(150);
  let row = first('a', say('회의', long));
  for (let n = 0; n < 6; n++) {
    const one = edit(row, 'one' + n, say(dayLines(row)[0].situation, long + n, { kept: false })), two = edit(row, 'two' + n, say('회의 ' + n, dayLines(row)[0].action, { kept: dayLines(row)[0].kept }));
    row = both(one, two);
    assert.deepEqual(texts(row), ['회의 ' + n + ' 때, 다음엔 ' + long + n]);
  }
  // Both changed only the situation: the action is not repeated into one text.
  const apart = both(edit(row, 'x', { ...dayLines(row)[0], situation: '아침' }), edit(row, 'y', { ...dayLines(row)[0], situation: '저녁' }));
  assert.deepEqual(dayLines(apart).map(line => line.situation).sort(), ['아침', '저녁']);
  assert.ok(dayLines(apart).every(line => line.action === long + 5));
  // Shortened by her on one of them: the other one stays as it was.
  const [top, other] = dayLines(apart), kept = writeLine({ [day]: apart }, day, top, { ...top, situation: '점심' }, 'z')[day];
  assert.deepEqual(dayLines(kept).map(line => line.situation).sort(), [other.situation, '점심'].sort());
  // An edit against a clear: the writing stays. Two edits that emptied a blank each are not one empty line.
  const line = first('a', say('가', '나'));
  assert.deepEqual(texts(both(edit(line, 'x', say('', '')), edit(line, 'b', say('가', '다')))), ['가 때, 나는 다']);
  assert.deepEqual(texts(both(edit(line, 'b', say('가', '')), edit(line, 'c', say('', '나')))), ['가 때', '나는 나']);
});

test('lines for two 다짐 of one day both stay under their own', () => {
  const row = both(first('a', say('가', '나')), first('b', say('다', '라', { resolutionId: 'q' })));
  assert.deepEqual([linesOf({ [day]: row }, 'r'), linesOf({ [day]: row }, 'q')].map(rows => rows.map(({ line }) => lineText(line))), [['가 때, 나는 나'], ['다 때, 나는 라']]);
});

test('sync holds one row a day, merges it here and never takes a missing row for a deletion', () => {
  const a = first('a', say('가', '나')), key = resolutionLinesKey + '/' + day;
  const raw = JSON.stringify({ [day]: a, nonsense: 1 });
  assert.deepEqual(readRecords(resolutionLinesKey, raw), { [key]: a });
  const json = (row: LineDay) => row as unknown as Json;
  assert.equal(pack(resolutionLinesKey, { [key]: json(a), 'dayframe-diary-entries-v1/2026-12-28': {} }), JSON.stringify({ [day]: a }));
  assert.deepEqual(mergeRecord(key, null, json(a), null), a);
  assert.deepEqual(mergeRecord(key, json(a), null, null), a);
  const b = edit(a, 'b', say('가', '다'));
  assert.deepEqual(mergeRecord(key, json(a), json(a), json(b)), b);
  assert.deepEqual(hydrateLines({ [day]: a }, { [day]: b, '2026-12-27': a }), { [day]: b, '2026-12-27': a });
});

test('a random life of two phones and a server ends the same everywhere with every text that was not written over', () => {
  // mulberry32: the same run every time.
  const random = (seed: number) => () => {
    seed = seed + 0x6D2B79F5 | 0;
    let x = Math.imul(seed ^ seed >>> 15, 1 | seed);
    x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x;
    return ((x ^ x >>> 14) >>> 0) / 4294967296;
  };
  const key = resolutionLinesKey + '/' + day;
  for (let run = 0; run < 400; run++) {
    const next = random(run), upTo = (n: number) => Math.floor(next() * n);
    const phones = [0, 1].map(() => ({ row: { edits: [] } as LineDay, base: null as Json, clock: t(upTo(1000) - 500) }));
    let server: LineDay | null = null, count = 0;
    const owner = new Map<string, string>(), over = new Set<string>(), seen: LineDay[] = [];
    const sync = (phone: typeof phones[number], lost = false) => {
      const merged = mergeRecord(key, phone.base, phone.row as unknown as Json, server as unknown as Json) as unknown as LineDay;
      server = merged;
      if (!lost) { phone.row = merged; phone.base = merged as unknown as Json; }
    };
    for (let step = 0; step < 24; step++) {
      const phone = phones[upTo(2)], lines = dayLines(phone.row), line = lines[upTo(lines.length)];
      // A clock that is put right, back or forth, or stands still.
      if (next() < 0.3) phone.clock += (upTo(2000) - 1000) * 1000;
      const act = next();
      if (act < 0.35) sync(phone, next() < 0.3);
      else {
        const text = () => 'w' + run + '.' + count++ + ';', resolutionId = 'r' + upTo(2);
        const writing = act < 0.55 || !line ? { resolutionId, situation: text(), action: next() < 0.5 ? text() : '', kept: next() < 0.5 }
          : act < 0.65 ? { ...line, situation: '', action: '' }
            : { ...line, ...(next() < 0.6 && { situation: text() }), ...(next() < 0.6 && { action: text(), kept: next() < 0.5 }) };
        const before = act < 0.55 ? null : line ?? null;
        for (const blank of ['situation', 'action'] as const) {
          if (writing[blank]) owner.set(writing[blank], before?.resolutionId ?? writing.resolutionId);
          if (before?.[blank] && before[blank] !== writing[blank]) over.add(before[blank]);
        }
        phone.row = writeLine({ [day]: phone.row }, day, before, writing, 'e' + count++, phone.clock)[day];
      }
      seen.push(phone.row);
    }
    for (let i = 0; i < 3; i++) phones.forEach(phone => sync(phone));
    assert.deepEqual(phones[0].row, phones[1].row);
    assert.deepEqual(phones[0].row, server);
    const settled = JSON.stringify(server);
    phones.forEach(phone => sync(phone));
    assert.equal(JSON.stringify(server), settled, 'nothing more to send');
    const shown = dayLines(server!), blanks = shown.flatMap(line => [line.situation, line.action]);
    for (const [text, resolutionId] of owner) if (!over.has(text)) {
      assert.ok(shown.some(line => line.resolutionId === resolutionId && (line.situation === text || line.action === text)), `run ${run} lost ${text}`);
    }
    for (const text of blanks) assert.ok(!text || owner.has(text), 'a glued text: ' + text);
    for (let i = 0; i < 20; i++) {
      const [a, b, c] = [0, 0, 0].map(() => seen[upTo(seen.length)]);
      assert.deepEqual(mergeLineDays(a, b), mergeLineDays(b, a));
      assert.deepEqual(mergeLineDays(mergeLineDays(a, b), c), mergeLineDays(a, mergeLineDays(b, c)));
      assert.deepEqual(mergeLineDays(a, a), a);
      assert.deepEqual(parseLines({ [day]: JSON.parse(JSON.stringify(a)) })[day], a);
    }
  }
});

test('a backup carries lines and the fields beside a 깨달음', () => {
  const a = first('a', say('가', '나')), at = a.edits[0].at, insight = { id: 'i', kind: 'resolve', text: '말', createdAt: at, moment: '버스에서', meaning: '천천히', link: 'https://youtu.be/x' };
  const file = sanitizeDevice({
    [resolutionLinesKey]: JSON.stringify({ [day]: { edits: [{ ...a.edits[0], extra: 1 }], gone: ['z'] }, '2026-12-27': edit(a, 'x', say('', '')) }),
    'dayframe-insights-v1': JSON.stringify([{ ...insight, extra: 1, secret: 'x' }, { ...insight, id: 'j', moment: 3, meaning: ' ', link: 'javascript:1' }]),
  });
  assert.deepEqual(JSON.parse(file[resolutionLinesKey]), { [day]: a });
  assert.deepEqual(JSON.parse(file['dayframe-insights-v1']), [insight, { id: 'j', kind: 'resolve', text: '말', createdAt: at }]);
  assert.equal(sanitizeDevice({ [resolutionLinesKey]: '{}' })[resolutionLinesKey], undefined);
  // Always as new edits of its own, also into an empty phone.
  assert.deepEqual(JSON.parse(mergeDevice({}, file)[resolutionLinesKey]), { [day]: { edits: [{ ...a.edits[0], id: 'file-a' }] } });
});

test('restoring never replaces, clears or drops a line of this phone, and fills only what is empty', () => {
  const a = first('a', say('가', '나'));
  // The finding: the file holds a later edit of the very line that is here.
  const newer = edit(a, 'b', say('가', '고침')), kept = importLineDay(a, newer);
  assert.deepEqual(texts(kept), ['가 때, 나는 고침', '가 때, 나는 나']);
  // An older one of a line changed here since.
  assert.deepEqual(texts(importLineDay(newer, a)), ['가 때, 나는 고침', '가 때, 나는 나']);
  // Twice adds nothing, nor does another phone that restored the same file.
  assert.equal(importLineDay(kept, newer), kept);
  assert.deepEqual(both(kept, importLineDay(a, newer)), kept);
  assert.equal(importLineDay(a, a), a);
  const half = first('h', say('가', '')), filled = importLineDay(half, a);
  assert.deepEqual(texts(filled), ['가 때, 나는 나']);
  assert.equal(importLineDay(a, half), a);
  // Two halves about different moments are not put into one sentence, and another 다짐 keeps its own.
  assert.deepEqual(texts(importLineDay(first('h', say('다', '')), first('g', say('', '라')))), ['나는 라', '다 때']);
  assert.equal(dayLines(importLineDay(a, first('q', say('가', '나', { resolutionId: 'q' })))).length, 2);
  // A line put back can be cleared for good.
  const gone = writeLine({ [day]: kept }, day, dayLines(kept).find(line => line.action === '고침')!, say('', ''), 'x')[day];
  assert.deepEqual(texts(importLineDay(gone, newer)), ['가 때, 나는 나']);
  // Through the file itself.
  const file = sanitizeDevice({ [resolutionLinesKey]: JSON.stringify({ [day]: newer }) });
  const written = mergeDevice({ [resolutionLinesKey]: JSON.stringify({ [day]: a }) }, file)[resolutionLinesKey];
  assert.deepEqual(texts(parseLines(JSON.parse(written))[day]), ['가 때, 나는 고침', '가 때, 나는 나']);
  assert.deepEqual(mergeDevice({ [resolutionLinesKey]: written }, file), {});
});

test('a line changed offline and restored on an empty phone never takes the older one off the server', () => {
  const a = first('a', say('', '하나')), b = edit(a, 'b', say('', '둘'));
  const file = sanitizeDevice({ [resolutionLinesKey]: JSON.stringify({ [day]: b }) });
  for (const here of [{}, { [resolutionLinesKey]: '{}' }] as Record<string, string>[]) {
    const restored = parseLines(JSON.parse(mergeDevice(here, file)[resolutionLinesKey]))[day];
    assert.deepEqual([restored.gone, restored.edits[0].from], [undefined, undefined]);
    assert.deepEqual(texts(both(a, restored)).sort(), ['나는 둘', '나는 하나']);
  }
  // Two phones changed one blank each: what the file says is the joined sentence, not its two halves.
  const c = first('c', say('가', '나')), joined = both(edit(c, 'd', say('다', '나')), edit(c, 'e', say('가', '라')));
  assert.deepEqual(texts(joined), ['다 때, 나는 라']);
  const halves = sanitizeDevice({ [resolutionLinesKey]: JSON.stringify({ [day]: joined }) });
  const beside = parseLines(JSON.parse(mergeDevice({ [resolutionLinesKey]: JSON.stringify({ [day]: a }) }, halves)[resolutionLinesKey]))[day];
  assert.deepEqual(texts(beside).sort(), ['나는 하나', '다 때, 나는 라']);
});

test('restored lines and the choice follow their 다짐 to the ID it gets here', () => {
  const list = 'dayframe-insights-v1', chosen = 'dayframe-active-resolution-v1', at = '2026-12-01T00:00:00.000Z';
  const item = { id: 'r', kind: 'resolve', text: '천천히', createdAt: at }, other = { ...item, id: 's', text: '물 마시기' };
  const file = sanitizeDevice({ [list]: JSON.stringify([item, other]), [chosen]: JSON.stringify({ id: 'r', at }),
    [resolutionLinesKey]: JSON.stringify({ [day]: both(first('a', say('가', '나')), first('b', say('', '셋', { resolutionId: 's' }))) }) });
  const here = { [list]: JSON.stringify([{ ...item, kind: 'insight', text: '여기서 고친 말' }]) };
  const written = mergeDevice(here, file), items = JSON.parse(written[list]) as { id: string; text: string }[];
  const own = items.find(row => row.text === '천천히')!.id;
  assert.notEqual(own, 'r');
  assert.equal(JSON.parse(written[chosen]).id, own);
  assert.deepEqual(dayLines(parseLines(JSON.parse(written[resolutionLinesKey]))[day]).map(line => [line.resolutionId, line.action]).sort(), [[own, '나'], ['s', '셋']].sort());
  // Restored once more it finds its way again and adds nothing.
  assert.deepEqual(mergeDevice({ ...here, ...written }, file), {});
  // The same words as a 깨달음 are no 다짐: the choice and the lines need one.
  const same = { [list]: JSON.stringify([{ ...item, kind: 'insight' }]) }, beside = mergeDevice(same, file);
  const made = (JSON.parse(beside[list]) as { id: string; kind: string; text: string }[]).filter(row => row.text === '천천히');
  assert.deepEqual(made.map(row => [row.id, row.kind]), [['r', 'insight'], ['file-r', 'resolve']]);
  assert.equal(JSON.parse(beside[chosen]).id, 'file-r');
  assert.deepEqual(mergeDevice({ ...same, ...beside }, file), {});
});

test('no letter the server refuses gets in from a file, in a text or an ID', () => {
  const bad = '\u0000\ud800', list = 'dayframe-insights-v1', chosen = 'dayframe-active-resolution-v1', at = '2026-12-01T00:00:00.000Z';
  const file = sanitizeDevice({
    [list]: JSON.stringify([{ id: 'r' + bad, kind: 'resolve', text: '말' + bad, createdAt: at, moment: '곳' + bad, meaning: bad + '뜻' }]),
    [chosen]: JSON.stringify({ id: 'r' + bad, at }),
    [resolutionLinesKey]: JSON.stringify({ [day]: { edits: [{ ...first('a', say('가')).edits[0], id: 'a' + bad, resolutionId: 'r' + bad, from: ['x' + bad], since: { situation: 'x' + bad } }] } }),
  });
  assert.deepEqual(Object.keys(file).sort(), [chosen, list, resolutionLinesKey].sort());
  assert.doesNotMatch(Object.values(file).join(), /\\u0000|\\ud800|\u0000/i);
  assert.deepEqual([JSON.parse(file[chosen]).id, JSON.parse(file[list])[0].id, JSON.parse(file[resolutionLinesKey])[day].edits[0].resolutionId], ['r', 'r', 'r']);
});

test('restoring fills the empty fields of a 깨달음 that is here and keeps a different one beside it', () => {
  const key = 'dayframe-insights-v1', bare = { id: 'i', kind: 'insight', text: '말', createdAt: '2026-12-01T00:00:00.000Z' };
  const full = { ...bare, moment: '버스에서', meaning: '천천히', link: 'https://youtu.be/x' };
  const restore = (here: object[], file: object[]) => {
    const raw = mergeDevice({ [key]: JSON.stringify(here) }, sanitizeDevice({ [key]: JSON.stringify(file) }))[key];
    return raw ? JSON.parse(raw) as object[] : here;
  };
  // An older copy of the same entry, with a field of a later version.
  assert.deepEqual(restore([{ ...bare, pinned: true, later: 1 }], [full]), [{ ...full, pinned: true, later: 1 }]);
  const mine = { ...bare, moment: '집에서' }, both = restore([mine], [full]);
  assert.deepEqual(both, [mine, { ...full, id: 'file-i' }]);
  assert.equal(restore(both, [full]), both, 'twice adds nothing');
  assert.deepEqual(restore([{ ...bare, text: '고친 말' }], [full]), [{ ...bare, text: '고친 말' }, { ...full, id: 'file-i' }]);
  const here = [full];
  assert.equal(restore(here, [bare]), here, 'an older file has nothing to add');
  assert.deepEqual(restore([bare], [{ ...bare, id: 'k' }]), [bare, { ...bare, id: 'k' }]);
});

test('the lines of one 다짐, oldest first', () => {
  const a = first('a', say('가')), other = first('o', say('나', '', { resolutionId: 'q' }));
  const map = { '2026-12-27': a, '2026-12-21': a, '2026-12-20': a, '2026-12-25': other, '2026-12-26': edit(a, 'x', say('', '')) };
  assert.deepEqual(linesOf(map, 'r', '2026-12-21').map(row => row.day), ['2026-12-21', '2026-12-27']);
  assert.equal(linesOf(map, 'r').length, 3);
  assert.deepEqual(linesOf(map, 'r', '2026-12-20', '2026-12-21').map(row => row.day), ['2026-12-20', '2026-12-21']);
});
