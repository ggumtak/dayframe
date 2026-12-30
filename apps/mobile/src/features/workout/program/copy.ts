import type { DayRef, SetGroup } from '../../../../../../packages/shared/workoutProgram.ts';

export const messages = {
  unavailable: '이 기기에서는 엑셀 파일을 열 수 없어요.',
  read: '파일을 읽지 못했어요. 기기에 저장한 뒤 다시 골라 주세요.',
  size: '파일이 너무 커요. 8MB 이하 엑셀 파일을 골라 주세요.',
  zip: '엑셀 파일을 열지 못했어요. 암호가 없는 .xlsx 파일인지 확인해 주세요.',
  xml: '엑셀 파일 내용을 읽지 못했어요. 다시 저장한 뒤 열어 주세요.',
  limit: '시트에 데이터가 너무 많아요. 필요 없는 내용이나 그림을 줄여 주세요.',
  sheets: '프로그램 시트 3개를 찾지 못했어요. 시트 이름을 확인해 주세요.',
  header: '4주 운동 파일에서 제목 행을 찾지 못했어요. 운동·세트·횟수·RPE 열을 확인해 주세요.',
  days: '일차별 운동을 찾지 못했어요. 주차별 1~4일차 표시를 확인해 주세요.',
  cancelled: '가져오기를 취소했어요.',
};
export const kindNames = { warmup: '워밍업', work: '본세트', top: '최고 무게 세트', backoff: '감량 세트' } as const;
export const scoreNames = {
  overall: '컨디션', sleep: '수면', nutrition: '영양', motivation: '의욕', confidence: '자신감', stress: '스트레스', fatigue: '피로',
};
export const liftNames = { squatKg: '스쿼트', benchKg: '벤치프레스', deadliftKg: '데드리프트' };

export function groupLabel(group: SetGroup) {
  const { reps, rawReps, rawLabel, rawRpe, amrap, perSide, targetRir, targetRpe } = group;
  const target = rawReps || (amrap ? 'AMRAP' : typeof reps === 'number' ? reps + (perSide ? '회씩' : '')
    : !reps ? '' : 'seconds' in reps ? reps.seconds + '초' : reps.min + '~' + reps.max);
  const effort = rawRpe || (targetRir != null ? 'RIR ' + targetRir : targetRpe ? '@' + targetRpe : '');
  return [kindNames[group.kind], group.sets + (target ? '×' + target : '세트'), effort, rawLabel].filter(Boolean).join(' ');
}

