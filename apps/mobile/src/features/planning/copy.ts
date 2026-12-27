// Keep the Android copy here too. Enrollment saves these strings for cold, offline boots.
export const planningTitle = '계획 확인 · 짜기';
// What it was called before: still found by search under these.
export const planningFormerly = ['계획 검토하기 및 계획 짜기'] as const;
export const planningDone = '계획 완료';
export const planningSkip = '오늘 건너뛰기';
export const planningRelease = '오늘은 방해 금지 해제';
export const bootTitle = 'Dayframe 열기';
export const bootMessage = '휴대폰이 다시 켜졌어요. 오늘 할 일을 확인해 볼까요?';
export const bootChannel = '재시작 후 자동 열기';
export const ruleName = 'Dayframe · 아침 계획';

export const planningShort = '오늘 계획';
export const planningSettingsTitle = '하루 계획 · 자동 열기';
export const planningGuide = '하루 유형과 지난 할 일, 일정을 살펴보고 핵심을 세 개까지 골라 보세요.';
export const planningLocation = '할 일 화면 맨 위';
export const planningHint = '지난 할 일과 오늘 일정 확인하기';
export const planningBack = '뒤로';
export const planningDayType = '하루 유형';
export const planningPast = '지난 할 일';
export const planningTriage = '정리';
export const planningClear = '정리할 지난 할 일이 없어요.';
export const planningPastCount = (yesterday: number, older: number) => `어제 ${yesterday}개 · 그 이전 ${older}개`;
export const planningSchedule = '오늘 일정';
export const planningUntimed = (n: number) => `시간 없는 일 ${n}개`;
export const planningNoSchedule = '시간이 정해진 일정이 없어요.';
export const planningPriorities = '오늘의 핵심';
export const planningFull = '핵심은 세 개까지 고를 수 있어요.';
export const planningEmpty = '핵심을 고르지 않아도 계획을 마칠 수 있어요.';
export const planningMore = (n: number) => `${n}개 더 보기`;
export const planningLess = '접기';
export const planningComplete = '계획을 마쳤어요. 차분히 시작해 봐요.';
export const planningSkipped = '오늘은 건너뛰었어요.';
export const planningReleased = '오늘은 방해 금지를 해제했어요.';
export const planningLoad = '계획을 불러오는 중이에요.';
export const planningError = '계획을 불러오거나 저장하지 못했어요. 다시 시도해 주세요.';
export const planningTaskError = '할 일을 불러오지 못했어요. 그래도 계획은 마칠 수 있어요.';
export const planningRetry = '다시 시도';
export const planningOff = '지금은 꺼져 있어요. 켜면 아침에 오늘 할 일, 지난 할 일, 시간표를 모아 보여 줘요.';
export const planningTurnOn = '하루 계획 켜기';
export const planningEnabled = '하루 계획';
export const planningEnabledHint = '쉬는 날에도 할 일 화면 맨 위에서 하루 계획을 시작해요.';
export const planningBoot = '재시작 후 자동 열기';
export const planningBootHint = '휴대폰을 다시 켠 뒤 처음 잠금을 풀 때 한 번만 열려요.';
export const planningQuiet = '계획 완료까지 방해 금지';
export const planningQuietHint = '하루 시작 시간부터 계획을 마칠 때까지 유지해요. 직접 켠 방해 금지나 수면 모드는 그대로 둬요.';
export const planningCutoff = '자동 해제 시간';
export const planningWindowHint = (time: string) => `하루 시작은 ${time} 기준이에요. 앱을 열지 않아도 최대 12시간 뒤에는 자동으로 풀려요.`;
export const planningInvalidTime = '하루 시작 시간부터 12시간 이내로 입력해 주세요.';
export const planningSave = '저장';
export const planningDeviceOnly = '이 기기에서 사용';
export const planningUnavailable = '자동 열기와 방해 금지는 최신 Android 앱에서 설정할 수 있어요.';
export const planningPhoneHint = '계획 설정은 계정에 저장돼요. 자동 열기와 방해 금지는 휴대폰마다 따로 허용해 주세요.';
export const planningNeedsDaily = '하루 계획을 켜면 방해 금지가 적용돼요.';
export const planningNeedPolicy = 'Dayframe 규칙을 쓰려면 방해 금지 접근을 허용해 주세요. 전화·알람 예외는 휴대폰 설정을 따라요.';
export const planningAllowPolicy = '방해 금지 접근 설정';
export const planningNeedExact = '자동 해제 시간에 맞춰 끌 수 없어 방해 금지를 켜지 않았어요.';
export const planningAllowExact = '알람 및 리마인더 설정';
export const planningNeedOverlay = '자동으로 열려면 ‘다른 앱 위에 표시’를 허용해 주세요. 꺼 두면 알림으로 열 수 있어요.';
export const planningAllowOverlay = '다른 앱 위에 표시 설정';
export const planningNeedNotice = '자동으로 열리지 않을 때 알림을 받을 수 있게 허용해 주세요.';
export const planningAllowNotice = '알림 허용';
export const planningNoticeSettings = '알림 설정';
export const planningUnsupported = '계획 중 방해 금지는 Android 10 이상에서 사용할 수 있어요.';
export const planningRuleError = '방해 금지 규칙과 휴대폰 예외 설정을 확인해 주세요. 규칙을 지웠다면 다시 연결해 주세요.';
export const planningRuleSettings = '방해 금지 규칙 확인';
export const planningReconnect = '규칙 다시 연결';
export const planningPending = '방해 금지가 풀렸는지 확인하지 못했어요. 접근 권한을 다시 허용하거나 휴대폰에서 Dayframe 규칙을 꺼 주세요.';
export const planningWaiting = '다른 방해 금지 모드가 끝날 때까지 기다리고 있어요.';
export const planningActive = '계획 중 방해 금지 켜짐';
export const planningNotActive = '오늘 방해 금지가 끝났어요.';
export const planningTrouble = '재시작 후 열리지 않나요?';
export const planningSamsung = '갤럭시 설정의 절전·초절전 앱에서 Dayframe을 빼 주세요. 앱을 강제 종료했다면 한 번 열어 주세요.';
export const planningAiFinish = '오늘 계획 완료';
export const planningAiDetail = (date: string) => `${date} 계획을 완료하고 Dayframe 방해 금지를 해제해요.`;
export const planningAiDevice = '이 기기에서 처음 사용할 때는 설정에서 허용해 주세요.';
export const planningKeywords = ['계획', '재시작', '첫 잠금 해제', '방해 금지', 'DND'];

