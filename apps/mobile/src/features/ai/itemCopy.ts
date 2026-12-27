/** What a card says about copying, ordering, templates, break ideas and run lengths. */
export const itemLabels = {
  duplicate_task: '할 일 복제',
  reorder_tasks: '할 일 순서 바꾸기', reorder_lists: '목록 순서 바꾸기', reorder_sections: '섹션 순서 바꾸기',
  add_template: '템플릿 추가', delete_template: '템플릿 삭제',
  add_break_idea: '쉬는 시간에 할 것 추가', delete_break_idea: '쉬는 시간에 할 것 삭제',
  add_run_length: '루틴 실행 시간 버튼 추가', remove_run_length: '루틴 실행 시간 버튼 삭제',
} as const;

export const itemCopy = {
  duplicate: (subtasks: number) => (subtasks ? `하위 작업 ${subtasks}개 포함, ` : '') + '미완료 상태로 복제',
  rest: (count: number) => `나머지 ${count}개 그대로`,
  items: (count: number) => `항목 ${count}개`,
  deleteTemplate: '템플릿만 삭제하고 이미 만든 할 일은 유지',
  addLength: '모든 습관에서 선택 가능',
  removeLength: '버튼만 삭제하고 습관에 이미 설정한 시간은 유지',
  orderFailed: '순서를 저장하지 못했어요',
};
