// Reading copy, including accessibility labels and Ailey preview text.
export const plans = '계획';
export const reading = '독서';
export const title = '독서 계획';
export const back = '뒤로';
export const open = '독서 계획 열기';
export const todayOpen = '오늘 독서 기록하기';
export const todayPages = '오늘 읽을 분량';
export const todayDone = '오늘 분량을 다 읽었어요';
export const todayComplete = '오늘 분량 완료';
export const todayReview = '오늘 분량 확인';
export const summaryEmpty = '매달 몇 권 읽을지 정해 보세요';
export const startGoal = '독서 목표 정하기';
export const editGoal = '목표 수정';
export const goalName = '독서 목표';
export const target = '한 달에 읽을 책';
export const minimum = '하루 최소 쪽수';
export const unitPages = '쪽';
export const save = '저장';
export const cancel = '취소';
export const pausePlan = '목표 잠시 멈추기';
export const pauseConfirm = '책과 기록은 그대로 두고 할 일에서 오늘 읽을 분량만 숨겨요.';
export const stop = '잠시 멈추기';
export const firstMonth = '이번 달은 남은 날에 맞춰 가볍게 시작할까요?';
export const minNote = '남은 쪽수가 더 적으면 남은 만큼만 안내해요.';
export const goalError = '한 달 목표와 하루 최소 쪽수는 1부터 50까지 정할 수 있어요.';
export const today = '오늘';
export const monthGoal = '이번 달 목표';
export const queue = '읽을 순서';
export const later = '그다음에 읽을 책';
export const history = '독서 기록';
export const noHistory = '아직 남긴 기록이 없어요.';
export const finished = '완독';
export const paused = '잠시 쉬는 책';
export const moreHistory = '이전 기록 더 보기';
export const moreBooks = '책 더 보기';
export const allHistory = '기록 전체 보기';
export const reorder = '순서 바꾸기';
export const reorderDone = '순서 저장';
export const firstBook = '읽을 책을 골라 보세요';
export const noBooks = '책을 추가하면 오늘 읽을 분량을 알려 드려요.';
export const complete = '이번 달 목표를 이뤘어요';
export const unknown = '쪽수를 몰라도 기록할 수 있어요';
export const unknownHelp = '전체 쪽수를 입력하기 전까지는 하루 최소 쪽수로 안내해요.';
export const unknownPages = '쪽수 미입력';
export const missingHelp = '쪽수가 있는 책만 나눴어요. 나머지 책 읽을 날은 남겨 뒀어요.';
export const outsidePlan = '이번 달 읽을 순서에 없는 책이에요. 기록은 남지만 오늘 분량에는 반영되지 않아요.';
export const unmeasured = '이 책의 전체 쪽수를 입력하면 오늘 분량에 함께 반영돼요.';
export const split = (n: number) => '이 책을 다 읽은 뒤 다른 책에서 ' + marks(n) + ' 더 읽으면 돼요.';
export const status = {
  onTrack: '좋은 흐름이에요', caution: '조금씩 이어 가요', behind: '분량을 다시 맞춰 볼까요?',
  complete, chooseBook: firstBook, unknownTotal: unknown, confirmFinish: '마지막 쪽에 닿았어요',
} as const;
export const gentleStart = '오늘부터 가볍게 시작해요';
export const replan = '계획 조정';
export const log = '읽은 분량 기록';
export const editLog = '독서 기록 수정';
export const progress = '읽은 만큼 기록하기';
export const selectBook = '책 바꾸기';
export const through = '쪽까지';
export const more = '쪽 더';
export const percent = '퍼센트';
export const inputPage = '읽은 쪽';
export const inputMore = '더 읽은 쪽수';
export const inputPercent = '읽은 비율';
export const percentHelp = '전체 쪽수를 기준으로 가장 가까운 쪽수로 계산해요.';
export const logDate = '읽은 날';
export const moreLog = '날짜와 기록 수정';
export const percentRange = '0부터 100 사이로 입력해 주세요.';
export const finish = '완독으로 기록';
export const unfinish = '읽는 중으로 되돌리기';
export const lastPage = '마지막 쪽이에요. 완독으로 기록할까요?';
export const finishCheck = '아직 마지막 쪽이 아니에요. 완독으로 기록할까요?';
export const fullBook = '이 책의 마지막 쪽까지';
export const deleteLog = '이날 기록 지우기';
export const deleteCheck = '이날 기록을 지울까요? 이후 기록의 읽은 쪽수도 달라져요.';
export const confirmDelete = '기록 지우기';
export const correction = '책갈피를 이전 쪽으로 옮겨 읽은 쪽수가 줄어들어요.';
export const laterLog = '이후 책갈피는 그대로 두고 날짜별 읽은 쪽수만 바꿔요.';
export const logError = '읽은 쪽과 날짜를 확인해 주세요.';
export const addBook = '책 추가';
export const editBook = '책 정보 수정';
export const manage = '책 관리';
export const bookTitle = '책 제목';
export const author = '지은이';
export const publisher = '출판사';
export const total = '전체 쪽수';
export const optional = '선택';
// E-book pages. Placeholders until Neon writes them.
export const formats = { paper: '종이책', ebook: '전자책' } as const;
export const ebookTotal = '전자책 전체 쪽수';
export const ebookTotalHelp = '전자책으로도 읽으면 적어 주세요. 읽은 쪽을 종이책 쪽수로 바꿔 드려요.';
export const ebookTotalError = '전자책 전체 쪽수는 1부터 100,000까지 입력해 주세요.';
export const ebookInput = '전자책에서 읽은 쪽';
export const ebookStart = '전자책으로 기록';
export const ebookSetup = '리더기에 나오는 전체 쪽수를 한 번만 적으면 돼요.';
export const ebookUnknown = '종이책 전체 쪽수를 알아야 전자책 쪽수를 바꿀 수 있어요. 책 정보에 먼저 적어 주세요.';
export const ebookConverted = (n: number) => '종이책으로는 ' + n + '쪽이에요.';
export const ebookAt = (page: number, total: number) => '전자책 ' + page + '/' + total + '쪽';
export const ebookOver = (total: number) => '전자책 전체 쪽수는 ' + total + '쪽이에요. 그 안에서 입력해 주세요.';
export const ebookRange = (min: number, max: number) => '전자책 쪽수로 ' + min + '쪽부터 ' + max + '쪽 사이로 입력해 주세요.';
export const manualHelp = '모르면 비워 둬도 돼요. 나중에 입력할 수 있어요.';
export const initial = '이미 읽은 쪽';
export const startDay = '읽기 시작한 날';
export const initialHelp = '이미 읽은 쪽은 오늘 읽은 분량에 포함하지 않아요.';
export const initialError = '읽기 시작한 날과 이미 읽은 쪽이 이후 기록보다 앞서야 해요.';
export const extraFields = '판본과 시작 정보';
export const findBook = '책 찾기';
export const findCost = 'AI가 서점에서 찾아요. 내 Anthropic 키로 한 번에 약 100~200원 들어요.';
export const findBusy = '교보문고·알라딘·YES24에서 찾고 있어요. 10~30초 정도 걸려요.';
export const pickEdition = '어느 책인가요?';
export const storeNames = { kyobo: '교보문고', aladin: '알라딘', yes24: 'YES24' } as const;
export const findUsage = (usage: string) => '이번 검색 · ' + usage;
export const findCached = '방금 찾은 결과 · 추가 비용 없음';
export const notHere = '직접 입력하기';
export const foundAt = (store: string) => store + '에서 확인한 쪽수예요. 내 책과 다르면 고쳐 주세요.';
export const openStore = '서점에서 보기';
export const pagesMissing = '쪽수는 확인하지 못했어요. 직접 입력하거나 비워 둬도 돼요.';
export const findNone = '맞는 책을 찾지 못했어요. 제목을 조금 바꾸거나 직접 입력해 주세요.';
export const aiSettings = 'AI 비서 설정';
export const findErrors = {
  offline: '인터넷에 연결되어 있지 않아요. 연결한 뒤 다시 시도하거나 직접 입력해 주세요.',
  timeout: '찾는 데 시간이 오래 걸렸어요. 다시 시도하거나 직접 입력해 주세요.',
  no_key: 'Anthropic 키가 필요해요. AI 비서 설정에서 저장하거나 직접 입력해 주세요.',
  bad_key: '저장된 Anthropic 키가 맞지 않아요. AI 비서 설정에서 다시 확인해 주세요.',
  no_credit: '크레딧이 부족해요. Anthropic 콘솔에서 충전하거나 직접 입력해 주세요.',
  server: '지금은 검색이 어려워요. 잠시 뒤 다시 시도하거나 직접 입력해 주세요.',
  web_search_disabled: '웹 검색이 꺼져 있어요. Anthropic 콘솔의 Settings → Capabilities에서 켜 주세요.',
  default: '책 정보를 찾지 못했어요. 직접 입력하거나 쪽수 없이도 추가할 수 있어요.',
};
export const lookupBusy = '판본을 찾고 있어요';
export const searchEditions = '판본 선택';
export const otherEditions = '다른 판본';
export const nextEditions = '다음 판본 보기';
export const catalog = '오픈 라이브러리';
export const editionLanguage = (language: string | null) => language === 'kor' ? '한국어' : language;
export const isbnError = 'ISBN을 확인하거나 비워 주세요.';
export const titleError = '책 제목을 입력해 주세요.';
export const pagesError = '전체 쪽수는 1부터 100,000까지 입력해 주세요.';
export const smallerTotal = '전체 쪽수가 지금까지 읽은 쪽보다 적어요. 기록을 먼저 확인해 주세요.';
export const lookupErrors = {
  invalid: '제목이나 ISBN을 확인해 주세요.', notFound: '맞는 판본을 찾지 못했어요. 직접 입력하거나 비워 둬도 돼요.',
  unavailable: '지금은 찾을 수 없어요. 쪽수 없이도 책을 추가할 수 있어요.',
  timeout: '응답이 늦어지고 있어요. 직접 입력하거나 나중에 다시 찾아보세요.',
  limited: '잠시 뒤 다시 찾아보세요. 책은 지금 추가해도 돼요.', cancelled: '',
};
export const pause = '잠시 쉬기';
export const resume = '다시 읽기';
export const reread = '한 번 더 읽기';
export const remove = '책 빼기';
export const removeCheck = '이 책을 계획과 기록에서 뺄까요? 완독 권수도 달라질 수 있어요.';
export const retry = '다시 시도';
export const loading = '독서 기록을 불러오고 있어요';
export const protectedTitle = '독서 기록을 보호하고 있어요';
export const retryQueued = '다음 동기화 때 기록을 다시 확인해요.';
export const tooLarge = '이 버전에서 열기에는 기록이 너무 커요. 원본은 그대로 보관하고 있어요.';
export const protectedDetail = '다른 버전이거나 한 번에 합치기 어려운 기록이 있어요. 다른 기기에서 기록을 확인한 뒤 다시 시도해 주세요.';
export const loadError = '독서 기록을 열지 못했어요. 저장된 내용은 그대로예요.';
export const stale = '기록이 바뀌었어요. 닫고 최신 기록을 확인해 주세요.';
export const saveError = '저장하지 못했어요. 입력한 내용과 기록을 확인해 주세요.';
export const limitError = '저장할 수 있는 한도를 넘었어요. 기존 기록은 그대로예요.';
export const review = '두 기록 확인';
export const keep = '이 기록 사용';
export const compare = '두 기기에 서로 다른 내용이 있어요. 남길 기록을 선택해 주세요.';
export const conflictInvalid = '현재 책갈피와 맞지 않아요. 날짜나 전체 쪽수를 먼저 확인해 주세요.';
export const current = '현재';
export const alternative = '다른 기록';
export const none = '없음';
export const conflictNames: Record<string, string> = {
  target, minimum, order: queue, edition: editBook, start: startDay, shelf: manage, finishedOn: finished,
};
export const shelves = { paused: pause, active: '읽는 중', removed: '목록에서 제외' };
export const marks = (n: number) => n + '쪽';
export const amount = (n: number, total: number) => n + '/' + total + '쪽';
export const quota = (n: number, total: number) => n + ' / ' + total + '권';
export const pageTo = (n: number) => n + '쪽까지';
export const toGo = (n: number) => n + '쪽 남음';
export const bookCount = (n: number) => n + '권';
export const unchosen = (n: number) => '아직 고르지 않은 책 ' + n + '권';
export const month = (day: string) => Number(day.slice(5, 7)) + '월';
export const date = (day: string) => month(day) + ' ' + Number(day.slice(8, 10)) + '일';
export const remainingDays = (n: number) => '오늘 포함 ' + n + '일';
export const monthProgress = (n: number, target: number) => '이번 달 ' + quota(n, target);
export const goalChoice = (n: number, later: number) => '이번 달 ' + n + '권 · 다음 달부터 ' + later + '권';
export const fullChoice = (n: number) => '이번 달도 ' + n + '권으로 시작';
export const scheduled = (n: number) => '다음 달 목표는 ' + n + '권이에요.';
export const goalHint = (n: number) => '매달 ' + n + '권';
export const capped = (required: number, cap: number) =>
  '하루 ' + required + '쪽 분량이지만, 오늘은 ' + cap + '쪽까지만 안내해요.';
