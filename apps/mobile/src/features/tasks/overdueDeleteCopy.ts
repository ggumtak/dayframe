export const overdueDeleteCopy = {
  all: '모두 삭제',
  allLabel: (count: number) => `지난 할 일 ${count}개 모두 삭제`,
  pick: '선택 삭제',
  pickLabel: '지난 할 일 골라서 삭제하기',
  title: '지난 할 일 삭제',
  hint: '남길 할 일은 선택을 풀어 주세요',
  repeats: '이번만 넘어가고 다음 일정은 남아요',
  subtasks: (count: number) => `하위 작업 ${count}개도 함께 삭제돼요`,
  confirm: (count: number) => (count ? `${count}개 삭제` : '삭제할 할 일을 골라 주세요'),
  selectAll: '모두 선택', selectNone: '모두 해제',
  done: (deleted: number, skipped: number) => (!skipped ? `할 일 ${deleted}개를 삭제했어요`
    : !deleted ? `반복 할 일 ${skipped}개는 이번만 넘겼어요`
      : `할 일 ${deleted}개는 삭제하고, 반복 ${skipped}개는 이번만 넘겼어요`),
  doneAll: (count: number) => `지난 할 일 ${count}개를 삭제했어요`,
  left: (count: number) => `반복 ${count}개는 다음 일정을 못 정해 남겼어요`,
  none: '삭제할 지난 할 일이 없어요',
  aiTitle: '지난 할 일 골라 삭제할까요?',
  aiDetail: '목록을 먼저 보고 삭제할 할 일만 고를 수 있어요',
};
