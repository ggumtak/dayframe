// Reading copy, including accessibility labels and Ailey preview text.
export const plans = '계획';
export const reading = '독서';
export const title = '독서 계획';
export const back = '뒤로';
export const open = '독서 계획 열기';
export const todayOpen = '오늘 독서 기록하기';
export const quietTitle = '읽을 책';
export const quietPage = (n: number) => quietTitle + ' ' + n + '쪽까지';
export const todayPages = '오늘 읽을 쪽수';
export const todayDone = '오늘 분량을 다 읽었어요';
export const todayComplete = (n: number) => '오늘 분량, ' + n + '쪽까지 다 읽었어요';
export const todayReview = '오늘 분량 보기';
export const summaryEmpty = '한 달에 몇 권 읽을지 정해 보세요';
export const startGoal = '독서 목표 정하기';
export const editGoal = '목표 바꾸기';
export const goalName = '독서 목표';
export const target = '한 달 목표 권수';
export const minimum = '하루 최소 쪽수';
export const unitPages = '쪽';
export const save = '저장';
export const cancel = '취소';
export const pausePlan = '목표 잠시 멈추기';
export const pauseConfirm = '책과 기록은 그대로 남고, 할 일 탭의 오늘 읽을 쪽수만 숨겨져요.';
export const stop = '잠시 멈추기';
export const firstMonth = '이번 달은 남은 날짜에 맞춰 가볍게 시작할까요?';
export const minNote = '남은 쪽수가 이보다 적으면 남은 만큼만 읽으면 돼요.';
export const goalError = '두 숫자 모두 1부터 50 사이로 적어 주세요.';
export const today = '오늘';
export const monthGoal = '이번 달 목표';
export const queue = '책 읽을 순서';
export const later = '다음 달부터 읽을 책';
export const history = '독서 기록';
export const noHistory = '아직 독서 기록이 없어요';
export const finished = '완독';
export const paused = '잠시 쉬는 책';
/** Beside the month's name, all books together. */
export const monthPages = (n: number) => '총 ' + n + '쪽 읽음';
export const moreHistory = '이전 기록 더 보기';
export const moreBooks = '책 더 보기';
export const allHistory = '독서 기록 모두 보기';
export const reorder = '순서 바꾸기';
export const reorderDone = '순서 저장';
export const firstBook = '읽을 책을 골라 보세요';
export const noBooks = '책을 추가하면 오늘 읽을 쪽수를 알려 줘요.';
export const complete = '이번 달 목표를 채웠어요';
export const unknown = '쪽수를 몰라도 기록할 수 있어요';
export const unknownHelp = '전체 쪽수를 적기 전까지는 하루 최소 쪽수로 계산해요.';
export const unknownPages = '전체 쪽수 안 적음';
export const missingHelp = '전체 쪽수가 있는 책만 날짜별로 나눴어요. 나머지 책은 읽을 날짜를 비워 뒀어요.';
export const outsidePlan = '이번 달 읽을 순서에 없는 책이에요. 기록은 남지만 오늘 분량에는 포함되지 않아요.';
export const unmeasured = '종이책 전체 쪽수를 적어 두면 오늘 분량에 포함돼요.';
export const split = (n: number) => '이 책을 다 읽고 나면 다른 책에서 ' + n + '쪽 더 읽어요.';
export const status = {
  onTrack: '계획대로 잘 읽고 있어요', caution: '조금 밀렸지만 계속 이어가요', behind: '꽤 밀렸어요. 계획 조정할까요?',
  complete, chooseBook: firstBook, unknownTotal: unknown, confirmFinish: '마지막 쪽까지 읽었어요',
} as const;
export const gentleStart = '오늘부터 가볍게 시작해요';
export const log = '읽은 곳 기록하기';
export const editLog = '그날 독서 기록 수정';
export const progress = '읽은 곳 기록하기';
export const stepFace = (by: number) => (by < 0 ? '−' : '+') + Math.abs(by);
export const stepLabel = (by: number) => Math.abs(by) + '쪽 ' + (by < 0 ? '빼기' : '더하기');
export const stepPage = '지금 읽은 쪽';
export const stepStale = '그사이 기록이 바뀌었어요. 다시 눌러 주세요.';
export const selectBook = '책 바꾸기';
export const wayTitle = '어떻게 기록할까요?';
export const ways = { through: '종이책 지금 몇 쪽', ebook: '전자책 지금 몇 쪽', more: '이번에 읽은 쪽수', percent: '책 전체에서 몇 %' } as const;
export const inputPage = '종이책에서 지금 읽고 있는 쪽';
export const inputMore = '책갈피부터 이번에 읽은 쪽수';
export const inputPercent = '책 전체에서 지금까지 읽은 비율';
export const percentHelp = '종이책 전체 쪽수를 기준으로 가장 가까운 쪽으로 계산해요.';
export const logDate = '읽은 날짜';
export const moreLog = '날짜 바꾸기·기록 삭제';
export const percentRange = '0부터 100 사이 숫자로 적어 주세요.';
export const finish = '완독으로 기록';
export const unfinish = '완독 취소하고 이어 읽기';
export const lastPage = '마지막 쪽이에요. 아래 버튼으로 완독 기록을 남길 수 있어요.';
export const finishCheck = '아직 마지막 쪽이 아니에요. 그래도 완독으로 기록할까요?';
export const fullBook = (n: number) => '마지막 쪽, ' + n + '쪽까지 다 읽었어요';
export const deleteLog = '이날 기록 삭제';
export const deleteCheck = '이날 기록을 삭제할까요? 이후 날짜의 읽은 쪽수도 달라질 수 있어요.';
export const confirmDelete = '기록 삭제';
export const correction = '책갈피가 앞쪽으로 돌아가서 읽은 쪽수가 줄어들어요.';
export const laterLog = '이후 날짜의 책갈피는 그대로 두고, 날짜별 읽은 쪽수만 바뀌어요.';
export const logError = '적은 쪽수와 날짜를 다시 확인해 주세요.';
export const addBook = '책 추가';
export const editBook = '책 정보 수정';
export const manage = '책 관리';
export const bookTitle = '책 제목';
export const author = '지은이';
export const publisher = '출판사';
export const total = '종이책 전체 쪽수';
export const optional = '비워도 돼요';
// E-book pages: what the e-reader shows, beside the original (paper) page.
export const ebookTotal = '전자책 전체 쪽수';
export const ebookTotalHelp = '전자책으로도 읽는다면 적어 두세요. 전자책 쪽수를 적으면 종이책 쪽수로 바꿔 기록해요.';
export const ebookTotalError = '전자책 전체 쪽수는 1부터 100,000 사이로 적어 주세요.';
export const ebookInput = '전자책에 보이는 쪽';
export const ebookTotalShort = '전자책 전체 쪽수';
export const fillTotal = '전체 쪽수 적으러 가기';
export const ebookSetup = '전자책 전체 쪽수를 한 번만 적어 두면 다음부터 기억해요.';
export const ebookUnknown = '전자책 쪽수를 계산하려면 종이책 전체 쪽수가 먼저 필요해요.';
export const ebookConverted = (n: number) => '종이책으로 ' + n + '쪽이에요';
export const ebookAt = (page: number, total: number) => '전자책 ' + total + '쪽 중 ' + page + '쪽';
export const ebookOver = (total: number) => '전자책 전체 쪽수가 ' + total + '쪽이에요. 그 안에서 적어 주세요.';
export const ebookRange = (min: number, max: number) => '전자책 쪽수는 ' + min + '쪽부터 ' + max + '쪽 사이로 적어 주세요.';
export const manualHelp = '잘 모르면 비워 둬도 돼요. 나중에 적을 수 있어요.';
export const initial = '추가 전에 이미 읽은 쪽수';
export const startDay = '읽기 시작한 날';
export const initialHelp = '이 쪽수는 오늘 읽은 분량에 포함되지 않아요.';
export const initialError = '읽기 시작한 날은 이후 기록보다 늦을 수 없고, 이미 읽은 쪽수는 이후 기록을 넘을 수 없어요.';
export const extraFields = '출판 정보·시작 기록';
export const findBook = '책 찾기';
export const findCost = 'AI가 온라인 서점에서 책을 찾아봐요. 직접 저장한 AI 연결 키로 한 번 찾을 때마다 100~200원 정도 들어요.';
export const findBusy = '교보문고·알라딘·YES24에서 찾고 있어요. 10~30초쯤 걸려요.';
export const pickEdition = '어떤 책인가요?';
export const storeNames = { kyobo: '교보문고', aladin: '알라딘', yes24: 'YES24' } as const;
export const findUsage = (usage: string) => '이번 검색 · ' + usage;
export const findCached = '방금 찾은 결과 · 추가 비용 없음';
export const notHere = '여기 없는 책 직접 적기';
export const foundAt = (store: string) => store + '에서 찾은 쪽수예요. 가지고 있는 책과 다르면 고쳐 주세요.';
export const openStore = '서점에서 보기';
export const pagesMissing = '쪽수를 확인하지 못했어요. 직접 적거나 비워 두세요.';
export const findNone = '맞는 책을 찾지 못했어요. 제목을 조금 바꿔서 다시 찾거나 직접 적어 주세요.';
export const aiSettings = '에일리 설정';
export const findErrors = {
  offline: '인터넷에 연결되어 있지 않아요. 연결한 뒤 다시 시도하거나 직접 입력해 주세요.',
  timeout: '찾는 데 시간이 오래 걸렸어요. 다시 시도하거나 직접 입력해 주세요.',
  no_key: 'AI 연결 키가 필요해요. 에일리 설정에서 키를 저장하거나 책 정보를 직접 입력해 주세요.',
  bad_key: '저장된 AI 연결 키가 맞지 않아요. 에일리 설정에서 다시 확인해 주세요.',
  no_credit: 'AI 사용 잔액이 부족해요. 키를 발급한 Anthropic 사이트에서 충전하거나 책 정보를 직접 입력해 주세요.',
  server: '지금은 검색이 어려워요. 잠시 뒤 다시 시도하거나 직접 입력해 주세요.',
  web_search_disabled: '웹 검색이 꺼져 있어요. 키를 발급한 Anthropic 사이트의 Settings → Capabilities에서 켜 주세요.',
  default: '책 정보를 찾지 못했어요. 직접 입력하거나 쪽수 없이도 추가할 수 있어요.',
};
export const lookupBusy = '이 책의 출판본을 찾고 있어요';
export const searchEditions = '출판본 고르기';
export const otherEditions = '다른 출판본 보기';
export const nextEditions = '출판본 더 보기';
export const catalog = '오픈 라이브러리';
export const editionLanguage = (language: string | null) => language === 'kor' ? '한국어' : language;
export const isbnError = 'ISBN을 다시 확인하거나 비워 두세요.';
export const titleError = '책 제목을 적어 주세요.';
export const pagesError = '종이책 전체 쪽수는 1부터 100,000 사이로 적어 주세요.';
export const smallerTotal = '종이책 전체 쪽수가 이미 읽은 쪽보다 작아요. 기록을 먼저 확인해 주세요.';
export const lookupErrors = {
  invalid: '제목이나 ISBN을 확인해 주세요.', notFound: '맞는 출판본을 찾지 못했어요. 직접 입력하거나 비워 둬도 돼요.',
  unavailable: '지금은 찾을 수 없어요. 쪽수 없이도 책을 추가할 수 있어요.',
  timeout: '응답이 늦어지고 있어요. 직접 입력하거나 나중에 다시 찾아보세요.',
  limited: '잠시 뒤 다시 찾아보세요. 책은 지금 추가해도 돼요.', cancelled: '',
};
export const pause = '이 책 잠시 쉬기';
export const resume = '이 책 이어서 읽기';
export const reread = '처음부터 다시 읽기';
export const remove = '목록에서 빼기';
export const removeCheck = '이 책을 계획과 기록에서 뺄까요? 완독 권수가 달라질 수 있어요.';
export const retry = '다시 시도';
export const loading = '독서 기록을 열고 있어요';
export const protectedTitle = '독서 기록을 그대로 지키고 있어요';
export const retryQueued = '다음에 동기화할 때 독서 기록을 다시 확인해요';
export const tooLarge = '독서 기록이 너무 커서 지금 앱 버전에서는 열지 못해요. 원래 기록은 그대로 두고 있어요.';
export const protectedDetail = '다른 앱 버전에서 저장된 기록이 있거나, 여러 기록을 한 번에 합치기 어려워요. 다른 기기에서 기록을 확인한 뒤 다시 시도해 주세요.';
export const loadError = '독서 기록을 열지 못했어요. 저장해 둔 기록은 그대로 있어요.';
export const stale = '그사이 기록이 바뀌었어요. 창을 닫고 최신 기록을 확인해 주세요.';
export const saveError = '저장하지 못했어요. 적은 내용과 기록을 확인해 주세요.';
export const limitError = '저장할 수 있는 한도를 넘었어요. 기존 기록은 그대로 남아 있어요.';
export const review = '서로 다른 기록 확인';
export const keep = '이 기록 남기기';
export const compare = '두 기기에 서로 다른 기록이 저장돼 있어요. 남길 기록을 골라 주세요.';
export const conflictInvalid = '현재 책갈피와 맞지 않아요. 날짜나 전체 쪽수를 먼저 확인해 주세요.';
export const current = '지금 쓰는 기록';
export const alternative = '다른 기록';
export const none = '없음';
export const conflictNames: Record<string, string> = {
  target, minimum, order: queue, edition: editBook, start: startDay, shelf: manage, finishedOn: finished,
};
export const shelves = { paused, active: '읽는 중', removed: '목록에서 빠짐' };
export const marks = (n: number) => n + '쪽';
export const amount = (n: number, total: number) => total + '쪽 중 ' + n + '쪽';
/** For the one-line strip on Today, where the progress bar explains the pair. */
export const amountShort = (n: number, total: number) => n + '/' + total + '쪽';
export const quota = (n: number, total: number) => n + ' / ' + total + '권';
export const pageTo = (n: number) => n + '쪽까지 읽기';
export const toGo = (n: number) => n + '쪽 남았어요';
export const bookCount = (n: number) => n + '권';
export const unchosen = (n: number) => '이번 달 목표 중 ' + n + '권 아직 안 골랐어요';
export const month = (day: string) => Number(day.slice(5, 7)) + '월';
export const date = (day: string) => month(day) + ' ' + Number(day.slice(8, 10)) + '일';
export const remainingDays = (n: number) => '오늘 포함 ' + n + '일 남음';
export const monthProgress = (n: number, target: number) => '이번 달 ' + target + '권 중 ' + n + '권';
export const goalChoice = (n: number, later: number) => '이번 달 ' + n + '권, 다음 달부터 ' + later + '권';
export const fullChoice = (n: number) => '이번 달도 그대로 ' + n + '권';
export const scheduled = (n: number) => '다음 달 목표는 ' + n + '권이에요.';
export const goalHint = (n: number) => '매달 ' + n + '권';
export const capped = (required: number, cap: number) => '원래 하루 ' + required + '쪽이 필요하지만, 오늘은 ' + cap + '쪽만 읽으면 돼요.';
export const bookmark = (n: number) => '책갈피 ' + n + '쪽';
export const converted = (n: number) => '책갈피가 ' + n + '쪽으로 바뀌어요';
export const bounds = (min: number, max: number) => min + '쪽부터 ' + max + '쪽 사이로 적어 주세요.';
export const logDelta = (n: number, end: number) => n + '쪽 읽고 ' + end + '쪽까지 갔어요';
export const todayCompleteEbook = (n: number) => '오늘 전자책 ' + n + '쪽까지 마쳤어요';
export const fullBookEbook = (n: number) => '전자책 ' + n + '쪽, 끝까지 읽었어요';
export const todayRange = (from: number, to: number) => '지금 ' + from + '쪽, 오늘은 ' + to + '쪽까지예요';
export const aiMove = (from: number, to: number) => '책갈피를 ' + from + '쪽에서 ' + to + '쪽으로 옮겨요';
export const todayDoneShort = '오늘 분량 완료';
export const up = (name: string) => name + ' 위로 옮기기';
export const down = (name: string) => name + ' 아래로 옮기기';
export const manageBook = (name: string) => name + ' 관리하기';
export const finishToast = (name: string) => '『' + name + '』 완독했어요';
export const monthToast = (name: string, n: number) => '『' + name + '』 완독하고, 이번 달 목표 ' + n + '권도 채웠어요';
export const recordLabel = (name: string, day: string) => name + ', ' + date(day) + ' 기록 수정';
export const bookLine = (name: string, total: number | null) => name + ' · ' + (total ? marks(total) : unknownPages);
export const guideLocation = '성장 → 계획';
export const guideDescription = '매달 몇 권 읽을지, 하루에 적어도 몇 쪽 읽을지 정해 둘 수 있어요. 책을 추가하고 종이책 몇 쪽, 전자책 몇 쪽, 이번에 읽은 쪽수, 전체 몇 % 중 편한 방법으로 어디까지 읽었는지 기록해요. 전자책으로 기록하면 종이책 기준으로 바꿔 줘요. 에일리에게 물어볼 때는 자료 → 독서를 첨부해 주세요.';
export const guideSearch = '독서 책 읽기 쪽수 페이지 완독 독서량 독서 목표 책갈피 전자책 이북 리더기';

