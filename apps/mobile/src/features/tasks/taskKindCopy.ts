export const kindCopy = {
  heading: '진행 방식', focus: '집중', check: '체크만', card: '약속 · 체크', appointment: '약속 시간이에요',
  complete: '완료', resume: '이어하기', listDefault: '새 할 일은 체크만으로 추가', mixed: '줄마다 자동 선택',
  clearDefault: '체크만 기본 설정 해제',
  reserved: '다른 태그 이름을 써 주세요.',
  tagsPending: '할 일은 저장했어요. 태그는 다시 시도할게요.',
  tagRefused: '추가됐는데 태그가 빠졌어요',
  repair: (title: string) => `‘${title}’ 할 일은 추가했지만 체크만으로 설정하지 못했어요.`,
  retry: '다시 설정', errands: (count: number) => `체크만 ${count}개`,
  moved: (total: number) => `기한 지난 할 일 ${total}개를 오늘로 옮겼어요.`,
  moveAll: (total: number, checks: number) => checks
    ? `${total}개 모두 오늘로 옮기기 (약속 · 체크 ${checks}개 포함)` : `${total}개 모두 오늘로 옮기기`,
  late: (minutes: number) => `${minutes}분 지났어요`,
};
