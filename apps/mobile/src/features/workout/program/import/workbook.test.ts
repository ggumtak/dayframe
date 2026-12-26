import assert from 'node:assert/strict';
import { prescription } from './program.ts';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { strToU8, Zip, ZipDeflate, zipSync } from 'fflate';
import { archive, makeParts, options, type Parts, sheetBuilder } from '../../../../../scripts/preview/workout-synthetic.ts';
import { bytesOf, encodeProgramDraft, encodeProgramPage, indexKey, logKey, programLimits, type ProgramTemplate, readProgramPage, templateKey } from '../../../../../../../packages/shared/workoutProgram.ts';
import { firstDay } from '../../../../../../../packages/shared/workoutProgress.ts';
import { importProgram } from '../../../../../../../supabase/functions/api/workoutImport.ts';
import { materialiseDay } from '../live.ts';
import { programPages, programLiveKey } from '../replica.ts';
import { addProgram, finishProgram, logFromDraft, maximaOf, programDraft, programIndex, programTemplate, readinessOf, saveProgramDraft } from '../state.ts';
import { excelDate } from './home.ts';
import { WorkbookError, type ImportCode, xlsxLimits } from './limits.ts';
import { parseWorkbook } from './workbook.ts';

const alpha = 'xl/worksheets/alpha.xml', home = 'xl/worksheets/info.xml';
const sample = makeParts();

for (const [length, problem] of [[300, 'log page'], [510, 'running workout']] as const) {
  test('a template fits its page but long group IDs overflow the ' + problem, async () => {
    const { template } = await parseWorkbook(archive(sample), options);
    const day = template.days[0];
    day.items = [{ type: 'exercise', id: 'ribbon', name: 'Lunar ribbon', groups: Array.from({ length: 100 }, (_, i) =>
      ({ id: '별'.repeat(length) + i, kind: 'work', sets: 1, reps: 4, targetRpe: null })) }];
    const raw = encodeProgramPage(templateKey(template.id), template);
    assert.ok(bytesOf(raw) < programLimits.templateBytes && raw.length < 400_000);
    const origin = { id: template.id, expectedCursorId: 'first', day: firstDay() };
    const live = materialiseDay(day, origin, options.date, [], options.importedAt);
    if (problem === 'log page') {
      assert.ok(bytesOf(encodeProgramDraft(live)) < programLimits.pageBytes - 16 * 1024);
      const log = logFromDraft(live, options.importedAt + 1);
      const page = encodeProgramPage(logKey(log.start), { version: 1, rows: [log] });
      assert.ok(bytesOf(page) > programLimits.pageBytes / 2);
    } else assert.throws(() => encodeProgramDraft(live), /limit/);
    const db = {
      read: async () => assert.fail('oversized day caused a read'),
      keys: async () => assert.fail('oversized day caused a scan'),
      save: async () => assert.fail('oversized day was saved'),
      fail: (message: string): never => { throw new Error(message); },
    };
    const preview = await importProgram(0, { action: 'import', template, preview_only: true }, db);
    assert.ok('valid' in preview && !preview.valid);
    assert.ok(preview.refused.some(r => r.path === 'template.days[0]' && r.message.includes(problem)));
    await assert.rejects(importProgram(0, { action: 'import', template }, db), new RegExp(problem));
  });
}

