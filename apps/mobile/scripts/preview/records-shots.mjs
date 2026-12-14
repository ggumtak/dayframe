// Run in both themes. Use the signed-in fixture's existing account-scoped v2 snapshot.
import { USER_ID } from './fixtures.mjs';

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
const bucket = {
  path: '/diary?section=bucket', storage,
  steps: [{ expectText: '기록' }, { expectText: wishes[0].title }, { expectText: '1개 완료' }],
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
    name: 'records-' + section, path: '/diary?section=' + section, steps: [{ expectText: '기록' }],
  })),
  { name: 'records-bucket', ...bucket },
  { name: 'records-320', ...bucket, viewport: narrow },
  { name: 'records-360', ...bucket, viewport: { width: 360, height: 760 } },
  { name: 'records-large', ...bucket, viewport: narrow, initScript: largeType },
  { name: 'records-redirect', ...bucket, path: '/bucket-list' },
  { name: 'records-remembered', ...bucket, path: '/diary', storage: { ...storage, 'dayframe-diary-section': 'bucket' } },
  { name: 'records-inbox', path: '/inbox' },
];
