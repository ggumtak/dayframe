import assert from 'node:assert/strict';
import test from 'node:test';

import { newNote } from '../../../../../packages/shared/notes.ts';
import type { MistakeEntry } from '../diary/model.ts';
import type { RewriteMap } from '../diary/rewrite.ts';
import {
  bucketItems, findRecords, insightItems, mistakeItems, noteItems, readingItems, recordDay, type RecordItem, recordSnippet, recordWords, rewriteItems, shownText,
  thoughtItems, workoutItems,
} from './find.ts';

const at = '2026-01-05T09:00:00Z';
const find = (rows: RecordItem[], query: string) => findRecords(rows, recordWords(query));
const day = (date: string, content: string, more = {}) => ({ [date]: { date, content, promptUsed: null, createdAt: at, updatedAt: at, ...more } });
const marked = (text: string, query: string) => recordSnippet(text, recordWords(query)).map(p => p.hit ? '[' + p.text + ']' : p.text).join('');

test('a diary day is found by any of its words and opens that day', () => {
  const rows = thoughtItems({ ...day('2026-01-04', '비 오는 날 우체국에 다녀왔다'), ...day('2026-01-05', '은행나무 길을 걸었다') }, '다른 기록');
  assert.deepEqual(rows.map(row => row.when), ['2026-01-05', '2026-01-04']);
  assert.deepEqual(find(rows, '우체국 비').map(row => row.to), [{ pathname: '/diary', params: { section: 'thought', date: '2026-01-04' } }]);
  assert.equal(find(rows, '우체국 은행나무').length, 0);
  assert.equal(find(rows, '  ').length, 0);
});

test('copies kept from another device are found as well, also on a day that has nothing else', () => {
  const rows = thoughtItems(day('2026-01-04', '', { otherTexts: ['기차를 놓쳤다', ' '] }), '다른 기록');
  assert.deepEqual(rows.map(({ note, text }) => [note, text]), [['다른 기록', '기차를 놓쳤다']]);
});

test('a damaged date leaves the record findable and gives no day instead of throwing', () => {
  assert.equal(String(recordDay('2026-01-04', 'Asia/Seoul')), '2026-01-04');
  assert.equal(String(recordDay(Date.parse('2026-01-04T16:00:00Z'), 'Asia/Seoul')), '2026-01-05');
  for (const bad of ['', '2026-02-31', 'week', NaN, Infinity, 9e15]) assert.equal(recordDay(bad, 'Asia/Seoul'), null, String(bad));
  const [insight] = insightItems([{ id: 'x', kind: 'insight', text: '물을 마시자', createdAt: 'broken' } as never]);
  assert.equal(recordDay(insight.when!, 'Asia/Seoul'), null);
  assert.equal(find([insight], '물을').length, 1);
  const [memo] = mistakeItems({ entries: [], reviews: {} } as never, { week: { content: '일찍 나가기' } } as never, { memo: '', promise: '' });
  assert.equal(recordDay(memo.when!, 'Asia/Seoul'), null);
});

test('a hit in the AI topic shows the topic, not an unrelated line of the day', () => {
  const [row] = thoughtItems(day('2026-01-04', '잘 잤다', { promptUsed: '요즘 고마운 사람' }), '');
  assert.equal(shownText(row, recordWords('고마운')), '요즘 고마운 사람');
  assert.equal(shownText(row, recordWords('잤다')), '잘 잤다');
});

test('우정잉 일기 gives its saved writing and never the original or a draft', () => {
  const map = {
    '2026-01-04': { original: '첫째 원문 비밀', rewrite: '첫째 다시 쓴 글', updatedAt: at, more: [{ id: 'b', original: '둘째 원문 비밀', rewrite: '둘째 다시 쓴 글', updatedAt: at }] },
    '2026-01-05': { original: '아직 원문뿐', rewrite: '', updatedAt: at },
  } as unknown as RewriteMap;
  const rows = rewriteItems(map);
  assert.ok(rows.length);
  assert.ok(rows.every(row => row.text.includes('다시 쓴 글') && !row.hay.includes('원문')));
  assert.equal(find(rows, '원문').length, 0);
});

