// Check-ins, planning and reflection. Exercise both the everyday path and compact layouts.
const tap = (label) => ({ click: { label } });
const narrow = { width: 320, height: 620 };
const overview = '/?view=list&overview=1&at=1';
export default [
  { name: 'check', path: '/', steps: [tap('우유랑 계란 사기 완료')] },
  { name: 'day-panel', path: overview },
  { name: 'day-panel-narrow', path: overview, viewport: narrow },
  { name: 'effects', path: '/appearance' },
  { name: 'date-plan', path: '/inbox?scope=all&filter=undated&at=1', steps: [tap('날짜 정리')] },
  { name: 'week-load', path: '/upcoming', steps: [tap('더 보기'), tap('주간 비교')] },
  { name: 'remaining', path: '/habits?remaining=1&at=1' },
  { name: 'start-small', path: '/focus' },
  { name: 'review-day', path: '/diary', steps: [tap('하루 돌아보기')] },
];
