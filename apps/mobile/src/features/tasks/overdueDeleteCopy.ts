export const overdueDeleteCopy = {
  all: '모두 삭제',
  allLabel: (count: number) => `지난 할 일 ${count}개 모두 삭제`,
  pick: '선택 삭제',
  pickLabel: '지난 할 일 골라서 삭제하기',
  title: '지난 할 일 삭제',
  hint: '남길 할 일은 선택을 풀어 주세요.',
  repeats: '이번만 건너뛰고 다음 일정은 남아요.',
  subtasks: (count: number) => `하위 작업 ${count}개도 함께 삭제돼요.`,
  confirm: (count: number) => (count ? `${count}개 삭제` : '삭제할 할 일을 골라 주세요'),
  selectAll: '모두 선택', selectNone: '모두 해제',
  // This can return after a skip was refused, so it says what repeats do and not that this one worked.
  done: (deleted: number, skipped = 0) => (!deleted ? `반복 할 일 ${skipped}개는 이번만 건너뛰었어요.`
    : skipped ? `${deleted}개를 삭제했어요. 반복 할 일은 다음 일정에 남아요.` : `지난 할 일 ${deleted}개를 삭제했어요.`),
  // One neutral message for everything that was kept, whatever the reason.
  kept: (count: number) => `${count}개는 그대로 뒀어요.`,
  keptRow: '지금은 삭제할 수 없어요.',
};
