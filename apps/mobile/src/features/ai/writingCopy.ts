/** What a card says about 하루의 다짐, 실수노트, 버킷리스트, 성장 and skin checks. */
export const writingLabels = {
  choose_resolution: '하루의 다짐 선택', clear_resolution: '하루의 다짐 해제',
  set_week_commitment: '다음 주 한 가지 다짐', link_mistake_task: '실수·할 일 연결 변경',
  add_wish: '버킷리스트 추가', update_wish: '버킷리스트 수정', reorder_wishes: '버킷리스트 순서 변경', delete_wish: '버킷리스트 삭제',
  add_practice: '연습 추가', update_practice: '연습 수정',
  log_practice: '연습 기록 추가', update_practice_log: '연습 기록 수정', delete_practice_log: '연습 기록 삭제',
  set_practice_pledge: '이번 주 연습 다짐', delete_practice_pledge: '이번 주 연습 다짐 삭제',
  check_skin: '피부 루틴 체크',
} as const;

export const writingCopy = {
  resolutionOff: '하루의 다짐만 해제해요. 다짐은 그대로 남아요.',
  replaces: (text: string) => `현재 "${text}"`,
  cleared: (name: string) => name + ' 비움',
  commitment: '다짐', goal: '이루고 싶은 일', target: '목표 날짜', unit: '단위', wish: '버킷리스트', source: '습관·할 일 연결', result: '돌아보기',
  did: '한 일', time: '시간', measured: '측정값', next: '다음에 이어서',
  unlinkTask: '할 일 연결을 해제해요. 할 일은 그대로 남아요.',
  done: '완료', notDone: '완료 해제', pin: '맨 위에 고정', unpin: '고정 해제',
  states: { active: '다시 시작', paused: '잠시 쉬기', archived: '보관하기' },
  deleteWish: '삭제하면 되돌릴 수 없어요.',
  otherTitles: (count: number) => `다른 기기에서 남은 제목 ${count}개도 함께 삭제돼요.`,
  deleteLog: '삭제하면 되돌릴 수 없어요. 집중이나 습관 기록은 그대로 남아요.',
  deletePledge: '삭제하면 되돌릴 수 없어요. 달력에 넣은 할 일은 그대로 남아요.',
  otherVersions: (count: number) => `다른 수정본 ${count}개도 함께 삭제돼요.`,
  halves: ['아침', '저녁'],
  exerciseOn: '오늘을 운동하는 날로 표시해요.', exerciseOff: '오늘 운동하는 날 표시를 해제해요.',
  results: { done: '해냈어요', some: '조금 했어요', closed: '여기서 마칠게요' },
};
