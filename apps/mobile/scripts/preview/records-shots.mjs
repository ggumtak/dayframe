// Run in both themes. Use the signed-in fixture's existing account-scoped v2 snapshot.
import { USER_ID } from './fixtures.mjs';
import { releases, rpc } from './record-preview.mjs';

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
  path: '/diary?section=bucket', storage,
  steps: [{ expectText: '버킷리스트' }, { expectText: wishes[0].title }, { expectText: '1개 완료' }],
};
const narrow = { width: 320, height: 700 };
// Web doesn't have the device font scale setting. Double the segment text and line height.
const largeType = `
  const style = document.createElement('style');
  style.textContent = '[role="tablist"] [role="tab"] [dir="auto"] { font-size: 26px !important; line-height: 36px !important; }';
  document.addEventListener('DOMContentLoaded', () => document.head.appendChild(style));
`;

export default [
  ...['thought', 'mistake', 'insight', 'rewrite'].map(section => ({
    name: 'records-' + section, path: '/diary?section=' + section, steps: [{ expectText: section === 'insight' ? '깨달음' : '기록' }],
  })),
  { name: 'records-bucket', ...bucket },
  { name: 'records-320', ...bucket, viewport: narrow },
  { name: 'records-360', ...bucket, viewport: { width: 360, height: 760 } },
  { name: 'records-large', ...bucket, viewport: narrow, initScript: largeType },
  { name: 'records-wish', path: '/diary?section=bucket&wish=piano', viewport: narrow, initScript: rpc + releases,
    storage: { ['local/bucket-v2/' + encodeURIComponent(USER_ID)]: JSON.stringify({
      revision: 1, base: { wishes: [
        ...Array.from({ length: 20 }, (_, i) => ({ id: 'w' + i, title: '여행 ' + i, done: false })),
        ...wishes,
      ], deletedIds: [] }, blocked: [], imported: [],
    }) },
    steps: [{ measure: async page => {
      const target = page.getByText(wishes[1].title, { exact: true }).first();
      await target.waitFor({ timeout: 3000 });
      if (!await target.evaluate(el => el.getBoundingClientRect().bottom < innerHeight)) throw Error('Wish out of view');
    } }, { snap: 'target' }, { click: { label: '노트함으로 돌아가기' } }, { expectText: '관찰일기' }] },
  // A half-typed wish waits while another one is edited.
  { name: 'records-wish-draft', ...bucket, steps: [...bucket.steps, { measure: async page => {
    const box = page.getByLabel('버킷리스트 입력');
    await box.fill('아직 안 넣은 소망');
    await page.getByLabel(wishes[0].title + ' 수정').click();
    const edit = page.getByLabel('버킷리스트 수정');
    if (await edit.inputValue() !== wishes[0].title) throw Error('Edit text');
    await page.getByLabel('수정 취소').click();
    if (await box.inputValue() !== '아직 안 넣은 소망') throw Error('Draft lost by a cancelled edit');
    await page.getByLabel(wishes[0].title + ' 수정').click();
    await edit.fill('제주 바닷가 걷기');
    await page.getByText('저장', { exact: true }).click();
    await page.getByText('제주 바닷가 걷기', { exact: true }).waitFor();
    if (await box.inputValue() !== '아직 안 넣은 소망') throw Error('Draft lost by a saved edit');
    await page.getByText('추가', { exact: true }).click();
    await page.getByText('아직 안 넣은 소망', { exact: true }).waitFor();
    if (await box.inputValue() !== '') throw Error('Box not cleared');
  } }] },
  // What is in the box is on the phone a second after the last key, not only once the app is left.
  ...[['insight', '깨달음 입력', 'writing'], ['mistake', '실수 입력', 'box']].map(([section, label, kept]) => ({
    name: 'records-draft-' + section, path: '/diary?section=' + section, steps: [{ measure: async page => {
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