export const planningOpenQuietHint = '자동 해제 시간 전에 앱을 열면 오늘 계획을 마칠 때까지 방해 금지를 켜요. 직접 켠 방해 금지나 수면 모드는 그대로 둬요.';
export const planningOpenWindowHint = (time: string) => `앱을 열지 않으면 켜지지 않아요. 자동 해제 시간은 하루 시작 시간(${time})에서 최대 12시간 뒤까지 정할 수 있어요.`;
export const planningReviewRuleName = 'Dayframe · 계획 확인';

// Planning as two habits. Placeholders until the copy pass.
export const planningHabitsTitle = '계획 습관';
export const planningHabitsNote = '고른 습관은 할 일 화면 맨 위와 맨 아래에 따로 보여요. 체크하면 계획 완료로 기록해요.';
export const planningMorningHabit = '아침 계획 습관';
export const planningEveningHabit = '저녁 계획 습관';
export const planningHabitNone = '선택 안 함';
export const planningHabitPick = '습관 고르기';
export const planningHabitClear = '선택 해제';
export const planningHabitEdit = '습관 수정';
export const planningHabitEmpty = '고를 수 있는 습관이 없어요. 매일 1회 습관을 먼저 만들어 주세요.';
export const planningHabitArchived = '보관된 습관이에요. 다시 골라 주세요.';
export const planningHabitMissing = '습관을 찾을 수 없어요. 다시 골라 주세요.';
export const planningHabitIncompatible = '매일 1회 습관이 아니에요. 다시 골라 주세요.';
export const planningHabitLoading = '불러오는 중이에요.';
export const planningHabitBlocked = '새 버전에서 저장한 설정이에요. 앱을 업데이트하면 바꿀 수 있어요.';
export const planningHabitConflict = '다른 기기에서도 설정이 바뀌었어요. 다시 골라 주세요.';
export const planningHabitProblem = {
  archived: '보관된 습관',
  notDaily: '매일 1회 습관만 가능',
  notStarted: '아직 시작 전',
  restricted: '요일·하루 유형 제한',
  otherRole: '다른 계획에서 사용 중',
} as const;
export const planningEveningHint = '오늘을 돌아보고 내일 계획 짜기';
export const planningRoleDone = '완료';
export const planningRoleSkipped = '건너뜀';
export const planningRoleFrozen = '쉬어감';
export const planningRepair = '계획 습관을 다시 골라 주세요.';
export const planningCheck = (name: string) => `${name} 완료`;
export const planningUncheck = (name: string) => `${name} 완료 취소`;
export const planningOpen = (name: string) => `${name} 열기`;
export const planningBadgeMorning = '아침 계획';
export const planningBadgeEvening = '저녁 계획';
export const planningStale = '날짜나 설정이 바뀌었어요. 다시 시도해 주세요.';
export const planningHistoryMissing = '습관 기록을 불러오지 못했어요.';
export const planningLogFailed = '습관을 기록하지 못했어요. 다시 시도해 주세요.';
export const planningSettleFailed = '습관은 기록했지만 방해 금지를 끄지 못했어요. 다시 시도해 주세요.';
export const planningBannerReturn = '계획으로';
export const planningBannerUntil = (time: string) => `${time}에 자동 해제`;

