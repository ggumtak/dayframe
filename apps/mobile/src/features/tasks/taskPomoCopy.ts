import type { TaskPomo } from '../../../../../packages/shared/taskPomodoro.ts';

export const pomoCopy = {
  row: '뽀모도로 계획', none: '없음', hint: '집중을 시작하면 소요 시간보다 이 시간을 먼저 써요.',
  sheet: '뽀모도로 계획 설정', focus: '집중 (분)', rest: '휴식 (분)', rounds: '세트 수',
  range: '집중 1~479분, 휴식 1~60분, 1~12세트로 입력해 주세요.',
  save: '계획 저장', clear: '계획 지우기',
  note: '할 일에 정한 뽀모도로 시간이에요.', skip: '이번만 기본 설정',
  lengths: (p: Pick<TaskPomo, 'focus' | 'rest'>) => p.focus + '분 집중 · ' + p.rest + '분 휴식',
  plan: (p: TaskPomo) => pomoCopy.lengths(p) + ' · ' + p.rounds + '세트',
  short: (p: TaskPomo) => p.focus + '분 × ' + p.rounds + '세트',
  today: (done: number, total: number) => '오늘 ' + done + '/' + total + '세트 완료',
  set: (n: number, total: number) => n + '/' + total + '세트',
  resting: (next: number, total: number) => '휴식 중 · 다음은 ' + next + '/' + total + '세트',
  startNow: '다음 세트 바로 시작', nextTask: '다음 할 일로',
};
