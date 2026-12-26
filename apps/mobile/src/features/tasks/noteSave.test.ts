import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ApiFailure, shouldRetryWrite } from '../../lib/apiErrors.ts';
import { mergeNotes } from './noteMerge.ts';
import { MAX_NOTES, saveNote, wroteLines } from './noteSave.ts';

type Row = { notes: string | null; updated_at: string };
type Port = Parameters<typeof saveNote<Row>>[0];
type Save = (port: Port, from: string, mine: string) => Promise<unknown>;
/** An app from before: it looks, merges and writes, whatever happened in between. */
const older: Save = async ({ read, force }, from, mine) => {
  const merged = mergeNotes(from, mine, (await read()).notes ?? '');
  return force(merged.trim() ? merged : null);
};

/**
 * One stored note and a few devices, each with a queue of saves sent in order. `choose` decides which waiting request the
 * server takes next and what becomes of it: answered, its answer lost, never arrived, or given up on and arriving later.
 */
async function play(start: string, devices: { save: Save; steps: string[] }[], choose: (n: number) => number, losses = 0) {
  let row: Row = { notes: start || null, updated_at: '0' }, time = 0;
  const store = (notes: string | null) => (row = { notes, updated_at: String(++time) });
  const waiting: { serve: () => Row | undefined; resolve: (row: never) => void; reject: (error: Error) => void }[] = [];
  const late: (() => unknown)[] = [];
  const ask = (serve: () => Row | undefined) =>
    new Promise<never>((resolve, reject) => { waiting.push({ serve, resolve, reject }); });
  const port: Port = {
    read: () => ask(() => row), current() {},
    write: (notes, at) => ask(() => (row.updated_at === at ? store(notes) : undefined)),
    force: notes => ask(() => store(notes)),
  };
  let running = devices.length, failed: unknown;
  for (const { save, steps } of devices) {
    void (async () => {
      for (let i = 0, from = start; i < steps.length; from = steps[i++]) {
        // The queue tries again until the server gives an answer that counts.
        for (;;) {
          try { await save(port, from, steps[i]); break; }
          catch (error) { if (!shouldRetryWrite(error)) throw error; }
        }
      }
    })().catch(error => { failed = error; }).finally(() => { running--; });
  }
  while (running) {
    await new Promise(setImmediate);
    const fates = losses > 0 ? 4 : 1;
    const pick = choose(waiting.length * fates + late.length);
    if (pick >= waiting.length * fates) { late.splice(pick - waiting.length * fates, 1)[0](); continue; }
    if (!waiting.length) continue;
    const [request] = waiting.splice(Math.floor(pick / fates), 1), fate = pick % fates;
    if (fate) losses--;
    if (fate === 0) request.resolve(request.serve() as never);
    else {
      if (fate === 1) request.serve();
      if (fate === 3) late.push(request.serve);
      request.reject(new Error('timeout'));
    }
    await new Promise(setImmediate);
  }
  for (const arrive of late) arrive();
  if (failed) throw failed;
  return row.notes ?? '';
}

/** Every order there is: each run repeats the choices of the one before and takes the next branch at its end. */
async function everyOrder(run: (choose: (n: number) => number) => Promise<void>) {
  let path: { at: number; of: number }[] = [], runs = 0;
  do {
    let depth = 0;
    await run(of => {
      if (depth === path.length) path.push({ at: 0, of });
      return path[depth++].at;
    });
    runs++;
    path = path.slice(0, depth);
    while (path.length && path.at(-1)!.at + 1 >= path.at(-1)!.of) path.pop();
    if (path.length) path.at(-1)!.at++;
  } while (path.length);
  return runs;
}

const lines = (...text: string[]) => text.join('\n');
const base = lines('우유', '빵', '달걀');
const A = lines('우유 2개', '빵', '달걀', '사과'), B = lines('우유', '빵', '두부');
const sorted = (text: string) => text.split('\n').sort();
for (const [from, theirs, mine, expected] of [
  [lines('5', '5', '10'), '', lines('10', '10', '5', '5'), lines('10', '10')],
  [lines('5', '10'), '5', lines('10', '20', '5', '5'), lines('20', '5', '5')],
]) test('lost note replies settle after one write when the peer ' + (theirs ? 'removed a line' : 'cleared the note'), async () => {
  let row: Row = { notes: theirs || null, updated_at: '0' }, writes = 0;
  const port: Port = {
    read: async () => row, current() {}, force: async () => assert.fail('unexpected unconditional save'),
    write: async (notes, at) => {
      assert.equal(at, row.updated_at);
      row = { notes, updated_at: String(++writes) };
      if (writes <= 4) throw new Error('lost reply');
      return row;
    },
  };
  for (;;) {
    try { await saveNote(port, from, mine); break; }
    catch (error) { assert.match(String(error), /lost reply/); }
  }
  assert.deepEqual({ writes, notes: row.notes }, { writes: 1, notes: expected });
});

const both = sorted(lines('우유 2개', '빵', '사과', '두부'));

