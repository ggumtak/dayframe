// Words for deleting one record and for editing the skincare and workout routines through 에일리.
export const recordLabels = {
  delete_focus_record: '집중 기록 삭제', delete_workout_record: '운동 기록 삭제',
  edit_skin_routine: '피부 루틴 수정',
  edit_workout_routine: '운동 루틴 수정', add_workout_routine: '운동 루틴 추가', delete_workout_routine: '운동 루틴 삭제',
  reorder_workout_routines: '루틴 순서 바꾸기', restore_workout_routines: '운동 루틴 되돌리기',
} as const;
export type RecordKind = keyof typeof recordLabels;
export const isRecordKind = (kind: string): kind is RecordKind => Object.hasOwn(recordLabels, kind);

export const recordCopy = {
  focusDone: '삭제하면 완전히 지워져 되돌릴 수 없고, 이 시간도 그날과 그 주의 집중 합계에서 빠져요. 할 일과 습관 기록은 그대로 남아요.',
  focusStopped: '중단된 기록은 삭제하면 완전히 지워져 되돌릴 수 없어요. 할 일과 습관 기록은 그대로 남아요.',
  nth: (title: string, n: number) => `${title} · ${n}번째`,
  workoutUndo: '이 운동 기록만 삭제되고, 바로 실행 취소로 되돌릴 수 있어요.',
  routineUndo: '저장된 운동 기록은 그대로 둔 채 루틴만 삭제하고, 바로 실행 취소로 되돌릴 수 있어요.',
  noRoutines: '빈 루틴 목록',
  restoreDetail: '지금 루틴은 보관본으로 저장',
  skinAdd: (text: string) => `"${text}" 아래에 새 항목을 추가해요.`,
  skinRemove: (text: string) => `"${text}" 항목을 빼요.`,
  week: (day: string, half: string, name: string) => `${day}요일 ${half}을 "${name}" 루틴으로 바꿔요.`,
  exerciseRemove: (name: string) => `루틴에서 ${name} 운동을 빼요.`,
  rest: (seconds: string) => `세트 사이 휴식 ${seconds}초`,
  staleWorkout: '그사이 운동 정보가 바뀌어 저장하지 않았어요. 자료 → 운동을 다시 첨부해 요청해 주세요.',
  restoreUnknown: '응답이 없어 이전 운동 루틴이 복원됐는지 알 수 없어요. 잠시 뒤 반영될 수도 있으니 다음 동기화 후에 루틴을 확인해 주세요.',
  undoSplit: '고른 제안을 함께 적용하면 실행 취소할 수 없게 돼요. 아무것도 적용되지 않았으니 따로 적용해 주세요.',
  restoreAlone: '\'운동 루틴 되돌리기\'는 단독으로만 적용할 수 있어요. 아직 적용된 내용은 없으니 이 제안만 선택해 주세요.',
  restoreDone: '이전 운동 루틴으로 돌아왔어요.',
  focusMissing: '에일리가 볼 수 있는 최근 20개 안에 없는 집중 기록이라 삭제 제안은 제외했어요. 집중 탭에서 직접 삭제할 수 있어요.',
  leftOut: '첨부한 자료에서 맞는 내용을 정확히 찾지 못해 바꿀 항목 중 하나가 빠졌어요. 자료를 다시 첨부하거나 화면에서 직접 바꿀 수 있어요.',
};
