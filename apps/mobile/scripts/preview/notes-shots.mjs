// 자유노트: direct entry, list, search, editor, two versions, 최근 삭제한 글, book link. Invented text only.
//   node scripts/preview/run.mjs --shots scripts/preview/notes-shots.mjs --out <dir> [--dark]
import assert from 'node:assert/strict';

import { newNote, noteKey, removeNote } from '../../../../packages/shared/notes.ts';
import { readingKey } from '../../../../packages/shared/reading.ts';
import { newReadingBook } from '../../../../packages/shared/readingEdits.ts';
import { saveKey } from './ai-shots.mjs';
import { USER_ID } from './fixtures.mjs';
import { choose, emptyNotebook, notebook, tab } from './notebooks.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

const uid = n => '00000000-0000-4000-8090-' + String(n).padStart(12, '0');
const now = Date.now(), hour = 3_600_000;
const book = { id: uid(900), title: '여름의 작은 도서관' };
const row = base => JSON.stringify({ version: 1, revision: 1, base });
const note = (n, hoursAgo, title, text, link = null) => newNote(uid(n), uid(500 + n), now - hoursAgo * hour, { title, text, book: link });
const long = '도서관 창가에 앉아 첫 장을 읽었다. 주인공이 비 오는 날 우산 없이 걷는 장면이 오래 남았다.\n\n나라면 그 자리에서 돌아섰을 것 같은데, 끝까지 걸어간 이유가 뒤에서야 나온다. '.repeat(3);
const samples = [
  note(1, 1, '여름의 작은 도서관 독후감', long, book),
  note(2, 5, '', '이사하면 해 보고 싶은 것\n창가에 작은 책상, 초록 화분 두 개, 주말 아침 산책'),
  note(3, 30, '오늘 떠오른 문장', '천천히 가도 도착한다.'),
  note(4, 24 * 40, '아주 긴 제목이 한 줄을 넘으면 어떻게 보이는지 확인하려고 적어 둔 예시 제목이에요', '본문은 짧아요.'),
];
const other = note(5, 24 * 3, '여행 준비', '기차표, 숙소, 우산\n첫날은 바다 쪽으로');
other.copies = [copyNoteCopy(6, 80, '여행 준비', '기차표, 숙소, 우산\n첫날은 시장부터'), copyNoteCopy(7, 90, '가을 여행 준비', null)];
function copyNoteCopy(n, hoursAgo, title, text) { return { op: uid(500 + n), at: now - hoursAgo * hour, title, text }; }
const removed = [removeNote(note(8, 24 * 9, '지운 글 예시', '이 글은 되살릴 수 있어요.'), uid(508), now - 24 * 4 * hour),
  removeNote(note(9, 24 * 40, '', '거의 사라질 글'), uid(509), now - 24 * 29.5 * hour)];
const reading = newReadingBook(book.id, { on: '2026-12-01', op: uid(901) }, 1, {
  title: book.title, author: '테스트 작가', publisher: null, isbn13: null, totalPages: 240, pageSource: 'manual', sourceId: null,
}, { startedOn: '2026-12-01', initialPage: 120 });
const storage = (pages = [...samples, other, ...removed]) => ({
  'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID,
  ...Object.fromEntries(pages.map(page => ['local/notes-v1/' + USER_ID + '/' + noteKey(page.id), row(page)])),
  ['local/reading-v1/' + USER_ID + '/' + readingKey(reading)]: row(reading),
});
const size = (width, height = 760) => ({ viewport: { width, height } });
// Android grows a multiline field with its text; the web build needs this to look the same.
const grow = `document.addEventListener('DOMContentLoaded', () => document.head.insertAdjacentHTML('beforeend', '<style>textarea[aria-label="글 제목"]{field-sizing:content}</style>'));`;
const base = { path: '/diary?section=note', storage: storage(), initScript: rpc + releases + grow, ...size(360) };
const large = { initScript: rpc + releases + grow + largeText };
const tap = label => ({ click: { label } });
const see = expectText => ({ expectText });
const open = id => '/note?id=' + uid(id);
const add = (inHeader = true, blank = !inHeader) => ({ measure: async page => {
  const action = page.getByRole('button', { name: '새 글 쓰기', exact: true });
  await action.first().waitFor({ timeout: 3000 });
  assert.equal(await action.count(), 1);
  const pos = await action.boundingBox(), grid = await tab(page, 'thought').boundingBox();
  assert.equal(pos.y < grid.y, inHeader);
  assert.equal(await page.getByText('아직 쓴 글이 없어요.', { exact: true }).count(), blank ? 1 : 0);
} });
const empty = [notebook('note'), see('아직 쓴 글이 없어요.'), add(false), emptyNotebook('아직 쓴 글이 없어요.', '새 글 쓰기')];
const fits = { measure: async page => {
  const { width, height } = page.viewportSize();
  const out = await page.evaluate(({ width }) => [...document.querySelectorAll('[role=button], input, textarea')].filter(el => {
    const r = el.getBoundingClientRect();
    return r.width && r.height && (r.left < -1 || r.right > width + 1);
  }).map(el => el.getAttribute('aria-label')), { width, height });
  assert.deepEqual(out, [], 'cut off at the side');
} };