export const readingLabels = {
  set_reading_goal: goalName, add_reading_book: addBook, log_reading: log, update_reading_book: manage,
  remove_reading_book: '독서에서 책 빼기',
};
export const removeUndo = '이 책과 읽은 기록이 독서와 이번 달 집계에서 빠지고, 바로 실행 취소로 되돌릴 수 있어요.';
export const removeUndoFailed = '그 뒤에 내용이 다시 바뀌어 되돌리지 못했어요.';
export const reopenDetail = '완독을 취소하고 읽는 중인 책으로 되돌려요.';
export const readingSaved = '독서 기록에 저장했어요';
export const selectReadingOnly = '같은 답변에 있는 독서 제안만 골라 주세요. 책마다 한 번에 하나씩만 바꿀 수 있어요.';
export const refreshReading = '독서 기록이 바뀌었거나 저장하지 못했어요. 대화에 독서 자료를 다시 첨부해 주세요.';
export const aiMinimum = (n: number) => '하루에 적어도 ' + n + '쪽';
export const aiEbookCount = (n: number) => ebookTotal + ' ' + marks(n);
export const ebookToPaper = (page: number, total: number, through: number) =>
  '전자책 ' + total + '쪽 중 ' + page + '쪽, 종이책으로 ' + through + '쪽이에요';