export const bookmark = (n: number) => '지금 ' + n + '쪽';
export const converted = (n: number) => '책갈피 ' + n + '쪽';
export const bounds = (min: number, max: number) => min + '쪽부터 ' + max + '쪽 사이로 입력해 주세요.';
export const logDelta = (n: number, end: number) => n + '쪽 읽음 · ' + end + '쪽까지';
export const span = (from: number, to: number) => from + ' → ' + to + '쪽';
export const up = (name: string) => name + ' 위로';
export const down = (name: string) => name + ' 아래로';
export const manageBook = (name: string) => name + ' 관리';
export const finishToast = (name: string) => '『' + name + '』 마지막 장까지 다 읽었어요.';
export const monthToast = (name: string, n: number) => '『' + name + '』 완독 · 이번 달 ' + n + '권 목표를 이뤘어요.';
export const recordLabel = (name: string, day: string) => name + ' ' + date(day) + ' 기록 수정';
export const bookLine = (name: string, total: number | null) => name + ' · ' + (total ? marks(total) : unknownPages);
export const guideLocation = '성장 → 계획';
export const guideDescription = '매달 읽을 권수와 하루 최소 쪽수를 정해요. 책을 추가하고 할 일에서 오늘 읽은 분량을 기록해요. 전자책 쪽수로 적으면 종이책 쪽수로 바꿔 줘요. 비서에게는 자료 → 독서를 첨부해요.';
export const guideSearch = '독서 책 읽기 쪽수 페이지 완독 독서량 독서 목표 책갈피 전자책 이북 리더기';