// Send the file importer's exact plan through the server writer, then read its
// opaque pages with the phone's normal sync and run the same layout checks.
async function fromServer(template: ProgramTemplate) {
  const rows = new Map<string, { revision: number; payload: string }>();
  const db = {
    read: async (keys: string[]) => new Map([...rows].filter(([key]) => keys.includes(key))),
    keys: async () => new Set([...rows.keys()].filter(key => programPages.matches(key))),
    save: async (key: string, revision: number, payload: string) => {
      if ((rows.get(key)?.revision ?? 0) !== revision) return false;
      rows.set(key, { revision: revision + 1, payload });
      return true;
    },
    fail: (message: string): never => assert.fail(message),
  };
  const old = { ...template, id: 'old' };
  await importProgram(0, { action: 'import', template: old, activate: true }, db);
  const pages = () => [...rows].filter(([key]) => programPages.matches(key)).map(([record_key, row]) => ({ record_key, ...row }));
  const before = programPages.receivePages(new Map(), pages(), new Map());
  const origin = { id: old.id, expectedCursorId: programIndex(before).progress[0].cursorId, day: firstDay() };
  const live = materialiseDay(old.days[0], origin, options.date, [], options.importedAt);
  live.draft.blocks[0][0].sets[0].done = true;
  const running = saveProgramDraft(before, live);
  await importProgram(1, { action: 'import', template, activate: true }, db);
  const changes = pages().filter(r => r.revision > (running.get(r.record_key)?.revision ?? 0));
  assert.deepEqual(changes.map(r => r.record_key).sort(), [indexKey, templateKey(template.id)]);
  for (const row of changes) readProgramPage(row.record_key, row.payload!);
  const synced = programPages.receivePages(running, changes, new Map());
  assert.equal(synced.get(programLiveKey), running.get(programLiveKey));
  assert.deepEqual(programDraft(synced)?.program, origin);
  assert.deepEqual(programIndex(synced).progress[0], programIndex(before).progress[0]);
  assert.deepEqual(programTemplate(synced, old.id), old);
  assert.deepEqual(maximaOf(synced), []);
  assert.deepEqual(readinessOf(synced, options.date), []);
  const finished = finishProgram(synced, live.draft.id, options.importedAt + 100);
  assert.equal(programIndex(finished).activeId, template.id);
  assert.equal(programIndex(finished).progress[0].next?.day, 2);
  assert.deepEqual(programIndex(finished).progress[1].next, firstDay());
  return programTemplate(synced, template.id);
}

async function fails(input: Uint8Array | Parts, code: ImportCode) {
  await assert.rejects(parseWorkbook(input instanceof Uint8Array ? input : archive(input), options), (err: unknown) => {
    assert.ok(err instanceof WorkbookError);
    assert.equal(err.code, code);
    assert.match(err.message, /[가-힣]/);
    assert.doesNotMatch(String(err.stack), /OMIT-|PRIVATE|별 수집|구름을/);
    assert.deepEqual(Object.keys(err), ['code']);
    return true;
  });
}

for (let variant = 0; variant < 4; variant++) test('synthetic side-by-side layout ' + (variant + 1) +
  ' · shifted labels, merges, rich strings and optional choices', async () => {
  const preview = await parseWorkbook(archive(makeParts(variant), variant === 1 ? 0 : 6), options);
  const saved = await fromServer(preview.template);
  assert.deepEqual(saved, preview.template);
  assert.equal(saved.days.length, 72);
  assert.equal(preview.unknownRows, 48);
  assert.doesNotMatch(JSON.stringify(preview), /OMIT-|999|<f>/);
  for (const [i, day] of saved.days.entries()) {
    assert.deepEqual([day.block, day.week, day.day], [1 + Math.floor(i / 24), 1 + Math.floor(i / 6) % 4, i % 6 + 1]);
    if (day.optional) {
      assert.ok(day.day > 4);
      assert.equal(day.items[0].type, 'choice');
      assert.equal(day.items[0].text, '성운 젓기\n달빛 감기');
      continue;
    }
    const [first, second, note, cardio, notes] = day.items;
    assert.equal(first.type, 'exercise');
    assert.equal(second.type, 'exercise');
    assert.equal(first.name, '달빛 & 나선');
    assert.deepEqual(first.groups.map(g => g.kind), variant === 3 ? ['top', 'backoff', 'backoff'] : ['top', 'backoff']);
    assert.equal(first.groups[0].sets, 1);
    assert.deepEqual(first.groups[0].reps, { min: 8, max: 12 });
    assert.equal(first.groups[0].targetRpe, 7.5);
    assert.equal(first.groups[1].sets, 2);
    assert.equal(first.groups[1].reps, 8);
    assert.equal(first.groups[1].targetRpe, 7);
    assert.equal(second.name, '별 한 바퀴');
    assert.equal(second.groups[0].kind, 'work');
    assert.deepEqual(second.groups[0].reps, { seconds: 30 });
    assert.equal(note.type, 'note');
    assert.equal(note.text, '미확인 문장\n별 수집 <세 번>');
    assert.equal(cardio.type, 'guidance');
    assert.match(cardio.text, /구름을 따라 이동/);
    assert.equal(notes.type, 'note');
    assert.equal(notes.text, '천천히 & 가볍게');
  }
  assert.deepEqual(saved.home, { goals: '달에 닿기', nutritionTargets: '은하수 한 잔' });
  assert.deepEqual(preview.maxima, [{ id: 'galaxy/max', date: options.date, squatKg: 11.5, benchKg: 22, deadliftKg: 33 }]);
  assert.deepEqual(preview.readiness, [
    { id: 'galaxy/ready/2026-01-02', date: options.date, bodyweightKg: 71.25, sleep: 1, nutrition: 2,
      motivation: 3, confidence: 4, stress: 5, fatigue: 10 },
    { id: 'galaxy/ready/2026-01-03', date: '2026-01-03', sleep: 6 },
  ]);
  const book = addProgram(new Map(), preview, 'cursor');
  assert.deepEqual(maximaOf(book), preview.maxima);
  assert.deepEqual(readinessOf(book, options.date), [preview.readiness[0]]);
});

