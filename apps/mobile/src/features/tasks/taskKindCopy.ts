export const kindCopy = {
  focus: '집중', check: '체크만', card: '약속 · 체크', appointment: '약속 시간이에요',
  complete: '완료', resume: '이어서 시작', listDefault: '새 할 일은 체크만', mixed: '항목별 자동 선택',
  clearDefault: '체크만 기본 설정 해제',
  reserved: '다른 태그 이름을 써 주세요.',
  tagsPending: '할 일은 저장했어요. 태그는 다시 시도할게요.',
  repair: (title: string) => `‘${title}’ 추가 후 체크만 설정을 저장하지 못했어요.`,
  retry: '다시 설정', order: '집중 순서', errands: (count: number) => `체크만 ${count}개`,
  moved: (total: number) => `기한 지난 할 일 ${total}개를 오늘로 옮겼어요.`,
  moveAll: (total: number, checks: number) => checks
    ? `약속 · 체크 ${checks}개 포함 ${total}개를 오늘로 옮겨요` : `${total}개 모두 오늘로 옮겨요`,
  late: (minutes: number) => `${minutes}분 지났어요`,
};