export const readingLabels = {
  set_reading_goal: goalName, add_reading_book: addBook, log_reading: log, update_reading_book: manage,
};
export const readingSaved = '독서 기록에 저장했어요.';
export const selectReadingOnly = '같은 제안의 독서 항목만 선택해 주세요. 한 책은 한 번에 한 가지만 바꿀 수 있어요.';
export const refreshReading = '기록이 바뀌었거나 저장하지 못했어요. 독서 자료를 새로 첨부해 주세요.';
export const aiMinimum = (n: number) => '하루 최소 ' + marks(n);
export const aiEbookCount = (n: number) => ebookTotal + ' ' + marks(n);
export const ebookToPaper = (page: number, total: number, through: number) => ebookAt(page, total) + ' → ' + formats.paper + ' ' + marks(through);
export const aiOrder = (names: string[]) => queue + ' · ' + names.join(' → ');
export const aiCount = (n: number) => total + ' ' + marks(n);
// A total can only be transcribed from one explicitly labelled number in
// this request. A bare bookmark or a number in the attachment never qualifies.
export const explicitTotal = /(?:총|전체(?:\s*쪽수)?|\btotal)\s*[:：]?\s*([1-9]\d{0,5})\s*(?:쪽|페이지|pages?\b)(?!\s*(?:까지|더|읽|read\b|more\b))/gi;
// The e-book total needs its own words (이북 총 200쪽, 이북이 200쪽짜리, 200쪽짜리 전자책). It never counts as the paper total.
const ebookWord = '(?:이북|전자책|리더기|e-?book)', number = '([1-9]\\d{0,5})(?!\\d)', unit = '\\s*(?:쪽|페이지|pages?\\b)';
const gap = '(?:(?!종이|원래|원본|실물|책은)[^\\d\\n]){0,16}?', josa = '\\s*(?:는|은|이|가)?\\s*[:：]?\\s*';
const notBookmark = '(?!\\s*(?:쪽|페이지|pages?)?\\s*(?:까지|더|읽|read\\b|more\\b))';
export const explicitEbookTotal = new RegExp([
  ebookWord + gap + '(?:총|전체|\\btotal)' + josa + number + unit + notBookmark,
  ebookWord + gap + '전체\\s*(?:쪽수|페이지)' + josa + number + '(?:' + unit + ')?' + notBookmark,
  ebookWord + gap + number + unit + '\\s*짜리',
  number + unit + '\\s*짜리\\s*' + ebookWord,
].join('|'), 'gi');
export const readingInstructions =
  '- 독서 plans are separate from 성장 practice, tasks and habits. Use only explicitly attached 자료 → 독서 for reading changes. Never turn a plan into a habit or task. If missing, ask to attach it. Use open_screen reading for manual entry, conflicts, catalogue lookup or ambiguous books. Never guess an edition or page count. Use the supplied pace as-is.\n'
  + '- Submit only reading actions together, one change per book and one goal. Propose changes only when requested. set_reading_goal target_id reading-plan: reading_target (monthly books 1–50), reading_minimum (daily pages 1–50), or ordered_ids (all shown active book IDs in desired order, comma-separated, only for a complete list). For a new partial month use reading_first=prorated unless full requested. Use the app preview for exact counts.\n'
  + '- add_reading_book target_id reading-plan: title and optional reading_author. update_reading_book: use a shown book target_id and reading_shelf active or paused. Either can include reading_total only when the owner explicitly supplied that exact total (e.g. 총 320쪽) in this request for one book. Otherwise omit it.\n'
  + '- log_reading: use a shown active book target_id and date YYYY-MM-DD (logical today unless specified). reading_mode through (쪽까지), more (쪽 더), or percent (known totals only) with reading_value numeric. Only explicit 완독 permits reading_finish=true, with or without a bookmark. Do not infer a finish from the last page.\n'
  + '- E-book pages (전자책, 이북): a bookmark is always an original paper page. When the owner names a page on the e-reader, use log_reading reading_mode ebook with that exact page as reading_value. The app converts it and the preview shows both. Never convert yourself. It needs totalPages and an e-book total: ebookTotalPages, or reading_ebook_total in the same action when the owner stated it in this request (e.g. 이북 총 200쪽). reading_ebook_total also works on add_reading_book and update_reading_book. Ask if either total is missing or if it is unclear whether a page is paper or e-book.\n';
