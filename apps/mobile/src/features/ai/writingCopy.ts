import { actionLabel, extraLabel, situationLabel } from '../insights/copy.ts';

/** What a card says about 하루의 다짐, 실수노트, 버킷리스트, 성장 and skin checks. */
export const writingLabels = {
  capture_insight: '문장과 만난 곳 저장하기', set_resolution_line: '오늘의 한 줄 적기', delete_resolution_line: '오늘의 한 줄 지우기',
  choose_resolution: '하루의 다짐 선택', clear_resolution: '하루의 다짐 해제',
  set_week_commitment: '다음 주 한 가지 다짐', link_mistake_task: '실수·할 일 연결 바꾸기',
  add_wish: '버킷리스트 추가', update_wish: '버킷리스트 수정', reorder_wishes: '버킷리스트 순서 바꾸기', delete_wish: '버킷리스트 삭제',
  add_practice: '연습 추가', update_practice: '연습 수정',
  log_practice: '연습 기록 추가', update_practice_log: '연습 기록 수정', delete_practice_log: '연습 기록 삭제',
  set_practice_pledge: '한 가지 다짐', delete_practice_pledge: '한 가지 다짐 삭제',
  check_skin: '피부 루틴 체크',
} as const;

/** Why a change was left out: the words it would replace were not in the request, or only their beginning. */
export const unseenCopy = {
  commitment: '에일리가 지금 적힌 내용을 보지 못해서 다음 주 한 가지 다짐을 바꾸자는 제안은 뺐어요. 일기·돌아보기를 켜고 다시 부탁해 보세요.',
  mistake: '에일리가 지금 적힌 내용을 보지 못해서 실수노트 기록이나 개선 계획을 바꾸자는 제안은 뺐어요. 일기·돌아보기를 켜고 다시 부탁해 보세요.',
  insight: '에일리가 깨달음이나 다짐을 끝까지 보지 못해서 바꾸자는 제안은 뺐어요. 일기 탭의 깨달음에서 직접 수정해 보세요.',
  line: '에일리가 그날 적혀 있는 한 줄을 보지 못해서 바꾸자는 제안은 뺐어요. 일기·돌아보기를 켜고 다시 부탁해 보세요.',
};
export const undoFailed = '그사이 내용이 바뀌어서 일부는 실행 취소하지 못했어요.';

const EMPTY = '비어 있어요';
export const writingCopy = {
  resolutionOff: '하루의 다짐만 해제해요. 다짐은 그대로 남아요.',
  replaces: (text: string) => `현재 "${text}"`,
  current: (text: string) => `현재 ${text}`,
  moved: (name: string) => `${name} 연습에서 다짐을 옮겨요`,
  cleared: (name: string) => name + ' 비움',
  removed: (name: string, text: string) => `'${name}'을 비워요: "${text}"`,
  about: (text: string) => `'${text}' 다짐의 한 줄이에요`,
  /** Both blanks to the letter, and which of 나는 and 다음엔 it is. */
  blanksOf: ({ situation, action, kept }: { situation: string; action: string; kept: boolean }) =>
    [[situationLabel, situation], [actionLabel[kept ? 'kept' : 'missed'], action]].map(([name, text]) => `${name}: ${text.trim() ? `"${text}"` : EMPTY}`).join(', '),
  unlinked: '습관·할 일 연결 해제',
  ...extraLabel, commitment: '다짐', goal: '목표', target: '목표 날짜', unit: '단위', wish: '버킷리스트', result: '돌아보기',
  did: '한 일', time: '시간', measured: '기록 값', next: '다음에 이어서',
  unlinkTask: '할 일 연결을 해제해요. 할 일은 그대로 남아요.',
  done: '완료', notDone: '완료 취소', pin: '맨 위에 고정', unpin: '고정 해제',
  states: { active: '다시 시작', paused: '잠시 쉬기', archived: '보관' },
  deleteWish: '삭제하면 되돌릴 수 없어요.',
  otherTitles: (count: number) => `다른 기록 ${count}개도 함께 삭제돼요.`,
  deleteLog: '삭제하면 되돌릴 수 없어요. 집중이나 습관 기록은 그대로 남아요.',
  deletePledge: '삭제하면 되돌릴 수 없어요. 달력에 넣은 할 일은 그대로 남아요.',
  otherVersions: (count: number) => `다른 기록 ${count}개도 함께 삭제돼요.`,
  halves: ['아침', '저녁'],
  exerciseOn: '오늘을 운동하는 날로 표시해요.', exerciseOff: '오늘 운동하는 날 표시를 해제해요.',
  results: { done: '해냈어요', some: '조금 했어요', closed: '여기서 마칠게요' },
};
