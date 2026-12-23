import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type DiaryMap, parseDiaryMap } from '../packages/shared/diary.ts';
import { accountDiaryStart, buildDiaryFile, DEFAULT_DIARY_START, diaryKind, pieceEnd, readDiaryStart, readingDays, readingRules,
  recordWeekday, tailStart } from '../packages/shared/diaryReading.ts';

const at = '2026-01-01T00:00:00.000Z';
const map = (days: Record<string, string | { content: string; otherTexts: string[] }>): DiaryMap =>
  parseDiaryMap(JSON.stringify(Object.fromEntries(Object.entries(days).map(([date, day]) =>
    [date, { createdAt: at, updatedAt: at, ...(typeof day === 'string' ? { content: day } : day) }]))));
const whole = (text: string) => !/[\uD800-\uDFFF]/u.test(text);
const file = (days: DiaryMap, start: string, hour = 0) => buildDiaryFile(readingDays(days, start), start, hour).text;

test('the start date divides whole days, and only a cleared value means undecided', () => {
  assert.equal(diaryKind('2026-12-19', '2026-12-20'), 'earlier');
  assert.equal(diaryKind('2026-12-20', '2026-12-20'), 'observation');
  assert.equal(diaryKind('2027-01-01', '2026-12-20'), 'observation');
  assert.equal(diaryKind('2026-12-20', ''), 'unset');
  assert.equal(readDiaryStart(''), '');
  assert.equal(readDiaryStart('2026-11-02'), '2026-11-02');
  for (const bad of [undefined, null, 'x', '2026-02-30', '20261220', 7]) assert.equal(readDiaryStart(bad), DEFAULT_DIARY_START);
  assert.equal(DEFAULT_DIARY_START, '2026-12-20');
});

test('the server reads the synced field exactly as the app stores it', () => {
  const read = (value?: unknown) => accountDiaryStart(value === undefined ? {} : { df1_diary_observed_from: value });
  assert.equal(accountDiaryStart(undefined), DEFAULT_DIARY_START);
  assert.equal(read(), DEFAULT_DIARY_START);
  assert.equal(read('00000002:0a1b2c3d|2026-11-02'), '2026-11-02');
  assert.equal(read('00000002:0a1b2c3d|'), '');
  assert.equal(read('00000002:0a1b2c3d|2026-13-01'), DEFAULT_DIARY_START);
  assert.equal(read('2026-11-02'), DEFAULT_DIARY_START);
  assert.equal(read(3), DEFAULT_DIARY_START);
});

test('the file keeps every word, in date order, with one marker for each kind and an end line', () => {
  const words = '  첫 줄\r\n\n둘째 줄 👩‍👩‍👧 \t끝  ';
  const text = file(map({ '2026-12-21': '나중', '2026-11-03': words, '2026-12-20': '첫날' }), '2026-12-20');
  assert.ok(text.includes('=== 2026-11-03 (화) ===\n' + words + '\n\n'));
  const order = ['지난 일기 (2026-12-20 전) ==', '=== 2026-11-03', '관찰일기 (2026-12-20부터) ==', '=== 2026-12-20 (일)', '=== 2026-12-21 (월)', '기록 끝'];
  const places = order.map(part => text.indexOf(part));
  assert.deepEqual(places, [...places].sort((a, b) => a - b));
  assert.ok(places.every(place => place > 0));
  assert.equal(text.split('========== 지난 일기').length, 2);
  assert.equal(text.split('========== 관찰일기').length, 2);
  assert.equal(text.split('\n').at(-1), '========== 기록 끝 (2026-11-03 ~ 2026-12-21, 총 3일) · 맨 위 안내대로 읽어 주세요 ==========');
  assert.ok(text.startsWith('제 일기 기록이에요. (2026-11-03 ~ 2026-12-21)\n요즘'));
  assert.equal(recordWeekday('2026-12-23'), '수');
});

test('the note says exactly what the chosen days are', () => {
  const scope = (text: string) => text.split('\n')[3];
  const both = map({ '2026-12-19': '가', '2026-12-20': '나' });
  assert.match(scope(file(both, '2026-12-20')), /2026-12-20부터예요\. 그 앞의 '지난 일기'/);
  assert.match(scope(file(both, '2026-12-01')), /2026-12-01부터 시작했고, 여기엔 관찰일기만/);
  assert.match(scope(file(both, '2027-01-01')), /여기엔 그전 '지난 일기'만/);
  const unset = file(both, '');
  assert.match(scope(unset), /아직 정하지 않았어요/);
  assert.doesNotMatch(unset, /========== (?:지난 일기|관찰일기)/);
  for (const start of ['2026-12-20', '2026-12-01', '2027-01-01', '']) {
    const note = file(both, start, 4).split('====================')[0];
    assert.doesNotMatch(note, /[{}]|undefined/);
    assert.ok(note.length < 900, String(note.length));
  }
});