test('실수노트 finds the mistake, its plan, the week\'s memo and the promise, each with its week', () => {
  const entry = { id: 'm', date: '2026-01-07', weekSaturday: '2026-01-10', rawText: '지각했다', aiSummary: '지각했다', aiCategory: '시간', fixPlan: '알람 두 개',
    reviewed: false } as unknown as MistakeEntry;
  const rows = mistakeItems({ entries: [entry], reviews: { '2026-01-10': { weeklyCommitment: '일찍 자기', weeklyInsight: '' } as never }, updatedAt: at } as never,
    { '2026-01-10': { content: '알람 앱 바꾸기' }, '2026-01-03': { content: '' } }, { memo: '메모', promise: '다짐' });
  assert.deepEqual(find(rows, '알람').map(row => row.to.params), [
    { section: 'mistake', week: '2026-01-10', item: 'memo' }, { section: 'mistake', week: '2026-01-10', item: 'm' }]);
  assert.equal(rows.find(row => row.id === 'm')?.text, '지각했다\n알람 두 개');
  assert.deepEqual(find(rows, '일찍').map(row => [row.note, row.to.params.item]), [['다짐', 'promise']]);
});

test('깨달음, 버킷리스트, 자유노트 and books open their own entry', () => {
  assert.deepEqual(find(insightItems([{ id: 'i', kind: 'resolve', text: '천천히 말하기', createdAt: at }]), '천천히')[0].to.params, { section: 'insight', item: 'i' });
  assert.deepEqual(find(bucketItems([{ id: 'w', title: '오로라 보기', done: false }]), '오로라')[0].to.params, { section: 'bucket', wish: 'w' });
  const note = newNote('n', 'op', 1, { title: ' 독후감 ', text: '도서관에서', book: { id: 'b', title: '모모' } });
  const [found] = find(noteItems([note]), '모모');
  assert.deepEqual([found.title, found.to.params, shownText(found, ['모모'])], ['독후감', { id: 'n' }, '모모']);
  const book = (id: string, status: string) => ({ id, shelf: { head: { value: status } }, edition: { head: { value: { title: 'Momo', author: 'Ende' } } } }) as never;
  assert.deepEqual(find(readingItems([book('b', 'active'), book('c', 'removed')]), 'momo ende').map(row => row.to.params.book), ['b']);
});

test('a workout memo names its exercise and opens its session', () => {
  const sets: [string, string, number, boolean][] = [['50', '5', 90, true]];
  const rows = workoutItems([{ id: 's', name: '하체', start: 10, end: 20, blocks: [[['스쿼트', sets] as never]] }],
    [{ id: 'p', name: '1일차', start: 30, end: 40, date: '2026-01-04', blocks: [[{ name: '벤치프레스', memo: '어깨 조심' }]] } as never]);
  assert.deepEqual(rows.map(row => [row.title, row.note, row.text, row.to.params.session]), [['벤치프레스', '1일차', '어깨 조심', 'p']]);
});

test('letter case and decomposed Korean do not hide a record', () => {
  const rows = bucketItems([{ id: 'w', title: 'AURORA 오로라'.normalize('NFD'), done: false }]);
  assert.equal(find(rows, 'aurora 오로라').length, 1);
});

test('the words are marked where they stand, in a long text too', () => {
  assert.equal(marked('아침에 비가 왔고 저녁에도 비가 왔다', '비가 저녁'), '아침에 [비가] 왔고 [저녁]에도 [비가] 왔다');
  assert.equal(marked('비\n\n바람', '바람'), '비 [바람]');
  const long = marked('가'.repeat(400) + ' 우체국 ' + '나'.repeat(400), '우체국');
  assert.ok(long.startsWith('…') && long.endsWith('…') && long.includes('[우체국]') && long.length < 140);
  assert.equal(marked('', '비'), '');
});
