// Run in both themes. Use the signed-in fixture's existing account-scoped v2 snapshot.
import assert from 'node:assert/strict';

import { USER_ID } from './fixtures.mjs';
import { choose, emptyNotebook, notebook, tab, writingDay } from './notebooks.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

const wishes = [
  { id: 'sea', title: '제주 올레길 한 코스 걷기', done: false },
  { id: 'piano', title: '피아노로 좋아하는 곡 완주하기', done: false },
  { id: 'stars', title: '별이 쏟아지는 밤하늘 보기', done: true },
];
const storage = {
  ['local/bucket-v2/' + encodeURIComponent(USER_ID)]: JSON.stringify({
    revision: 1, base: { wishes, deletedIds: [] }, blocked: [], imported: [],
  }),
};
const at = '2026-01-01T12:00:00.000Z';
const diaryDays = more => JSON.stringify({ '2026-01-01': { date: '2026-01-01', content: '첫 일기', promptUsed: null, createdAt: at, updatedAt: at }, ...more });
const bucket = {
  path: '/diary?section=bucket', storage, initScript: rpc + releases,
  steps: [notebook('bucket'), { expectText: wishes[0].title }, { expectText: '1개 완료' }],
};
const narrow = { width: 320, height: 700 };
const tap = label => ({ click: { label } });
const field = (page, label) => page.getByLabel(label, { exact: true });
const roundTrip = async (page, section) => {
  await tab(page, 'note').click();
  await notebook('note').measure(page);
  await tab(page, section).click();
  await notebook(section).measure(page);
};
const draft = (section, label, value) => ({ measure: async page => {
  await field(page, label).fill(value);
  await roundTrip(page, section);
  assert.equal(await field(page, label).inputValue({ timeout: 3000 }), value, label);
} });
const onlyInMemory = async (page, text) => {
  assert.ok(!await page.evaluate(words => Object.values(localStorage).some(value => value.includes(words)), text));
};
const empty = [
  ['insight', '아직 깨달음이나 다짐이 없어요.', '남기기'],
  ['bucket', '첫 번째 버킷리스트를 적어 보세요.', '추가'],
  ['note', '아직 쓴 글이 없어요.', '새 글 쓰기'],
];

