/**
 * Placeholder wording for 하루 유형 정리 (day-type clean-up). The copywriter revises this file; keep every new
 * user-facing string, accessibility label and error for the feature here. No imports: plain node tests read it.
 */
const WEEKDAY = '월화수목금토일';

const quote = (label: string) => `‘${label}’`;
const more = (shown: string[], total: number) =>
  shown.join(', ') + (total > shown.length ? ` 외 ${total - shown.length}개` : '');

export const weekdayList = (weekdays: readonly number[]) => weekdays.map((day) => WEEKDAY[day - 1] ?? '?').join('·');
export const shortDate = (iso: string) => {
  const [, month, day] = iso.split('-').map(Number);
  return month && day ? `${month}월 ${day}일` : iso;
};

export const cleanupCopy = {
  andMore: (count: number) => ` 외 ${count}개`,
  andMoreDays: (count: number) => ` 외 ${count}개`,
  usage: {
    none: '연결된 항목 없음',
    habits: (count: number) => `습관 ${count}개`,
    archived: (count: number) => `보관 습관 ${count}개`,
    missing: (count: number) => `삭제된 습관 연결 ${count}개`,
    dates: (count: number) => `지정 날짜 ${count}개`,
    weekdays: (days: readonly number[], implicit: boolean) => `${weekdayList(days)}${implicit ? ' 기본' : ''}`,
  },
  duplicateBadge: '이름 겹침',
  duplicatesNotice: '이름이 같은 유형이 있어요. 하나로 합칠 수 있어요.',
  orphanTitle: '없는 유형에 연결된 습관',
  orphanMessage: '습관을 열어 ‘할 날’을 다시 골라 주세요.',
  orphanIds: (labels: string) => `연결된 유형: ${labels}`,
  orphanHidden: (label: string) => `${label}(숨김)`,
  orphanUnknown: '알 수 없는 유형',
  orphanOpen: (name: string) => `${name} 열기`,
  orphanMissing: (count: number) => `삭제된 습관 연결 ${count}개`,
  rowLabel: (label: string, usage: string) => `${label}, ${usage}, 정리하기`,
  unnamedHabit: '불러오지 못한 습관',
  back: '목록으로',
  detail: {
    habitsTitle: '연결된 습관',
    noHabits: '연결된 습관이 없어요.',
    names: (names: string[], total: number) => more(names, total),
    archived: (count: number) => `보관한 습관 ${count}개`,
    missing: (count: number) => `삭제된 습관 연결 ${count}개`,
    dates: (dates: string[], total: number) => `직접 지정한 날짜 ${total}개: ${more(dates.map(shortDate), total)}`,
    weekdays: (explicit: readonly number[], implicit: readonly number[]) => [
      explicit.length ? `지정한 요일 ${weekdayList(explicit)}` : '',
      implicit.length ? `기본 요일 ${weekdayList(implicit)}` : '',
    ].filter(Boolean).join(' · '),
  },
  targetTitle: '합칠 유형',
  targetHint: '연결된 습관과 지정된 날짜·요일이 고른 유형으로 바뀌어요.',
  inUseHint: '연결된 항목이 있어서 바로 삭제할 수 없어요. 합칠 유형을 골라 합쳐 주세요.',
  noTarget: '합칠 다른 유형이 없어요. 먼저 새 유형을 추가해 주세요.',
  mergeAction: '합치기 미리보기',
  deleteAction: '삭제 미리보기',
  checking: '최신 상태를 확인하고 있어요.',
  blocks: {
    account: '로그인하면 합치거나 삭제할 수 있어요.',
    offline: '오프라인이에요. 연결되면 합치거나 삭제할 수 있어요.',
    loading: '하루 유형을 불러오는 중이에요.',
    habits: '습관 목록을 불러오면 합치거나 삭제할 수 있어요.',
  },
  failures: {
    stale: '그사이 내용이 바뀌었어요. 다시 확인해 주세요.',
    unsynced: '아직 동기화되지 않은 내용이 있어요. 잠시 후 다시 시도해 주세요.',
    sync: '동기화가 끝나면 다시 시도해 주세요.',
    inUse: '다른 기기에서 이 유형을 쓰고 있어요. 합칠 유형을 골라 주세요.',
    replay: '정리한 뒤에 내용이 바뀌어 되돌릴 수 없어요.',
    empty: '되돌릴 정리 내역이 없어요.',
    invalid: '알 수 없는 형식이 있어서 바꾸지 않았어요.',
    network: '인터넷 연결을 확인하고 다시 시도해 주세요.',
  },
  confirm: {
    mergeTitle: (source: string, target: string) => `${quote(source)} 유형을 ${quote(target)}에 합칠까요?`,
    deleteTitle: (source: string) => `${quote(source)} 유형을 삭제할까요?`,
    mergeLabel: '합치기',
    deleteLabel: '삭제',
    message: '아래 내용대로 반영돼요. 습관 기록은 그대로 남고, 나중에 되돌릴 수 있어요.',
    move: (source: string, target: string) => `${quote(source)} → ${quote(target)}`,
    remove: (source: string) => `${quote(source)} 삭제`,
    builtin: '기본 유형은 숨겨지고 언제든 다시 추가할 수 있어요.',
    habits: (count: number, names: string) => `습관 ${count}개: ${names}`,
    archived: (count: number, names: string) => `보관한 습관 ${count}개: ${names}`,
    missing: (count: number) => `삭제된 습관 연결 ${count}개도 함께 옮겨요.`,
    dates: (count: number, dates: string) => `지정 날짜 ${count}개: ${dates}`,
    weekdays: (days: string) => `기본 요일: ${days}`,
    nothing: '연결된 항목이 없어요.',
  },
  undo: {
    button: '마지막 정리 되돌리기',
    summary: (text: string) => `마지막 정리: ${text}`,
    title: '마지막 정리를 되돌릴까요?',
    message: '정리 전의 유형과 연결로 돌아가요. 그동안 쌓인 습관 기록은 그대로 남아요.',
    confirm: '되돌리기',
    restore: (label: string) => `${quote(label)} 복원`,
    counts: (habits: number, dates: number, weekdays: number) => `습관 ${habits}개 · 지정 날짜 ${dates}개 · 요일 ${weekdays}개 원래대로`,
    frameMove: (source: string, target: string) => `${quote(source)} → ${quote(target)}`,
    frameRemove: (source: string) => `${quote(source)} 삭제`,
  },
  toast: {
    merged: (source: string, target: string) => `${quote(source)} 유형을 ${quote(target)}에 합쳤어요.`,
    deleted: (source: string) => `${quote(source)} 유형을 삭제했어요.`,
    undone: '마지막 정리를 되돌렸어요.',
    pending: '저장했어요. 동기화를 기다리고 있어요.',
  },
} as const;

/** Editing one of the owner's own types, and 에일리's commands for the same edits. */
export const dayTypeCopy = {
  name: '하루 유형 이름',
  icon: '아이콘 고르기',
  save: '저장',
  order: '순서',
  up: '위로 한 칸 옮기기',
  down: '아래로 한 칸 옮기기',
  problems: {
    name: '이름이 비어 있어요. 이름을 적어 주세요.',
    duplicate: '이미 있는 이름이에요. 다른 이름을 써 주세요.',
    other: '유형이 바뀌거나 사라졌어요. 목록을 확인해 주세요.',
  },
  aiAdd: '하루 유형 추가',
  aiRestore: '기본 유형 다시 추가',
  aiUpdate: '하루 유형 수정',
  aiReorder: '하루 유형 순서 바꾸기',
  restored: '숨겨 둔 기본 유형이 다시 나타나요.',
  iconChange: '아이콘만 바뀌어요.',
  weekdaysMove: (days: readonly number[]) => `${weekdayList(days)}요일이 이 유형으로 바뀌어요.`,
} as const;