const block = (n: number) => '구간 ' + n;
const week = (n: number) => n + '주차';
const day = (n: number) => n + '일차';
const when = (ref: DayRef) => [block(ref.block), week(ref.week), day(ref.day)].join(' · ');
export const copy = {
  defaultSaved: '기본 운동을 저장했어요.', defaultCopy: '루틴이 바뀌어 보관본으로 저장했어요.',
  undo: '실행 취소', undoError: '되돌리지 못했어요. 최신 루틴을 확인해 주세요.',
  recordsFor: (name: string) => name + ' 기록 열기',
  count: (n: number) => '운동 ' + n + '개',
  noAlert: '알림 권한이 없어 휴식 끝 알림이 꺼져 있어요.',
  conflicts: '다른 기기에서 수정한 기록도 따로 보관했어요.',
  block, week, day, when,
  workout: '운동', history: '기록', routine: '루틴', program: '프로그램', programs: '내 프로그램', active: '사용 중',
  choose: '운동 선택', chooseDay: '일차 바꾸기', start: '운동 시작', startDay: '이 일차로 선택', done: '오늘 완료',
  finished: '프로그램 완주', optional: '선택', skipDay: '선택 운동 건너뛰기', nextDay: '다음 운동', chosen: '선택한 일차',
  days: '전체 일정', today: '오늘 운동', free: '자유 운동', startFree: '자유 운동 시작', routineList: '전체 루틴', also: '다른 운동',
  next: '다음', close: '닫기', cancel: '취소', confirm: '확인', save: '저장', skip: '건너뛰기', edit: '수정', retry: '다시 시도',
  switcher: '루틴 · 프로그램 바꾸기', best: '최고 무게', unused: '사용 안 함', showRoutines: '루틴 보기', routineMode: '루틴으로 운동하기',
  switchHint: '루틴을 해도 프로그램 진도는 그대로예요.',
  completedHint: '잘 마쳤어요. 다음 운동은 내일 이어져요. 일차는 직접 바꿀 수 있어요.',
  scheduleHint: '4일차를 마치면 다음 주로 넘어가요. 선택 운동은 여기서 골라 주세요.',
  chooseHint: '할 운동을 먼저 정한 뒤 추가해 주세요.',
  chooseAgain: '다른 기기에서도 진도를 바꿨어요. 이어갈 일차를 골라 주세요.',
  activeAgain: '다른 기기와 선택한 운동이 달라요. 이어갈 운동을 골라 주세요.',
  protected: '일부 운동 정보를 불러오지 못했어요. 원본은 그대로 두고 있어요.',
  archiveOnly: '운동 프로그램을 확인할 수 없어 진도는 그대로 두고 기록만 저장해요.',
  daysOf: (days: number[]) => (days.length > 2 && days.every((n, i) => n === days[0] + i) ?
    days[0] + '~' + days.at(-1) : days.join('·')) + '일차',
  recovery: '이전 버전에서 운동이 바뀌었어요. 보관본을 불러와 같은 기록에 연결하거나 따로 이어갈 수 있어요.',
  recover: '보관본 불러오기',
  unavailable: '운동 정보를 확인하고 있어요. 잠시 후 다시 시도해 주세요.',
  changed: '다른 기기에서 운동이 바뀌었어요. 다시 확인해 주세요.',
  failed: '저장하지 못했어요. 다시 시도해 주세요.',
  limit: '운동 정보가 저장 한도를 넘었어요. 항목이나 내용을 줄여 주세요.',
  empty: '아직 기록이 없어요.', gap: '—', skipped: '건너뜀',
  loadFile: '엑셀 가져오기', preview: '가져오기 미리보기', importing: '운동 파일을 읽고 있어요…',
  imported: '프로그램을 가져왔어요.', importConfirm: '가져와서 시작하기', name: '프로그램 이름',
  newName: (n: number) => '내 운동 프로그램 ' + n,
  grouping: '운동 이름이 비어 있는 다음 줄은 같은 운동으로 묶었어요. 첫 세트는 최고 무게 세트, 나머지는 감량 세트로 봤어요. 워밍업 표시는 따로 뒀어요.',
  ignored: '이미 적힌 무게와 실제 횟수, 메모는 가져오지 않아요.',
  fileCounts: (blocks: number, weeks: number, days: number, exercises: number) =>
    blocks + '구간  ·  ' + weeks + '주  ·  ' + days + '일  ·  운동 ' + exercises + '개',
  measurements: (max: number, readiness: number) => '1회 최고 무게 ' + max + '건 · 컨디션 ' + readiness + '건',
  ignoredHome: (n: number) => '날짜나 값을 읽지 못한 측정 기록 ' + n + '건은 제외했어요.',
  unread: (n: number) => '읽지 못한 줄 ' + n + '개',
  unreadHint: '아래 내용은 원래 그대로 남겼어요.',
  location: (b: number, w: number, d: number | undefined, row: number) =>
    [block(b), week(w), d && day(d), row + '행'].filter(Boolean).join(' · '),
  guidance: '오늘 운동 메모', readiness: '오늘 컨디션', write: '기록', change: '수정', readinessHint: '바꾼 항목만 기록해요. 흐린 숫자는 최근 값이에요.',
  body: '체중', kilogram: 'kg', scores: '1~10점', reset: '비우기', down: '줄이기', up: '늘리기',
  maximum: '1회 최고 무게 기록', maxTitle: '1회 최고 무게 기록', maxHint: '오늘 측정한 운동만 입력해 주세요.', previous: '지난 기록',
  editMax: '1회 최고 무게 수정',
  badNumber: '0보다 크고 2,000 이하로 입력해 주세요.',
  maxOf: (n: number) => '1회 최고 무게 ' + n + ' kg',
  four: '4주 흐름', fourFor: (name: string) => name + ' 4주 흐름', lastFour: '최근 4주', plan: '계획', actual: '실제',
  weekShort: (n: number) => n + '주', noRecord: '기록 없음', noPlan: '계획 없음', thisWeek: '이번 주',
  recordSet: '세트 기록', group: '세트 종류', rpe: '체감 강도', noRpe: '입력 안 함',
  rpeValue: (r: number) => '체감 강도 ' + r, setDetails: (n: number) => n + '세트 상세',
  skipWarm: '워밍업 건너뛰기', undoWarm: '워밍업 다시 하기', seconds: '초', times: '회', rowNumber: '세트',
  backoff: (n: number) => '최고 무게 세트 × 90% ≈ ' + n + ' kg 채우기', target: '목표',
  time: (n: number | string) => n + '초', bodyOnly: '맨몸',
};

export const programAi = {
  area: '운동 프로그램', label: '운동 프로그램 수정',
  /** What was done, said after it is saved: only some of these change a workout record. */
  saved: {
    readiness: '오늘 컨디션을 기록했어요.', max: '1회 최고 무게를 기록했어요.', activate: '사용할 운동 프로그램을 바꿨어요.',
    advance: '프로그램 진도를 넘겼어요.', jump: '현재 일차를 바꿨어요.', newLog: '새 운동 기록을 저장했어요.', editLog: '운동 기록을 수정했어요.',
    memo: '한 줄 메모를 저장했어요.',
  },
  privateHint: '오늘 계획, 4주 기록, 컨디션과 1회 최고 무게를 이번 요청에만 최대 16,000자까지 Anthropic으로 보내요. 대화에는 저장하지 않아요.',
  stale: '운동 자료가 바뀌었어요. 다시 첨부해 주세요.',
  activate: '이 프로그램 사용', advance: '다음 일차로 이동', jump: '일차 바꾸기',
  newLog: '새 운동 기록 · 진도는 그대로', editLog: '운동 기록 수정', memo: '한 줄 메모',
  ready: '컨디션 기록', max: '1회 최고 무게 기록', bodyweightKg: '체중',
  set: (n: number) => n + '세트', complete: '완료', incomplete: '미완료',
  confirmAdvance: (n: number) => '완료한 세트 ' + n + '개로 진도를 넘겨요.',
} as const;

export const programGuide = '프로그램의 오늘 운동, 4주 기록, 세트와 체감 강도, 컨디션, 1회 최고 무게는 자료 → ' + programAi.area + '을 첨부해요.';
export const personalWorkoutAccess = '이 주소를 가진 사람이 관찰일기·실수노트·깨달음·버킷리스트·성장·피부 체크·운동 기록을 읽을 수 있어요. 주간 메모와 자유노트(독후감 포함), 운동 프로그램 진도, 세트, 컨디션, 1회 최고 무게도 읽고 추가하거나 바꿀 수 있어요. 우정잉 일기와 최근 삭제한 글은 제외돼요.';
export const exercisePosition = (n: number) => n + '번';