test('data descriptors, inline-only strings, large UTF-8 boundaries and ignoring unused XML parts', async () => {
  const parts = makeParts(1);
  for (const key of Object.keys(parts)) {
    parts[key] = parts[key].replaceAll('t="s"><v>0</v>', 't="inlineStr"><is><t>광선 걸기</t></is>');
  }
  parts['xl/_rels/workbook.xml.rels'] = parts['xl/_rels/workbook.xml.rels'].replace(/<Relationship Id="shared".*?\/>/, '');
  delete parts['xl/sharedStrings.xml'];
  parts['xl/worksheets/unused.xml'] = '<invalid';
  parts['xl/worksheets/chart.xml'] = '<invalid';
  parts[alpha] = parts[alpha].replaceAll('광선 걸기', '광선 걸기 🌟').replace('<sheetData>', '<sheetData><!--' + '한🌟'.repeat(4096) + '-->');
  const chunks: Uint8Array[] = [];
  const zip = new Zip((error, bytes) => {
    if (error) throw error;
    chunks.push(bytes);
  });
  for (const [key, text] of Object.entries(parts)) {
    const part = new ZipDeflate(key);
    zip.add(part);
    part.push(strToU8(text), true);
  }
  zip.end();
  const preview = await parseWorkbook(Buffer.concat(chunks), options);
  const first = preview.template.days[0].items[0];
  assert.equal(first.type, 'exercise');
  assert.equal(first.name, '광선 걸기 🌟');
});

test('ranges, duration, reserve, max effort and unilateral prescriptions stay distinct', async () => {
  for (const [value, max] of [['8-9', 9], ['8–12', 12], ['8~12', 12], ['8-12회', 12]] as const) {
    assert.deepEqual(prescription('1', value, 'RPE 8'), { sets: 1, reps: { min: 8, max }, targetRpe: 8 });
  }
  for (const value of ['30s', '30초']) {
    assert.deepEqual(prescription('2', value, ''), { sets: 2, reps: { seconds: 30 }, targetRpe: null });
  }
  assert.deepEqual(prescription('1', 'AMRAP', 'RIR 2'), {
    sets: 1, reps: null, amrap: true, targetRpe: null, targetRir: 2,
  });
  assert.deepEqual(prescription('', '3x8/side', '@7'), { sets: 3, reps: 8, perSide: true, targetRpe: 7 });
  assert.deepEqual(prescription('3', '3×8/side', '@7.5'), { sets: 3, reps: 8, perSide: true, targetRpe: 7.5 });
  assert.deepEqual(prescription('3', '8 each', ''), { sets: 3, reps: 8, perSide: true, targetRpe: null });
  assert.deepEqual(prescription('3', '1분', ''), { sets: 3, reps: { seconds: 60 }, targetRpe: null });
  assert.equal(prescription('1', '3x8/side', 'RIR ?')?.rawReps, '3x8/side');
  const parts = makeParts();
  parts[alpha] = parts[alpha].replaceAll('8~12', 'AMRAP').replaceAll('@7.5', 'RIR 2');
  const result = await parseWorkbook(archive(parts), options);
  const first = result.template.days[0].items[0];
  assert.equal(first.type, 'exercise');
  assert.equal(first.groups[0].amrap, true);
  assert.equal(first.groups[0].targetRir, 2);
  assert.equal(result.unknownRows, result.unread.length);
  assert.equal(result.unread.length, 48);
  assert.ok(result.unread.every(row => row.row > 0 && row.text.includes('미확인 문장')));
});