// B: evening draft. Placeholders until the copy pass.
export const eveningTitle = '내일 계획';
export const eveningGuide = '내일을 미리 정리해 두면 아침에 확인만 하고 시작할 수 있어요.';
export const eveningDayType = '내일 하루 유형';
export const eveningCalendarKind = (label: string) => `달력 그대로 (${label})`;
export const eveningKindMissing = '고른 하루 유형이 삭제됐어요. 다시 골라 주세요.';
export const eveningLeftovers = '오늘 남은 일';
export const eveningLeftoversNone = '남은 일 없이 깔끔해요.';
export const eveningMoveTomorrow = '내일로';
export const eveningMoveAll = (n: number) => `${n}개 모두 내일로`;
export const eveningMovedAll = (n: number) => `할 일 ${n}개를 내일로 옮겼어요.`;
export const eveningMoveLabel = (title: string) => `${title} 내일로 옮기기`;
export const eveningMoveHint = '내일로 옮기면 바로 반영돼요. 나머지 계획은 아침에 확인하면 적용돼요.';
export const eveningSchedule = '내일 일정';
export const eveningNoSchedule = '내일은 시간이 정해진 일정이 없어요.';
export const eveningRepeats = '반복 예정';
export const eveningRepeatsHint = '내일 생길 반복 할 일이에요. 핵심으로는 내일 고를 수 있어요.';
export const eveningPriorities = '내일의 핵심';
export const eveningNoChoices = '내일 할 일이 아직 없어요. 핵심 없이 저장해도 돼요.';
export const eveningSave = '내일 계획 저장';
export const eveningSaved = '내일 계획을 저장했어요. 편안한 밤 보내세요.';
export const eveningSaveFailed = '내일 계획을 저장하지 못했어요. 다시 시도해 주세요.';
export const eveningLogRetry = '저녁 계획 습관 다시 기록';
export const eveningSkip = '오늘 저녁은 건너뛰기';
export const eveningSkipped = '오늘 저녁은 건너뛰었어요.';
export const eveningChanged = '다른 기기에서 내일 계획이 바뀌었어요.';
export const eveningReload = '최신 계획 불러오기';
export const eveningBlocked = '새 버전에서 저장한 내일 계획이에요. 앱을 업데이트하면 바꿀 수 있어요.';
export const draftConflictTitle = '다른 기기에서 저장한 계획이 하나 더 있어요.';
export const draftConflictDetail = (time: string, count: number) => `${time} 저장 · 핵심 ${count}개`;
export const draftConflictRestore = '이 계획으로 바꾸기';
export const draftConflictDismiss = '삭제';
export const draftRestored = '고른 계획으로 바꿨어요.';
export const confirmGuide = '어젯밤에 정리해 둔 계획이에요. 확인하고 시작해 봐요.';
export const confirmAccept = '이대로 시작';
export const confirmEdit = '수정하고 시작';
export const confirmKindConflict = (label: string) => `시작하면 달력에 정해 둔 ‘${label}’ 대신 위 유형으로 바꿔요.`;
export const confirmNoPriorities = '어젯밤에 고른 핵심이 없어요.';
export const confirmDropped = { gone: '이미 끝냈거나 삭제했어요', moved: '다른 날로 옮겼어요', advanced: '다음 반복으로 넘어갔어요' } as const;
export const confirmMissingTask = '지금은 없는 할 일';
export const confirmRetimed = '시간이 바뀌었어요';
export const confirmEdited = '밤사이 내용이 바뀌었어요';
export const confirmNewTimed = '밤사이 생긴 일정';
export const confirmChanged = '그사이 바뀐 내용이 있어요. 다시 확인해 주세요.';
export const confirmFailed = '계획을 적용하지 못했어요. 다시 시도해 주세요.';
export const confirmNeedsKind = '하루 유형을 먼저 골라 주세요.';
export const confirmSettled = '오늘 계획은 이미 마쳤어요.';