test('lines about the night, app-made lines and a second text appear only when they are true', () => {
  const plain = map({ '2026-12-20': '오늘은 습관 · 하나를 봤다' });
  const without = file(plain, '2026-12-20');
  assert.doesNotMatch(without, /새벽|불러온 기록|다른 기록/);
  assert.match(file(plain, '2026-12-20', 5), /새벽 5시에 바뀌어서, 자정부터 5시 전/);
  for (const hour of [0, 6, 1.5, NaN]) assert.doesNotMatch(file(plain, '2026-12-20', hour), /새벽/);
  for (const line of ['• 완료 · 책', '• 습관 · 물', '• 집중 · 글', 'Q. 무엇을?', '고마웠던 건 ']) {
    assert.match(file(map({ '2026-12-20': '앞\n' + line }), '2026-12-20'), /불러온 기록/);
  }
});

test('a second text from another device is kept once, unless the day already holds it', () => {
  const days = readingDays(map({
    '2026-12-20': { content: '아침 산책을 했다', otherTexts: ['  산책을 ', '저녁에 쓴 글', '쓴 글'] },
    '2026-12-21': { content: '', otherTexts: ['여기만 남은 글'] },
    '2026-12-22': { content: '같은 글', otherTexts: ['같은 글 '] },
  }), '2026-12-20');
  assert.deepEqual(days.map(day => day.text), [
    '아침 산책을 했다\n\n[이 날짜의 다른 기록]\n저녁에 쓴 글', '[이 날짜의 다른 기록]\n여기만 남은 글', '같은 글']);
  assert.deepEqual(days.map(day => day.other), [true, true, false]);
  assert.deepEqual(days.map(day => day.chars), ['아침 산책을 했다'.length + '저녁에 쓴 글'.length, '여기만 남은 글'.length, 4]);
  assert.match(buildDiaryFile(days, '2026-12-20', 0).text, /에일리가 바꿔 쓰면서 따로 남은/);
});

test('only the diary map can be read: another record beside it is never picked up', () => {
  // The shape of 우정잉 일기 is a list of rewrites, not {content}. Even mixed into the map it is dropped.
  const mixed = parseDiaryMap(JSON.stringify({
    '2026-12-20': { content: '관찰', createdAt: at, updatedAt: at },
    '2026-12-21': { original: '숨긴 원문', rewritten: '숨긴 글', items: [{ text: '숨긴 글' }] },
  }));
  const text = file(mixed, '2026-12-20');
  assert.match(text, /관찰/);
  assert.doesNotMatch(text, /숨긴|2026-12-21/);
});

test('short rules match the scope, and later pages repeat only what they hold', () => {
  const facts = { start: '2026-12-20', dayStartHour: 3, appLines: true, other: true };
  const first = readingRules({ ...facts, kinds: ['earlier', 'observation'] });
  assert.match(first, /그 앞의 '지난 일기'/);
  assert.match(first, /새벽 3시.*자정~3시/);
  assert.match(first, /불러온 기록[^]*두 기기에서/);
  assert.match(readingRules({ ...facts, kinds: ['observation'] }), /^- 2026-12-20부터 시작한 관찰일기예요/);
  assert.match(readingRules({ ...facts, kinds: ['earlier'] }), /지난 일기'만 있어요/);
  assert.match(readingRules({ ...facts, start: '', kinds: ['unset'] }), /아직 정하지 않았어요/);
  assert.equal(readingRules({ ...facts, kinds: ['observation'], appLines: false, other: false, opening: false }), '');
});

test('pieces of a long day join back exactly and never cut a character in half', () => {
  const long = '가나다 😀😀\n'.repeat(400) + '😀'.repeat(3000);
  for (const size of [7, 8, 500, 501]) {
    const pieces = [];
    for (let i = 0; i < long.length;) {
      const end = pieceEnd(long, i, size);
      assert.ok(end > i && end - i <= size);
      pieces.push(long.slice(i, end));
      i = end;
    }
    assert.equal(pieces.join(''), long);
    assert.ok(pieces.every(whole));
  }
  assert.equal(pieceEnd('짧은 글', 0, 100), 4);
  assert.ok(whole(long.slice(tailStart(long, 501))));
  assert.equal(tailStart('짧은 글', 100), 0);
});