test('absent optional days, unknown targets, extra notes and no Home do not block core days', async () => {
  const parts = makeParts();
  parts['xl/workbook.xml'] = parts['xl/workbook.xml'].replace(/<sheet name="Home".*?\/>/, '');
  delete parts[home];
  for (const key of [alpha, 'xl/worksheets/beta.xml', 'xl/worksheets/gamma.xml']) {
    parts[key] = parts[key].replace(/W\dD[56] \(선택사항\)/g, '');
  }
  parts[alpha] = parts[alpha].replaceAll('8~12', '다양하게').replaceAll('@7.5', '@?');
  const result = await parseWorkbook(archive(parts), options);
  assert.equal(result.template.days.length, 48);
  assert.equal(result.template.home, undefined);
  assert.deepEqual(result.maxima, []);
  assert.deepEqual(result.readiness, []);
  const first = result.template.days[0].items[0];
  assert.equal(first.type, 'exercise');
  assert.equal(first.groups[0].rawReps, '다양하게');
  assert.equal(first.groups[0].rawRpe, '@?');
  assert.ok(result.unread.some(row => row.text.includes('다양하게') && row.text.includes('@?')));
  assert.equal(first.groups[0].reps, null);
  assert.equal(first.groups[0].targetRpe, null);
});

test('leading directions survive, a marked warm-up stays separate, and adjacent 1RM pairs are unambiguous', async () => {
  const s = sheetBuilder();
  s.put(1, 1, 'Squat 1RM', 12.5, 'Bench 1RM', 10, 'Deadlift 1RM', 20.5);
  const parts = makeParts(1);
  // Block one, week one begins with its own label on row five.
  const first = parts[alpha].replace('<row r="4">', '<row r="4"><c r="C4" t="inlineStr"><is><t>준비 안내</t></is></c>')
    .replace('<c r="C6"', '<c r="B6" t="inlineStr"><is><t>웜업</t></is></c><c r="C6"');
  const result = await parseWorkbook(archive({ ...parts, [alpha]: first, [home]: s.xml() }), options);
  const [note, exercise] = result.template.days[0].items;
  assert.equal(note.type, 'note');
  assert.equal(exercise.type, 'exercise');
  assert.equal(note.text, '준비 안내');
  assert.deepEqual(exercise.groups.map(g => g.kind), ['warmup', 'work']);
  assert.deepEqual(result.maxima, [{ id: 'galaxy/max', date: options.date, squatKg: 12.5, benchKg: 10, deadliftKg: 20.5 }]);
});

test('Home ignores unlabelled maxes, conflicting dates and ambiguous header columns', async () => {
  const s = sheetBuilder();
  s.put(1, 1, 'squat', 15);
  s.put(2, 2, 'bench 1RM', 30);
  s.put(3, 2, 'bench 1RM', 40);
  s.put(4, 1, 'deadlift 1RM', 35);
  s.put(6, 2, 'Date', 'Sleep', 'Sleep', 'Confidence');
  s.put(7, 2, '2026-01-04', 1, 7, 6);
  s.put(8, 2, '2026-01-05', 2, 7, 6);
  s.put(9, 2, '2026-01-05', 2, 7, 8);
  s.put(10, 2, '2026-01-06', 8, 5, 0);
  const result = await parseWorkbook(archive({ ...sample, [home]: s.xml() }), options);
  assert.deepEqual(result.maxima, [{ id: 'galaxy/max', date: options.date, deadliftKg: 35 }]);
  assert.deepEqual(result.readiness, [{ id: 'galaxy/ready/2026-01-04', date: '2026-01-04', confidence: 6 }]);
  assert.ok(result.skippedMeasurements >= 2);
  for (const invalid of ['60', '2026', '2001-02-29', '2026-13-32', '41000.3', '=2+2']) {
    assert.equal(excelDate(invalid, false), undefined);
  }
  assert.equal(excelDate('2024/2/29', false), '2024-02-29');
});

