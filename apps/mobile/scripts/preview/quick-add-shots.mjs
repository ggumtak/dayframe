// Quick Add: what reads as applied and what is only a default or an insertion shortcut.
// Web renders the token highlight; Android never does (see highlightOverlay), and real Samsung IME
// composition must be checked on a device. Run with and without --dark.
import { createFixtures } from './fixtures.mjs';
import { quickAddCopy } from '../../src/features/quick-add/copy.ts';

const viewport = { width: 360, height: 760 };
const tap = (label) => ({ click: { label } });
const type = (value) => ({ fill: { label: '할 일 입력', value } });
const open = tap('할 일 빠른 추가');
const full = '오늘 저녁 7시 회의 30분간 매일';
const applied = ['일정 지우기', '소요 시간 지우기', '반복 지우기'];
/** The tile that a task without a date of its own starts from. */
const byDefault = '오늘 일정 바꾸기';
const labels = (present, absent = []) => ({ measure: async (page) => {
  const count = (label) => page.locator(`[aria-label="${label}"]`).filter({ visible: true }).count();
  for (const label of present) if (!await count(label)) throw new Error('Missing ' + label);
  for (const label of absent) if (await count(label)) throw new Error('Still shown ' + label);
} });

export default [
  { name: 'quick-add-blank', path: '/', viewport, steps: [open, type('회의'), labels([byDefault])] },
  { name: 'quick-add-applied', path: '/', viewport, steps: [open, type(full), labels(applied)] },
  // Deleted words leave + shortcuts and the muted default, never an applied chip.
  { name: 'quick-add-deleted', path: '/', viewport, steps: [
    open, type(full), type('회의 '),
    labels([byDefault, quickAddCopy.insertA11y('저녁 7시'), quickAddCopy.insertA11y('30분간'), quickAddCopy.insertA11y('매일')], applied),
  ] },
  { name: 'quick-add-checklist', path: '/', viewport, steps: [
    open, type('장보기 오늘\n- 우유\n- 계란'), { click: { text: '체크리스트 (2)' } }, { expectText: '하위 작업 2개' },
  ] },
  { name: 'quick-add-plain', path: '/', viewport, steps: [
    open, type('오늘 저녁 7시 회의'), tap('더 많은 설정'), tap('입력 자동 인식, 켜짐'), { click: { text: '입력 자동 인식 끄기' } },
    { expectText: '입력 자동 인식 꺼짐' }, labels([], applied),
  ] },
  // A soft keyboard takes the lower half of the screen.
  { name: 'quick-add-keyboard', path: '/', viewport, steps: [
    open, type('회의 매일'), { viewport: { width: 360, height: 420 } }, labels(['반복 지우기']),
  ] },
];

export const listKindSteps = {
  storage: { 'dayframe-project-meta-v1': JSON.stringify({
    [createFixtures().tasks[2].project_id]: { color: '#3574F0', icon: 'hash', checkOnlyDefault: true },
  }) },
  steps: [open, type('치약 사기 #업무'), tap('더 많은 설정'),
    { measure: async page => {
      if (await page.getByRole('radio', { name: '간단 체크' }).getAttribute('aria-checked') !== 'true') {
        throw new Error('List default not selected');
      }
    } }, { snap: 'preset' }, { measure: page => page.getByRole('radio', { name: '집중' }).click() },
    { measure: async page => {
      if (await page.getByRole('radio', { name: '집중' }).getAttribute('aria-checked') !== 'true') {
        throw new Error('Manual override not selected');
      }
    } }],
};