// B: morning confirm choices

/** Today's priorities were already chosen and differ from last night's: she picks one. */
export const confirmFocusChoose = '오늘의 핵심이 이미 있어요. 어느 쪽으로 할지 골라 주세요.';
export const confirmFocusToday = '지금 핵심';
export const confirmFocusKeepToday = '지금 핵심 그대로';
export const confirmFocusUseDraft = '어젯밤 핵심으로';
export const confirmNeedsFocus = '어느 핵심으로 할지 먼저 골라 주세요.';
/** Nothing from last night survived, and today already has priorities: they stay. */
export const confirmFocusKept = '오늘 정해 둔 핵심은 그대로 둬요.';
/** While the morning's state is still loading: open the full review without last night's draft. */
export const confirmOpenFull = '어젯밤 계획 없이 바로 열기';

// E: 에일리 planning previews and results (placeholder wording, 해요체; a copywriter revises later)

export const aiBindLabel = '계획 습관';
export const aiSkipLabel = '계획 건너뛰기';
export const aiSaveDraftLabel = '내일 계획 저장';
export const aiAcceptDraftLabel = '어젯밤 계획 적용';
export const aiUndoDayLabel = '하루 유형 되돌리기';
export const aiRole = (role: 'morning' | 'evening') => role === 'morning' ? planningMorningHabit : planningEveningHabit;
export const aiBindDetail = (role: 'morning' | 'evening', name: string) => `‘${name}’ 습관을 ${aiRole(role)}으로 연결해요.`;
export const aiUnbindTitle = (role: 'morning' | 'evening') => `${aiRole(role)} 연결 해제`;
export const aiUnbindDetail = (name: string) => `‘${name}’ 습관과 기록은 그대로 두고 연결만 풀어요.`;
export const aiFinishEveningTitle = '오늘 저녁 계획 완료';
export const aiFinishHabitDetail = (name: string) => `‘${name}’ 습관을 오늘 완료로 기록해요.`;
export const aiFinishMorningHabitDetail = (name: string) => `‘${name}’ 습관을 오늘 완료로 기록하고 오늘 계획을 마쳐요.`;
export const aiSkipMorningTitle = '오늘 아침 계획 건너뛰기';
export const aiSkipEveningTitle = '오늘 저녁 계획 건너뛰기';
export const aiSkipDetail = (name: string | undefined) => name
  ? `‘${name}’ 습관은 오늘 건너뜀으로 기록해요.` : '오늘 아침 계획을 건너뛰고 Dayframe 방해 금지를 해제해요.';
export const aiDraftTitle = (date: string) => `${date} 계획`;
export const aiDraftKind = (label: string) => `하루 유형 ${label}`;
export const aiDraftCalendarKind = '하루 유형은 달력 그대로';
export const aiDraftPriorities = (titles: readonly string[]) => titles.length ? `핵심 ${titles.join(', ')}` : '핵심 없음';
export const aiDraftNote = '아침에 확인하고 시작할 때 반영돼요.';
export const aiAcceptTitle = (date: string) => `${date} 어젯밤 계획 적용`;
export const aiAcceptDetail = (kind: string | undefined, count: number) =>
  [kind ? `하루 유형 ${kind}` : '', count ? `핵심 ${count}개` : '', '오늘 계획을 마쳐요.'].filter(Boolean).join(' · ');
export const aiUndoDayTitle = '가장 최근 바꾼 내역';
export const aiPlanningStale = '그사이 계획 상태가 바뀌었어요. 다시 확인해 주세요.';