export default [
  { ...base, name: 'notes-entry', path: '/diary?section=thought',
    steps: [notebook('thought'), choose('note'), notebook('note'), see('오늘 떠오른 문장'), add()] },
  { ...base, name: 'notes-list', steps: [see('오늘 떠오른 문장'), add(), fits] },
  { ...base, ...size(320), name: 'notes-list-320', steps: [see('오늘 떠오른 문장'), fits] },
  { ...base, ...size(320), ...large, name: 'notes-list-320-large', steps: [see('오늘 떠오른 문장'), fits] },
  { ...base, name: 'notes-empty', storage: storage([]), steps: empty },
  { ...base, ...size(320), ...large, name: 'notes-empty-320-large', storage: storage([]), steps: [...empty, fits] },
  { ...base, name: 'notes-trash-only', storage: storage(removed), steps: [see('최근 삭제한 글 2개'), add(true, true), fits] },
  { ...base, name: 'notes-unreadable', storage: storage([{ ...samples[0], version: 2 }]),
    steps: [see('지금 앱에서는 열 수 없는 글이 1개 있어 그대로 두었어요.'), add(), fits] },
  { ...base, name: 'notes-first', storage: storage([]), steps: [...empty, tap('새 글 쓰기'),
    { fill: { label: '글 본문', value: '새 글의 첫 문장' } }, tap('뒤로'), see('새 글의 첫 문장'), add()] },
  { ...base, name: 'notes-new', steps: [add(), tap('새 글 쓰기'), { fill: { label: '글 본문', value: '처음 쓰는 글' } }, { wait: 700 }, { measure: async page => {
    const saved = await page.evaluate(() => Object.keys(localStorage).filter(key => key.includes('notes-v1') && localStorage[key].includes('처음 쓰는 글')).length);
    assert.equal(saved, 1);
  } }, tap('뒤로'), see('처음 쓰는 글'), add()] },
  { ...base, name: 'notes-edit-switch', steps: [
    { click: { text: '오늘 떠오른 문장' } }, { fill: { label: '글 제목', value: '오늘 떠오른 두 문장' } },
    { fill: { label: '글 본문', value: '천천히 가도 도착한다.\n잠깐 쉬어도 된다.' }, noSettle: true }, tap('뒤로'),
    choose('mistake'), choose('note'), { click: { text: '오늘 떠오른 두 문장' } }, { measure: async page => {
      assert.equal(await page.getByLabel('글 제목').inputValue(), '오늘 떠오른 두 문장');
      assert.equal(await page.getByLabel('글 본문').inputValue(), '천천히 가도 도착한다.\n잠깐 쉬어도 된다.');
    } },
  ] },
  { ...base, name: 'notes-editor', path: open(1), steps: [see('연결한 책: 여름의 작은 도서관'), fits] },
  { ...base, name: 'notes-title-bar', path: open(3), steps: [{ measure: async page => {
    const title = page.getByLabel('글 제목'), bar = await title.boundingBox();
    assert.equal(await page.getByText('자유노트', { exact: true }).filter({ visible: true }).count(), 0, 'the old bar title');
    for (const label of ['뒤로', '이 글 관리']) assert.ok(Math.abs((await page.getByLabel(label).last().boundingBox()).y - bar.y) < 8, label);
    await title.fill('바 안에서 고친 제목');
    await new Promise(done => setTimeout(done, 900));
    assert.ok(await page.evaluate(() => Object.keys(localStorage).some(key => key.includes('notes-v1') && localStorage[key].includes('바 안에서 고친 제목'))), 'saved');
  } }, fits] },
  { ...base, ...size(320), ...large, name: 'notes-long-title-320-large', path: open(4), steps: [see('본문은 짧아요.'), fits] },
  { ...base, ...size(320), ...large, name: 'notes-editor-320-large', path: open(1), steps: [see('연결한 책: 여름의 작은 도서관'), fits] },
  { ...base, ...size(320), name: 'notes-editor-320', path: open(4), steps: [see('본문은 짧아요.'), fits] },
  { ...base, name: 'notes-menu', path: open(1), steps: [tap('이 글 관리'), see('이 글 삭제')] },
  { ...base, name: 'notes-book', path: open(2), steps: [tap('이 글 관리'), { click: { text: '책 연결' } }, see(book.title), { snap: 'pick' }, { click: { text: book.title } }, see('연결한 책: ' + book.title)] },
  { ...base, name: 'notes-copies', path: open(5), steps: [see('다른 기록 2개'), { snap: 'editor' }, { click: { text: '다른 기록 2개' } }, see('아래에 이어 붙이기')] },
  { ...base, ...size(320), ...large, name: 'notes-copies-320-large', path: open(5), steps: [{ click: { text: '다른 기록 2개' } }, see('이 글로 바꾸기'), fits] },
  { ...base, name: 'notes-delete', path: '/diary?section=note', steps: [{ click: { text: '오늘 떠오른 문장' } }, tap('이 글 관리'), { click: { text: '이 글 삭제' } }, see('글을 삭제했어요. 30일 동안 복원할 수 있어요.'), { snap: 'gone' }, { click: { text: '실행 취소' } }, see('오늘 떠오른 문장')] },
  { ...base, name: 'notes-search', steps: [{ fill: { label: '제목, 내용, 책 이름 검색', value: '걸어간 이유' } }, { wait: 300 }, { measure: async page => {
    assert.equal(await page.getByText(/^….*걸어간 이유/).count(), 1);
    assert.equal(await page.getByText('오늘 떠오른 문장').count(), 0);
  } }, fits] },
  { ...base, name: 'notes-search-none', steps: [{ fill: { label: '제목, 내용, 책 이름 검색', value: '없는 말' } },
    see('찾는 글이 없어요.'), choose('rewrite'), choose('note'), see('찾는 글이 없어요.'),
    see('최근 삭제한 글은 검색에 나오지 않아요.'), add(), { measure: async page => {
      assert.equal(await page.getByLabel('제목, 내용, 책 이름 검색').inputValue(), '없는 말');
    } }] },
  { ...base, name: 'notes-deleted', steps: [{ click: { text: '최근 삭제한 글 2개' } }, see('지운 글 예시'), fits, { snap: 'list' },
    { click: { text: '완전 삭제' } }, see('이 글을 완전히 삭제할까요?')] },
  { ...base, ...size(320), ...large, name: 'notes-deleted-320-large', path: '/deleted-notes', steps: [see('지운 글 예시'), fits] },
  { ...base, name: 'notes-deleted-open', path: open(8), steps: [see('삭제한 글이에요.'), { click: { text: '복원' } }, { wait: 500 }] },
  { ...base, name: 'notes-review', path: '/reading', steps: [tap('여름의 작은 도서관 관리하기'), see('이 책의 독후감'), { snap: 'sheet' }, { click: { text: '독후감 쓰기' } },
    { fill: { label: '글 본문', value: '책을 덮고도 한참 앉아 있었다.' } }, { wait: 700 }, see('연결한 책: ' + book.title)] },
  { ...base, ...size(320), ...large, name: 'notes-review-320-large', path: '/reading', steps: [tap('여름의 작은 도서관 관리하기'), see('이 책의 독후감'), fits] },
  { ...base, name: 'notes-ai', steps: [tap('AI 비서 에일리 열기'), ...saveKey(), tap('자유 대화'), tap('자료'), see('자유노트'), { snap: 'pick' },
    tap('자유노트'), { fill: { label: '자유 대화 메시지', value: '자유노트에 써 줘: 여행 준비에 우산을 더 챙기기로 했다.' } }, tap('보내기'),
    see('‘여행 준비’ 글을 읽었어요.'), { snap: 'proposal' }, tap('선택한 1개 적용'), { wait: 600 }, { measure: async page => {
      const stored = await page.evaluate(() => Object.keys(localStorage).filter(key => key.includes('notes-v1')).map(key => localStorage[key])
        .filter(value => value.includes('에일리가 적은 글') && value.includes('둘째 문단이에요.')).length);
      assert.equal(stored, 1);
      // The chat keeps that a note was added, never its text.
      assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(key => key.includes('ask-chat') && /적용했어요[^"]*둘째 문단/.test(localStorage[key])).length), 0);
    } }, { click: { text: '실행 취소' } }, { wait: 600 }, tap('뒤로'), tap('뒤로'), see('최근 삭제한 글 3개')] },
];
