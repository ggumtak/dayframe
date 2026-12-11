// Daily navigation, narrow-screen Quick Add and focus controls. Run with and without --dark.
const tap = (label) => ({ click: { label } });
const quickAdd = [
  tap('할 일 빠른 추가'),
  { fill: { label: '할 일 입력', value: '내일 저녁 7시 운동 #건강 p1' } },
  tap('연속 추가'),
];
const narrow = { width: 320, height: 700 };
export default [
  { name: 'daily-narrow', path: '/', viewport: narrow },
  { name: 'daily-timeline', path: '/', steps: [tap('타임라인 보기')] },
  { name: 'daily-matrix', path: '/', steps: [tap('매트릭스 보기')] },
  { name: 'daily-list', path: '/', steps: [tap('타임라인 보기'), tap('목록 보기')] },
  { name: 'daily-add', path: '/', steps: quickAdd },
  { name: 'daily-add-narrow', path: '/', viewport: narrow, steps: quickAdd },
  { name: 'weekly', path: '/upcoming', viewport: narrow },
  { name: 'daily-goal', path: '/focus', steps: [tap('더 보기'), { click: { text: '하루 집중 목표' } }] },
  { name: 'focus-narrow', path: '/focus', viewport: narrow },
];