export const aiOrder = (names: string[]) => queue + ' · ' + names.join(' → ');
export const aiCount = (n: number) => total + ' ' + marks(n);
// A total can only be transcribed from one explicitly labelled number in
// this request. A bare bookmark or a number in the attachment never qualifies.
export const explicitTotal = /(?:총|전체(?:\s*쪽수)?|\btotal)\s*[:：]?\s*([1-9]\d{0,5})\s*(?:쪽|페이지|pages?\b)(?!\s*(?:까지|더|읽|read\b|more\b))/gi;
// The e-book total needs its own words (이북 총 200쪽, 이북 200쪽 중에 40쪽, 이북이 200쪽짜리, 200쪽짜리 전자책). It never counts as the paper total.
const ebookWord = '(?:이북|전자책|리더기|e-?book)', number = '([1-9]\\d{0,5})(?!\\d)', unit = '\\s*(?:쪽|페이지|pages?\\b)';
const gap = '(?:(?!종이|원래|원본|실물|책은)[^\\d\\n]){0,16}?', josa = '\\s*(?:는|은|이|가)?\\s*[:：]?\\s*';
const notBookmark = '(?!\\s*(?:쪽|페이지|pages?)?\\s*(?:까지|더|읽|read\\b|more\\b))';
export const explicitEbookTotal = new RegExp([
  ebookWord + gap + '(?:총|전체|\\btotal)' + josa + number + unit + notBookmark,
  ebookWord + gap + '전체\\s*(?:쪽수|페이지)' + josa + number + '(?:' + unit + ')?' + notBookmark,
  ebookWord + gap + number + unit + '\\s*짜리',
  ebookWord + gap + number + unit + '\\s*(?:중|가운데)(?:에서?)?(?=[\\s,\\d])(?=[^\\d\\n]{0,10}\\d)',
  number + unit + '\\s*짜리\\s*' + ebookWord,
].join('|'), 'gi');
/** 이북 말고, 이북이 아니라: about the paper book after all. */
export const notEbook = new RegExp(ebookWord + '\\s*[은는이가]?\\s*(?:말고|아니|빼고|대신|없)', 'gi');
export const mentionsEbook = new RegExp(ebookWord, 'i');
const paperWord = '(?:종이|원래|원본|실물|(?:^|[^자])책[은이])';
// Read around a total that names neither book, in a request that also speaks of an e-book.
export const paperBefore = new RegExp(paperWord + '(?:(?!' + ebookWord + ')[^\\d\\n]){0,16}$', 'i');
export const paperAfter = /^\s*(?:짜리)?\s*종이/;
/** 이북 40쪽까지 읽었어. 총 200쪽이야: an e-book named shortly before, and no other book since. */
export const ebookBefore = new RegExp(ebookWord + '(?:(?!종이|원래|원본|실물|책)[\\s\\S]){0,40}$', 'i');
export const readingInstructions =
  '- 독서 plans are separate from 성장 practice, tasks and habits. Use only explicitly attached 자료 → 독서 for reading changes. Never turn a plan into a habit or task. If missing, ask to attach it. Use open_screen reading for manual entry, conflicts, catalogue lookup or ambiguous books. Never guess an edition or page count. Use the supplied pace as-is.\n'
  + '- Submit only reading actions together, one change per book and one goal. Propose changes only when requested. set_reading_goal target_id reading-plan: reading_target (monthly books 1–50), reading_minimum (daily pages 1–50), or ordered_ids (all shown active book IDs in desired order, comma-separated, only for a complete list). For a new partial month use reading_first=prorated unless full requested. Use the app preview for exact counts.\n'
  + '- add_reading_book target_id reading-plan: title and optional reading_author. update_reading_book: use a shown book target_id and reading_shelf active or paused. Either can include reading_total only when the owner explicitly supplied that exact total (e.g. 총 320쪽) in this request for one book. Otherwise omit it.\n'
  + '- finished lists the newest finished books. To take back a 완독, update_reading_book with that target_id and reading_shelf active only. remove_reading_book: target_id of any shown book, no params, only when the owner asks to remove it from 독서.\n'
  + '- log_reading: use a shown active book target_id and date YYYY-MM-DD (logical today unless specified). reading_mode through (the paper page reached, on screen ' + ways.through + '), more (pages read since the last record, ' + ways.more + '), or percent (known totals only, ' + ways.percent + ') with reading_value numeric. Only explicit 완독 permits reading_finish=true, with or without a bookmark. Do not infer a finish from the last page.\n'
  + '- E-book pages (전자책, 이북, on screen ' + ways.ebook + '): a bookmark is always an original paper page. When the owner names a page on the e-reader, use log_reading reading_mode ebook with that exact page as reading_value. The app converts it and the preview shows both. Never convert yourself. It needs totalPages and an e-book total: ebookTotalPages, or reading_ebook_total in the same action when the owner stated it in this request (e.g. 이북 총 200쪽). reading_ebook_total also works on add_reading_book and update_reading_book. Ask if either total is missing or if it is unclear whether a page is paper or e-book.\n';
