export const runCopy = {
  guide: '오늘 목록에서 ‘차례로 시작’을 누르면 보이는 할 일에 차례로 집중해요. 할 일 오른쪽 ▶은 그 일만 시작해요. 습관 루틴은 ‘차례로 시작’ 줄 오른쪽 끝의 ‘루틴 시작’을 누르면 돼요.',
  start: '차례로 시작', startShort: '시작', startRoutine: '루틴 시작',
  focus: (title: string) => title + ' 집중 시작',
  pause: '일시정지', resume: '이어하기', skip: '건너뛰기', stop: '끝내기',
  next: '이어서 시작', done: '할 일을 끝까지 잘 마쳤어요.', close: '닫기',
  progress: (index: number, total: number) => index + ' / ' + total,
  count: (n: number) => '할 일 ' + n + '개',
  planning: '오늘 계획을 먼저 마치거나 건너뛰어 주세요.',
  busy: '진행 중인 집중이나 휴식을 먼저 마쳐 주세요.',
  routine: '습관 루틴을 먼저 마쳐 주세요.',
  inRun: '할 일 연속 집중을 먼저 마쳐 주세요.',
  loading: '목록과 집중 상태를 확인하고 있어요.',
  focusDefault: '기본 집중 설정으로 시작',
  minutes: (value: number) => value + '분',
  skipDetail: '1분 이상이면 기록하고 다음으로',
  stopDetail: '1분 이상이면 기록하고 끝내기',
  end: '연속 집중 끝내기',
};

export const runLabels = {
  start_run_focus: '할 일 차례로 시작',
  advance_run_focus: '다음 할 일로',
  stop_run_focus: '할 일 연속 집중 끝내기',
} as const;