export default [
  ...['thought', 'mistake', 'insight', 'rewrite', 'note'].map(section => ({
    name: 'records-' + section, path: '/diary?section=' + section, steps: [notebook(section), { expectText: '기록' }],
  })),
  ...empty.flatMap(([section, title, action]) => [false, true].map(large => ({
    name: 'records-empty-' + section + (large ? '-large' : ''), path: '/diary?section=' + section,
    viewport: large ? narrow : { width: 360, height: 760 }, initScript: rpc + releases + (large ? largeText : ''),
    steps: [notebook(section, large ? 2 : 3), { expectText: title }, emptyNotebook(title, action)],
  }))),
  { name: 'records-bucket', ...bucket },
  { name: 'records-320', ...bucket, viewport: narrow },
  { name: 'records-360', ...bucket, viewport: { width: 360, height: 760 } },
  { name: 'records-large', ...bucket, viewport: narrow, initScript: rpc + releases + largeText },
  { name: 'records-wish', path: '/diary?section=bucket&wish=piano', viewport: narrow, initScript: rpc + releases,
    storage: { ['local/bucket-v2/' + encodeURIComponent(USER_ID)]: JSON.stringify({
      revision: 1, base: { wishes: [
        ...Array.from({ length: 20 }, (_, i) => ({ id: 'w' + i, title: '여행 ' + i, done: false })),
        ...wishes,
      ], deletedIds: [] }, blocked: [], imported: [],
    }) },
    steps: [notebook('bucket'), { measure: async page => {
      const target = page.getByText(wishes[1].title, { exact: true }).first();
      await target.waitFor({ timeout: 3000 });
      if (!await target.evaluate(el => el.getBoundingClientRect().bottom < innerHeight)) throw Error('Wish out of view');
    } }, { snap: 'target' }, choose('thought'), notebook('thought')] },
  // A half-typed wish waits while another one is edited.
  { name: 'records-wish-draft', ...bucket, steps: [...bucket.steps, { measure: async page => {
    const box = page.getByLabel('버킷리스트 입력');
    await box.fill('아직 안 넣은 소망');
    await roundTrip(page, 'bucket');
    assert.equal(await box.inputValue(), '아직 안 넣은 소망');
    await onlyInMemory(page, '아직 안 넣은 소망');
    await page.getByLabel(wishes[0].title + ' 수정').click();
    const edit = page.getByLabel('버킷리스트 수정');
    if (await edit.inputValue() !== wishes[0].title) throw Error('Edit text');
    await edit.fill('고치던 제목');
    await roundTrip(page, 'bucket');
    assert.equal(await edit.inputValue(), '고치던 제목');
    await onlyInMemory(page, '고치던 제목');
    await page.getByLabel('수정 취소').click();
    if (await box.inputValue() !== '아직 안 넣은 소망') throw Error('Draft lost by a cancelled edit');
    await page.getByLabel(wishes[0].title + ' 수정').click();
    await edit.fill('제주 바닷가 걷기');
    await roundTrip(page, 'bucket');
    assert.equal(await edit.inputValue(), '제주 바닷가 걷기');
    await onlyInMemory(page, '제주 바닷가 걷기');
    await page.getByText('저장', { exact: true }).click();
    await page.getByText('제주 바닷가 걷기', { exact: true }).waitFor();
    if (await box.inputValue() !== '아직 안 넣은 소망') throw Error('Draft lost by a saved edit');
    await page.getByText('추가', { exact: true }).click();
    await page.getByText('아직 안 넣은 소망', { exact: true }).waitFor();
    if (await box.inputValue() !== '') throw Error('Box not cleared');
  } }] },
  { name: 'records-search-return', ...bucket, steps: [...bucket.steps, tap('모든 기록 검색'),
    { fill: { label: '검색어', value: '올레길' } }, tap(wishes[0].title), notebook('bucket'), tap('모든 기록 검색'),
    { measure: async page => {
      assert.equal(new URL(page.url()).pathname, '/records-search');
      assert.equal(await field(page, '검색어').inputValue(), '올레길');
      assert.equal(await field(page, wishes[0].title).count(), 1);
    } },
    // A wish half typed on the page a result opened is still there after a look at the results.
    tap(wishes[0].title), notebook('bucket'), { measure: page => field(page, '버킷리스트 입력').last().fill('쓰다 만 소망') },
    tap('모든 기록 검색'), { wait: 400 }, tap(wishes[0].title), notebook('bucket'),
    { measure: async page => assert.equal(await field(page, '버킷리스트 입력').last().inputValue(), '쓰다 만 소망') }] },
  { name: 'records-search-from-tasks', ...bucket, path: '/search', steps: [
    { fill: { label: '검색어', value: '올레길' } }, { click: { text: '‘올레길’ 일기·노트에서도 찾기' } }, { expectText: '모든 기록 검색' },
    { measure: async page => {
      assert.equal(await field(page, '검색어').filter({ visible: true }).last().inputValue(), '올레길');
      await field(page, wishes[0].title).waitFor({ timeout: 4000 });
    } },
  ] },
  { name: 'records-immediate-switch', path: '/diary?section=thought', now: writingDay, initScript: rpc + releases, steps: [
    draft('thought', '관찰일기 본문', '관찰한 일'), choose('rewrite'), draft('rewrite', '솔직한 마음', '혼자만 볼 일'),
    tap('내용 가리기'), draft('rewrite', '다시 쓴 글', '쓰고 있는 글'), { rejectText: '혼자만 볼 일' },
    draft('rewrite', '오늘의 행복 기준', '산책'), { rejectText: '혼자만 볼 일' }, choose('mistake'),
    draft('mistake', '실수 입력', '놓친 일'), choose('insight'), draft('insight', '깨달음 입력', '배운 일'),
  ] },
  // What is in the box is on the phone a second after the last key, not only once the app is left.
  ...[['insight', '깨달음 입력', 'writing'], ['mistake', '실수 입력', 'box']].map(([section, label, kept]) => ({
    name: 'records-draft-' + section, path: '/diary?section=' + section, now: writingDay, steps: [{ measure: async page => {
      const stored = () => page.evaluate(key => localStorage.getItem(key) ?? '', `dayframe-${kept}-drafts-v1`);
      await page.getByLabel(label).fill('아직 안 남긴 글');
      await page.waitForTimeout(1500);
      if (!(await stored()).includes('아직 안 남긴 글')) throw Error('Only in memory');
    } }],
  })),
  // A diary the phone can't read, or one day of it, is missing from a backup. The owner hears of it.
  ...[
    ['ok', diaryDays({}), /백업 파일을 저장했어요|기기에 있는 데이터만 저장했어요/],
    ['day', diaryDays({ '2026-01-02': { version: 9 } }), /일부 글은 읽을 수 없어/],
    ['damaged', '{"broken', /일부 글은 읽을 수 없어/],
  ].map(([name, diary, said]) => ({
    name: 'records-backup-' + name, path: '/settings/data', initScript: rpc + releases,
    storage: { 'account-sync/mirror-owner': USER_ID, 'dayframe-diary-entries-v1': diary },
    steps: [{ measure: async page => {
      await page.getByText('백업 내보내기', { exact: true }).click();
      await page.getByText(said).first().waitFor({ timeout: 8000 });
    } }],
  })),
  { name: 'records-redirect', ...bucket, path: '/bucket-list' },
  { name: 'records-remembered', ...bucket, path: '/diary', storage: { ...storage, 'dayframe-diary-section': 'bucket' } },
  { name: 'records-inbox', path: '/inbox' },
];
