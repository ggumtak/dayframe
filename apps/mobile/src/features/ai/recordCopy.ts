// Words for deleting one record and for editing the skincare and workout routines through 에일리.
export const recordLabels = {
  delete_focus_record: '집중 기록 삭제', delete_workout_record: '운동 기록 삭제',
  edit_skin_routine: '피부 루틴 수정',
  edit_workout_routine: '운동 루틴 수정', add_workout_routine: '운동 루틴 추가', delete_workout_routine: '운동 루틴 삭제',
  reorder_workout_routines: '분할 순서 변경', restore_workout_routines: '운동 루틴 되돌리기',
} as const;
export type RecordKind = keyof typeof recordLabels;
export const isRecordKind = (kind: string): kind is RecordKind => Object.hasOwn(recordLabels, kind);

export const recordCopy = {
  focusForever: '이 집중 기록은 완전히 삭제돼 되돌릴 수 없고, 할 일과 습관 기록은 그대로 남아요.',
  workoutUndo: '이 운동 기록만 삭제되고, 바로 실행 취소로 되돌릴 수 있어요.',
  routineUndo: '저장된 운동 기록은 그대로 둔 채 루틴만 삭제하고, 바로 실행 취소로 되돌릴 수 있어요.',
  restoreDetail: '지금 루틴은 이전 버전으로 보관',
  skinAdd: (text: string) => `"${text}" 아래에 새 항목을 추가해요.`,
  skinRemove: (text: string) => `"${text}" 항목을 빼요.`,
  week: (day: string, half: string, name: string) => `${day}요일 ${half}을 "${name}" 루틴으로 바꿔요.`,
  exerciseRemove: (name: string) => `루틴에서 ${name} 종목을 빼요.`,
  rest: (seconds: string) => `세트 사이 휴식 ${seconds}초`,
  staleWorkout: '그사이 운동 정보가 바뀌어 저장하지 않았어요. 자료 → 운동을 다시 첨부해 요청해 주세요.',
  restoreUnknown: '루틴이 되돌아갔는지 확인하지 못했어요. 동기화 뒤에 루틴을 살펴봐 주세요.',
  restoreOffline: '연결이 없거나 서버가 응답하지 않아 루틴을 되돌리지 못했어요. 바뀐 내용은 없어요.',
  undoSplit: '고른 제안을 함께 적용하면 실행 취소할 수 없게 돼요. 아무것도 적용되지 않았으니 따로 적용해 주세요.',
  restoreAlone: '\'운동 루틴 되돌리기\'는 단독으로만 적용할 수 있어요. 아직 적용된 내용은 없으니 이 제안만 선택해 주세요.',
  restoreDone: '이전 운동 루틴으로 돌아왔어요.',
  leftOut: '첨부한 자료에서 해당 줄이나 루틴, 기록을 온전히 찾지 못해 변경 항목 중 하나가 빠졌어요. 자료를 다시 첨부하거나 화면에서 직접 바꿀 수 있어요.',
};