test('two devices saving at the same moment keep both texts, in every order', async () => {
  const runs = await everyOrder(async choose => {
    assert.deepEqual(sorted(await play(base, [{ save: saveNote, steps: [A] }, { save: saveNote, steps: [B] }], choose)), both);
  });
  assert.ok(runs >= 6, String(runs));
  // The same orders do lose a text without the condition.
  let lost = 0;
  await everyOrder(async choose => {
    const text = await play(base, [{ save: older, steps: [A] }, { save: older, steps: [B] }], choose);
    if (sorted(text).join() !== both.join()) lost++;
  });
  assert.ok(lost > 0);
});

test('a lost request, a lost answer or one that arrives late changes nothing', async () => {
  const runs = await everyOrder(async choose => {
    assert.deepEqual(sorted(await play(base, [{ save: saveNote, steps: [A] }, { save: saveNote, steps: [B] }], choose, 1)), both);
  });
  assert.ok(runs > 100, String(runs));
});

test('an app from before never loses its text to this one, and this one loses its own only inside the other\'s look and write', async () => {
  let kept = 0;
  const runs = await everyOrder(async choose => {
    const text = await play(base, [{ save: saveNote, steps: [A] }, { save: older, steps: [B] }], choose);
    assert.ok(text.includes('두부'));
    if (sorted(text).join() === both.join()) kept++;
  });
  assert.ok(kept > 0 && kept < runs);
});

test('random typing on three devices with lost answers keeps every last line once and settles', async () => {
  let seed = 5;
  const random = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
  for (let run = 0; run < 400; run++) {
    const from = Array.from({ length: random(4) }, (_, i) => 'b' + i);
    const devices = ['x', 'y', 'z'].slice(0, 2 + random(2)).map(by => {
      const steps: string[] = [];
      let text = [...from];
      for (let n = 1 + random(3); n > 0; n--) {
        // One line grows as it is typed, a line of before may go.
        const at = text.findIndex(line => line.startsWith(by));
        text = at < 0 ? text.toSpliced(random(text.length + 1), 0, by + n) : text.with(at, text[at] + n);
        if (!random(3)) text = text.filter(line => line !== 'b' + random(4));
        steps.push(text.join('\n'));
      }
      return { save: saveNote as Save, steps };
    });
    const found = (await play(from.join('\n'), devices, random, random(4))).split('\n').filter(Boolean);
    const last = devices.map(({ steps }) => steps.at(-1)!.split('\n'));
    const wanted = [...from.filter(line => last.every(text => text.includes(line))),
      ...last.flatMap(text => text.filter(line => !from.includes(line)))];
    assert.deepEqual(found.toSorted(), wanted.filter(Boolean).toSorted(), JSON.stringify({ from, devices, found }));
  }
});

const force = () => assert.fail('saved without the condition');

test('other changes to the to-do only make the save look again, and it gives up for a while instead of forever', async () => {
  let row: Row = { notes: '약속', updated_at: '0' }, looks = 0, busy = 3;
  const port = {
    current() {}, force,
    read: async () => { looks++; return row; },
    write: async (notes: string | null, at: string) => {
      // Completed, moved or reordered elsewhere in the meantime.
      if (busy-- > 0) row = { ...row, updated_at: String(looks) };
      return row.updated_at === at ? (row = { notes, updated_at: 'done' }) : undefined;
    },
  };
  await saveNote(port, '약속', '약속 3시');
  assert.deepEqual([row.notes, looks], ['약속 3시', 4]);
  busy = Infinity;
  looks = 0;
  await assert.rejects(saveNote(port, '약속 3시', '약속 4시'), shouldRetryWrite);
  assert.deepEqual([row.notes, looks], ['약속 3시', 8]);
});

test('a server that never takes the condition gets the save without it, but only when nobody wrote', async () => {
  let row: Row = { notes: '약속', updated_at: '0' }, asked = 0, others = 1;
  const port: Port = {
    current() {},
    read: async () => { asked++; return row; },
    write: async () => {
      asked++;
      if (others-- > 0) row = { notes: '약속\n우산', updated_at: '1' };
      return undefined;
    },
    force: async notes => { asked++; return (row = { notes, updated_at: '2' }); },
  };
  await saveNote(port, '약속', '약속 3시');
  assert.deepEqual([row.notes, asked], ['약속 3시\n우산', 6]);
});

test('a save already there is not written again', async () => {
  const row: Row = { notes: lines('여기', '저기'), updated_at: '4' };
  const port = { current() {}, force, read: async () => row, write: () => assert.fail('written') };
  assert.equal(await saveNote(port, '', '여기'), row);
});

test('texts too long together leave the stored one alone', async () => {
  const row: Row = { notes: '가'.repeat(6000), updated_at: '1' };
  const port = { current() {}, force, read: async () => row, write: () => assert.fail('written') };
  await assert.rejects(saveNote(port, '', '나'.repeat(6000)), (error: unknown) =>
    error instanceof ApiFailure && error.status === 400 && !shouldRetryWrite(error));
  let saved = '';
  await saveNote({ ...port, write: async notes => { saved = notes!; return row; } }, '', '나'.repeat(MAX_NOTES - 6001));
  assert.equal(saved.length, MAX_NOTES);
});

test('only new writing is worth keeping aside', () => {
  assert.equal(wroteLines('a\r\nb', 'b'), false);
  assert.equal(wroteLines('a', ''), false);
  assert.equal(wroteLines('a', 'a\n\n'), false);
  assert.equal(wroteLines('a', 'a\nb'), true);
});
