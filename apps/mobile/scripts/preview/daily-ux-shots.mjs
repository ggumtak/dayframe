// Daily navigation, narrow-screen Quick Add and focus controls. Run with and without --dark.
import { ids } from './fixtures.mjs';
import { pickSlot } from './record-preview.mjs';

const tap = (label) => ({ click: { label } });
const timed = '우선순위 중간, 디자인 리뷰 피드백 정리, 지금 할 일';
const quickAdd = [
  tap('할 일 빠른 추가'),
  { fill: { label: '할 일 입력', value: '내일 저녁 7시 운동 #건강 p1' } },
  { measure: page => page.getByLabel(/^더 보기/).filter({ visible: true }).last().click({ timeout: 4000 }) }, { wait: 300 },
  { measure: page => page.getByRole('switch', { name: '연속 추가' }).click({ timeout: 4000 }) },
];
const chooseView = (text) => [tap(text + ' 보기')];
const opened = { measure: page => page.waitForFunction(() => location.pathname.startsWith('/task/'), undefined, { timeout: 4000 }) };
const narrow = { width: 320, height: 700 };
export default [
  { name: 'daily-narrow', path: '/', viewport: narrow },
  { name: 'daily-timeline', path: '/', steps: chooseView('시간표') },
  { name: 'daily-timeline-narrow', path: '/', viewport: narrow, steps: chooseView('시간표') },
  { name: 'daily-matrix', path: '/', steps: [tap('더 보기'), tap('우선순위표'), { expectText: '먼저' }] },
  { name: 'daily-list', path: '/', steps: [...chooseView('시간표'), ...chooseView('목록')] },
  // The row centre opens the task, where its date is changed. Only the subtask count and the buttons open their own controls.
  { name: 'daily-timed-row', path: '/', viewport: { width: 360, height: 760 }, atTask: ids.detailTask, steps: [
    { drag: { label: timed, steps: 0, release: true } }, opened,
    { measure: page => page.locator('[aria-label^="일정 "][aria-label$=" 바꾸기"]').click({ timeout: 4000 }) },
    { expectText: '일정 바꾸기' }, { press: 'Escape' }, tap('뒤로'),
    { drag: { within: timed, label: '하위 작업 1/3 펼치기', steps: 0, release: true } },
    { expectText: '우선순위 붙이기' },
  ] },
  // A long press remounts the list and expands overdue tasks. Its click must not select a second row.
  { name: 'daily-selection-release', path: '/', steps: [
    { drag: { text: '디자인 리뷰 피드백 정리', hold: 800, steps: 0, release: true } },
    { expectText: '1개 선택됨' },
    { drag: { text: '우유랑 계란 사기', steps: 0, release: true } },
    { expectText: '2개 선택됨' },
  ] },
  { name: 'daily-subtask', path: '/', steps: [
    tap('하위 작업 1/3 펼치기'),
    { drag: { text: '우선순위 붙이기', steps: 0, release: true } },
    { snap: 'checked' }, tap('실행 취소'),
    { drag: { text: '우선순위 붙이기', hold: 800, steps: 0, release: true } },
    { expectText: '이름 바꾸기' }, { expectText: '세부 설정 열기' },
  ] },
  { name: 'daily-add', path: '/', steps: quickAdd },
  { name: 'daily-add-narrow', path: '/', viewport: narrow, steps: quickAdd },
  { name: 'daily-evening-add', path: '/', viewport: narrow, steps: [{ measure: pickSlot('저녁') }, tap('할 일 빠른 추가')] },
  { name: 'daily-grouped-evening', path: '/', viewport: narrow, storage: { 'dayframe-today-group': 'project' },
    steps: [{ measure: pickSlot('저녁') }] },
  { name: 'daily-add-menu', path: '/', viewport: narrow, steps: [{ hold: { label: '할 일 빠른 추가' } }] },
  { name: 'daily-add-touch-menu', path: '/', viewport: narrow, steps: [
    { drag: { label: '할 일 빠른 추가', hold: 900, steps: 0, release: true } },
    { snap: 'open' }, tap('체크리스트'),
  ] },
  // The next short tap after a hold must accept the first keystroke without tapping the field.
  { name: 'daily-add-after-hold', path: '/', viewport: narrow, steps: [
    { drag: { label: '할 일 빠른 추가', hold: 900, steps: 0, release: true } },
    { press: 'Escape' }, { drag: { label: '할 일 빠른 추가', steps: 0, release: true } },
    { press: 'k' }, { snap: 'typed' }, tap('입력 내용 지우기'),
  ] },
  { name: 'weekly', path: '/upcoming', viewport: narrow },
  { name: 'daily-goal', path: '/focus', steps: [tap('더 보기'), { click: { text: '하루 집중 목표' } }] },
  { name: 'focus-narrow', path: '/focus', viewport: narrow },
];