test('missing or duplicate sheets, incorrect headers, missing day labels and wrong-week markers', async () => {
  const wb = 'xl/workbook.xml';
  for (const name of ['다른표', '프로그램2']) await fails({ ...sample, [wb]: sample[wb].replace('프로그램3', name) }, 'sheets');
  await fails({ ...sample, [alpha]: sample[alpha].replace('Sets', 'PRIVATE') }, 'header');
  await fails({ ...sample, [alpha]: sample[alpha].replace('W2D3', '') }, 'days');
  await fails({ ...sample, [alpha]: sample[alpha].replace('W1D2', 'W1D1') }, 'days');
  await fails({ ...sample, [alpha]: sample[alpha].replace('W1D3', 'W2D3') }, 'days');
  await fails({ ...sample, [alpha]: sample[alpha].replace('W1D1', 'W1D9') }, 'days');
});

test('malformed XML, DTD, bad shared strings, pathological ranges and raw text have sanitized errors', async () => {
  for (const text of ['<worksheet><PRIVATE></worksheet>', '<unrelated/>', '<worksheet><sheetData><c r="A1"/></sheetData></worksheet>',
    '<!DOCTYPE worksheet [<!ENTITY secret "PRIVATE">]><worksheet>&secret;</worksheet>',
    sample[alpha].replace('<v>0</v>', '<v>4000</v>'), sample[alpha].replace('r="C2"', 'r="C1"'),
    sample[alpha].replace('8~12', '&unknown;')]) await fails({ ...sample, [alpha]: text }, 'xml');
  for (const text of ['<worksheet>' + '<a>'.repeat(70) + '</a>'.repeat(70) + '</worksheet>',
    sample[alpha].replace('8~12', 'x'.repeat(xlsxLimits.cellText + 1)),
    sample[alpha].replace(/<mergeCell ref="[^"]+"/, '<mergeCell ref="A1:IV9999"'),
    sample[alpha].replace('r="C2"', 'r="XFD2"')]) await fails({ ...sample, [alpha]: text }, 'limit');
  const invalid = Object.fromEntries(Object.entries(sample).map(([key, value]) => [key, strToU8(value)]));
  invalid[alpha] = Uint8Array.of(255, 0);
  await fails(zipSync(invalid), 'xml');
});

function partView(bytes: Uint8Array, name: string) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let at = view.getUint32(bytes.length - 6, true);
  while (view.getUint32(at, true) === 0x02014b50) {
    const size = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    if (new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + size)) === name) {
      return { view, at, local, first: local + 30 + size + view.getUint16(local + 28, true) };
    }
    at += 46 + size + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  throw new Error('synthetic entry missing');
}

test('broken ZIPs, encrypted files, path tricks, data corruption and inconsistent sizes fail closed', async () => {
  for (const bytes of [new Uint8Array(), strToU8('PRIVATE'), archive(sample).slice(0, -2), archive({ ...sample, '../x': 'x' }),
    archive({ ...sample, '/etc': 'x' })]) await fails(bytes, 'zip');
  for (const cause of ['encrypted', 'crc', 'method', 'length', 'offset', 'name']) {
    const bytes = archive(sample, 0), { view, at, local, first } = partView(bytes, alpha);
    if (cause === 'encrypted') view.setUint16(at + 8, 1, true);
    if (cause === 'crc') bytes[first + 10] ^= 1;
    if (cause === 'method') view.setUint16(at + 10, 14, true);
    if (cause === 'length') view.setUint32(at + 20, 3, true);
    if (cause === 'offset') view.setUint32(at + 42, bytes.length, true);
    if (cause === 'name') bytes[local + 30] ^= 1;
    await fails(bytes, 'zip');
  }
  const relationships = 'xl/_rels/workbook.xml.rels';
  await fails({ ...sample, [relationships]: sample[relationships].replace('/xl/worksheets/alpha.xml', '../../PRIVATE') }, 'zip');
  await fails({ ...sample, [relationships]: sample[relationships].replace('/xl/worksheets/alpha.xml', 'https://example.invalid/PRIVATE') }, 'zip');
});

test('file, directory, declared and actual inflated size caps also cover unused parts and forged sizes', async () => {
  await fails(new Uint8Array(xlsxLimits.file + 1), 'size');
  await fails(Object.fromEntries(Array.from({ length: xlsxLimits.entries + 1 }, (_, n) => ['part' + n, ''])), 'limit');
  function fake(bytes: Uint8Array, name: string, size: number) {
    const { view, at, local } = partView(bytes, name);
    view.setUint32(at + 24, size, true);
    view.setUint32(local + 22, size, true);
    return bytes;
  }
  await fails(fake(archive(sample), alpha, xlsxLimits.part + 1), 'limit');
  const multiple = archive(sample);
  for (const key of Object.keys(sample).slice(0, 5)) fake(multiple, key, xlsxLimits.part);
  await fails(multiple, 'limit');
  const bomb = archive({ ...sample, [alpha]: 'a'.repeat(2 * 1024 * 1024) });
  await fails(fake(bomb, alpha, 40), 'limit');
});

test('parser yields before work and supports abort before and during import', async () => {
  const bytes = archive(sample), control = new AbortController();
  const started = parseWorkbook(bytes, { ...options, signal: control.signal });
  control.abort();
  await assert.rejects(started, (e: WorkbookError) => e.code === 'cancelled');
  await assert.rejects(parseWorkbook(bytes, { ...options, signal: control.signal }), /취소/);
  let checks = 0;
  await assert.rejects(parseWorkbook(bytes, { ...options, isCurrent: () => ++checks < 15 }), /취소/);
});

test('Android capability and SAF picker guard cancellation, account changes, short reads and failures', async t => {
  const provider = 'data:text/javascript,' + encodeURIComponent("export class File { open() {} } export const FileMode={ReadOnly:'r'}");
  const platform = 'data:text/javascript,export const Platform={OS:"android"}';
  const hooks = registerHooks({ resolve(specifier, context, next) {
    if (specifier === 'expo-file-system') return { shortCircuit: true, url: provider };
    if (specifier === 'react-native') return { shortCircuit: true, url: platform };
    return next(specifier, context);
  } });
  t.after(() => hooks.deregister());
  const { File } = await import(provider), { Platform } = await import(platform);
  const { canPickWorkbook, pickWorkbook } = await import('./picker.ts');
  assert.equal(canPickWorkbook(), false);
  await assert.rejects(pickWorkbook(options), /기기/);
  File.pickFileAsync = async () => ({ canceled: true });
  assert.equal(canPickWorkbook(), true);
  assert.equal(await pickWorkbook(options), null);
  Platform.OS = 'ios';
  assert.equal(canPickWorkbook(), false);
  Platform.OS = 'android';
  let closes = 0, n = 0;
  const bytes = archive(sample);
  const setFile = (readBytes: (length: number) => Uint8Array) => {
    File.pickFileAsync = async () => ({ canceled: false, result: {
      get name() { throw new Error('PRIVATE'); },
      open(mode: string) {
        assert.equal(mode, 'r');
        return { readBytes, close() { closes++; } };
      },
    } });
  };
  setFile(() => bytes.subarray(n, n += 19));
  assert.equal((await pickWorkbook(options))?.template.days.length, 72);
  assert.equal(closes, 1);
  setFile(() => { throw new Error('PRIVATE'); });
  await assert.rejects(pickWorkbook(options), (e: WorkbookError) => e.code === 'read' && !String(e.stack).includes('PRIVATE'));
  assert.equal(closes, 2);
  setFile(size => new Uint8Array(size));
  await assert.rejects(pickWorkbook(options), /8MB/);
  assert.equal(closes, 3);
  let active = true;
  setFile(() => { active = false; return bytes; });
  assert.equal(await pickWorkbook({ ...options, isCurrent: () => active }), null);
  assert.equal(closes, 4);
  File.pickFileAsync = async () => { active = false; return { canceled: false, result: null }; };
  active = true;
  assert.equal(await pickWorkbook({ ...options, isCurrent: () => active }), null);
});
