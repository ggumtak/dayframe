import { runCopy } from '../taskRun/copy.ts';
import type { IconName } from '@/components/ui';
import { ARCHIVE as SKIN_ARCHIVE, SKIN_DESCRIPTION, SKIN_KEYWORDS, SKIN_LABEL, SKIN_LOCATION } from '../skin/copy.ts';
import { SECTION_LABELS } from '../diary/sections.ts';
import * as reading from '../reading/copy.ts';
import * as noteCopy from '../notes/copy.ts';
import * as recordsCopy from '../records/copy.ts';
import * as resolution from '../insights/copy.ts';
import { availableScreens, SETTINGS_DOMAINS, SETTINGS_ENTRIES } from '../settings/settingsIndex.ts';
import { fitTabs, hiddenTabs, TAB_ICONS, TAB_LABELS, type TabBarConfig, type TabName, visibleTabs } from '../settings/tabBar.ts';
import { AI_ROUTES } from './routes.ts';
import { planningFormerly, planningGuide, planningLocation, planningTitle } from '../planning/copy.ts';
import { programGuide } from '../workout/program/copy.ts';

export interface ScreenOrigin {
  screen: string;
  view?: string;
  date?: string;
  listId?: string;
  filterId?: string;
  /** Ordered rows are distinct from the explicit selection, even when just one item is shown. */
  taskRows?: string[];
  habitRows?: string[];
  taskIds?: string[];
  habitIds?: string[];
}

export interface GuideEntry {
  id: string;
  title: string;
  icon: IconName;
  location: string;
  description: string;
  route: string;
  search?: string;
  /** The names it had before, which still lead here like its title. */
  formerly?: readonly string[];
}

const guides: Record<TabName, string> = {
  index: '위쪽 날짜를 누르면 원하는 날을 고를 수 있어요. ‘시간표’ 버튼을 누르면 시간표를 볼 수 있어요. 오른쪽 아래 + 버튼으로 할 일을 추가해요. ‘하루 한눈에’에서 ‘오늘 정리’, ‘남은 일 내일로’, ‘오늘 돌아보기’를 할 수 있어요. ‘더 보기’에서는 ‘우선순위표’, ‘시간대’, ‘정렬’, ‘그룹’으로 목록 보는 방식을 바꿔요. ' + runCopy.guide,
  inbox: '위쪽은 목록과 고정 필터, 그 아래 ‘필터’에서 오늘까지·날짜 없음·중요·하위 작업을 골라요. 미분류는 정리, 날짜 없는 일은 날짜 정리로 하나씩 처리해요. 길게 누르면 여러 개를 선택해요.',
  upcoming: '위쪽에서 주·월·년을 바꿔요. 월 보기는 고른 날 할 일만 나오고, 아래 전체 보기로 한 달을 다 봐요. 빨간 점은 지난 일, 빈 점은 반복 예정이에요. 오른쪽 위 더 보기에 검색이 있어요. 주 보기에서는 주간 비교도 함께 나와 요일별 개수와 예상 시간을 봐요.',
  habits: '하루 유형 관리에서 기본·추가 유형을 보고 에일리가 합치거나 삭제한 유형과 연결을 되돌려요. 오른쪽 위 더 보기에서 오늘 남은 습관만 보고 차례로 시작하거나, ‘루틴 시작’으로 시간대별 습관을 이어서 해요. 습관 오른쪽 원으로 기록하고, 오른쪽 위에서 습관을 추가하거나 순서를 바꿔요.',
  focus: '위에서 뽀모도로·타이머·스톱워치·명상을 선택해요. 시계 아래에서 시간을 정하고 할 일·습관을 연결해요. 시작 버튼 아래에서 기록을 봐요.',
  workout: '운동 루틴 · 세트 · 휴식 · 묶음 운동. 한 줄 메모는 운동 기록에서 수정해요. 운동 메뉴에서 지난 메모(메모 기록)와 루틴 공통 팁을 열어요. 에일리에게는 자료 → 운동을 첨부해요. 대체 운동은 루틴 메모 마지막 줄에 “대체: 운동 A, 운동 B”처럼 쉼표로 구분해 적어요. ' + programGuide,
  growth: '연습 기록 · 이번 주 한 가지 · 처음과 지금 · 자기계발 · 목표',
  diary: SECTION_LABELS,
};

const other: GuideEntry[] = [
  { id: 'planning', title: planningTitle, icon: 'sunrise', route: '/morning-plan', location: planningLocation, formerly: planningFormerly, search: '지난 일', description: planningGuide },
  { id: 'reading', title: reading.title, icon: 'book-open', location: reading.guideLocation, description: reading.guideDescription, search: reading.guideSearch, route: '/reading' },
  { id: 'settings', title: '설정', icon: 'settings', location: '왼쪽 메뉴 · 오른쪽 위 톱니바퀴', search: '왼쪽 위 서랍', description: '위쪽 검색창에서 설정 이름을 찾을 수 있어요.', route: '/settings' },
  { id: 'search', title: '검색', icon: 'search', location: '왼쪽 메뉴 · 예정', search: '왼쪽 위 서랍 · 오래 미룬 일 · 하위 작업 · 반복 · 날짜 없음', description: '할 일을 검색하고 결과를 눌러 상세 화면을 열어요.', route: '/search' },
  { id: 'recordsSearch', title: recordsCopy.title, icon: 'search', location: '기록 → 노트함 → ' + recordsCopy.title, description: recordsCopy.about, route: '/records-search' },
  { id: 'completed', title: '완료한 일', icon: 'check-circle', location: '왼쪽 메뉴', search: '왼쪽 위 서랍 · 완료 취소 · 다시 열기', description: '완료 기록을 확인하고 할 일로 되돌려요.', route: '/completed' },
  { id: 'skin', title: SKIN_LABEL, icon: 'droplet', location: SKIN_LOCATION, description: SKIN_DESCRIPTION, search: [...SKIN_KEYWORDS, SKIN_ARCHIVE].join(' '), route: '/habits?section=skin' },
  { id: 'routines', title: '추천 습관', icon: 'play', location: '습관 → 새 습관', formerly: ['루틴', '습관 갤러리'], search: '정해 둔 루틴 순서로 실행', description: '미리 준비된 습관을 골라 바로 추가해요.', route: '/routines' },
  { id: 'newHabit', title: '새 습관', icon: 'plus', location: '습관 오른쪽 위', search: '매일 매주', description: '목표 횟수, 요일, 알림, 순서를 정해요.', route: '/habit/new' },
  { id: 'habitOrder', title: '습관 순서', icon: 'sliders', location: '습관 오른쪽 위', search: '순서 바꾸기', description: '하루 유형에 맞춰 습관을 정렬해요.', route: '/habit-order' },
  { id: 'habitOverview', title: '습관 한눈에 보기', icon: 'grid', location: '습관 → 한눈에 보기', search: '주간 월간 기록 보기', description: '여러 습관의 기록을 한눈에 비교해요.', route: '/habit/overview' },
  { id: 'overview', title: '하루 한눈에', icon: 'pie-chart', location: '할 일 → 하루 한눈에', search: '진행률', description: '다음 할 일에 집중하고, 오늘 정리와 남은 일 내일로, 오늘 돌아보기를 한곳에서 해요.', route: '/?view=list&overview=1' },
  { id: 'undated', title: '날짜 없는 일 정리', icon: 'list', location: '목록 → 전체 → 필터 → 날짜 없음', description: '날짜 정리를 눌러 앞으로 7일의 일정과 예상 시간을 보고 날짜를 골라요.', route: '/inbox?scope=all&filter=undated' },
  { id: 'remaining', title: '오늘 남은 습관', icon: 'repeat', location: '습관 → 더 보기', search: '미완료 습관', description: '남은 습관만 모아 차례로 시작해요.', route: '/habits?remaining=1' },
  { id: 'dayReview', title: '하루 돌아보기', icon: 'book-open', location: '기록 → 관찰일기', description: '완료한 일, 달성한 습관과 집중 기록을 골라 일기 끝에 추가해요.', route: '/diary?section=thought&review=1' },
  { id: 'handoff', title: 'AI랑 읽기', icon: 'share', location: '기록 → 관찰일기 → 더 보기', description: '기간을 골라 일기를 복사하거나 파일로 저장해서 원하는 AI에게 건넬 수 있어요.', route: '/diary?section=thought&handoff=1' },
  { id: 'list', title: '하루 목록', icon: 'list', location: '할 일 → 목록', description: '시간대별로 할 일과 습관을 확인해요.', route: '/?view=list' },
  { id: 'timeline', title: '시간표', icon: 'clock', location: '할 일 → 시간표', formerly: ['타임라인'], description: '시간별 일정을 봐요. 넓은 화면에서는 목록 오른쪽에 보여요.', route: '/?view=timeline' },
  { id: 'matrix', title: '우선순위표', icon: 'grid', location: '할 일 → 우선순위표', formerly: ['매트릭스'], description: '먼저·계획·오늘·나중으로 일의 순서를 정해요.', route: '/?view=matrix' },
  { id: 'thought', title: '관찰일기', icon: 'book-open', location: '기록 → 관찰일기', search: '현재 시각 · 일기 검색 · AI 주제 받기 · 본문 복사 · 이 날짜 일기 삭제', description: '현재 시간을 넣어 하고 있는 일과 기분을 적고, 더 보기에서 AI 주제를 받아요.', route: '/diary?section=thought' },
  { id: 'mistake', title: '실수노트', icon: 'edit-3', location: '기록 → 실수노트', search: 'AI로 다시 정리 · 이번 주로 이동 · 복습 내용 복사', description: '실수와 개선 계획을 기록해요.', route: '/diary?section=mistake' },
  { id: 'insight', title: '깨달음', icon: 'sun', location: '기록 → 노트함 → 깨달음', search: '깨달음 전체 복사', description: '깨달음과 다짐을 적고 고정하거나 하루의 다짐을 할 일에 표시해요. 다짐을 누르면 적어 둔 한 줄도 볼 수 있어요.', route: '/diary?section=insight' },
  { id: 'resolutionEvening', title: resolution.eveningTitle, icon: 'edit-3', location: '할 일 → 하루의 다짐 → ' + resolution.openEvening, description: '하루의 다짐이 필요했던 순간과 내가 한 일을 한 줄로 남겨요.', search: '어제 적은 한 줄 · 저녁', route: '/resolution/evening' },
  { id: 'resolutionSunday', title: resolution.sundayTitle, icon: 'sun', location: '할 일 → 하루의 다짐 → ' + resolution.openSunday, description: '일요일에 다짐을 먼저 떠올리고 이번 주 한 줄과 함께 본 뒤, 이어 갈지 바꿀지 정해요.', search: '한 주 더 · 다른 다짐으로', route: '/resolution/sunday' },
  { id: 'capture', title: resolution.captureTitle, icon: 'bookmark', location: '기록 → 노트함 → 깨달음', description: '마음에 남은 문장과 만난 곳, 내게 어떤 뜻인지 함께 적고 다른 앱에서 공유해 담을 수도 있어요.', search: '그때의 나 · 유튜브 · 공유', route: '/resolution/capture' },
  { id: 'rewrite', title: '우정잉 일기', icon: 'feather', location: '기록 → 우정잉 일기', search: '우정잉 일기 검색 · 매일 알림 · 이 날짜 기록 삭제', description: '솔직한 마음을 가리고 좋게 다시 쓴 한 줄', route: '/diary?section=rewrite' },
  { id: 'bucket', title: '버킷리스트', icon: 'star', location: '기록 → 노트함 → 버킷리스트', description: '이루고 싶은 목표와 이미 이룬 목표', search: '해보고 싶은 일과 이룬 소망', route: '/diary?section=bucket' },
  { id: 'note', title: noteCopy.title, icon: 'edit-3', location: '기록 → 노트함 → ' + noteCopy.title, description: noteCopy.guide, search: noteCopy.guideSearch, route: '/diary?section=note' },
  { id: 'organize', title: '메모 정리', icon: 'edit-3', location: '에일리', search: 'AI 비서 · 최근 대화', description: '긴 메모를 할 일로 나눠요.', route: AI_ROUTES.organize },
  { id: 'plan', title: 'AI 하루 계획', icon: 'clock', location: '에일리', search: 'AI 비서 · 빈 시간 배치 · 빈 시간에 배치 · 빈 시간에 넣기 · 자동 배치 · 자동으로 넣기', description: '할 일을 빈 시간에 넣어요.', route: AI_ROUTES.plan },
  { id: 'breakdown', title: '큰 일 쪼개기', icon: 'layers', location: '에일리', search: 'AI 비서', description: '큰 할 일을 작은 단계로 나눠요.', route: AI_ROUTES.breakdown },
  { id: 'review', title: '주간 돌아보기', icon: 'bar-chart-2', location: '에일리', search: 'AI 비서', description: '최근 7일 기록을 요약해요.', route: AI_ROUTES.review },
];

// Not named in the descriptions above: names on the screens and in their menus, and words from before.
const TAB_SEARCH: Partial<Record<TabName, string>> = {
  index: '진행률 타임라인 주간 달력 매트릭스 위에서부터 시작',
  inbox: '필터 · 정렬 · 순서 · 저장된 필터 · 필터 관리 · 태그 관리 · 목록 관리 · 목록 수정 · 목록 삭제 · 섹션 추가 · 체크리스트 템플릿 · 템플릿 추가 · 보기 옵션 · 여러 개 선택 · 목록 탭에 고정 · 목록에 고정 · 고정 해제 · 필터 해제',
  upcoming: '지난 일 · 여러 날로 나누기 · 일정 정리 · 오늘로 이동 · 상단',
  habits: '번갈아 집중 만들기 · 보관한 습관 · 루틴 시작 · 기상 후 루틴',
  focus: '하루 목표 · 반복 횟수 · 계속 반복 · 오늘의 추천 · 집중 추천 · 집중 기록 보기 · 집중할 일 · 집중 취소 · 집중 시간 5분 늘리기 · 집중 시간 5분 줄이기 · 기록하고 끝내기 · 습관 완료 · 번갈아 집중 · 교차 뽀모도로',
  workout: '슈퍼세트 · 비고 · 종목 · 1RM · 실제 RPE · 컨디션 · 루틴 순서 · 분할 순서 · 보관 루틴 · 보관본',
  growth: '새 연습',
};

/** Shared by the offline screen finder, model context and the route allowlist. */
export function appGuide(config: TabBarConfig, android: boolean, width = Infinity, fontScale = 1): GuideEntry[] {
  const shown = visibleTabs(config);
  const { bar, more } = fitTabs(shown, width, fontScale);
  const tabs: GuideEntry[] = [...bar, ...more, ...hiddenTabs(config)].map((id, index) => ({
    id, title: TAB_LABELS[id], icon: TAB_ICONS[id], description: guides[id],
    location: index < bar.length ? '아래 탭 ' + (index + 1) + '번째' : index < shown.length ? '아래 탭 → 더 보기' : '숨긴 탭 · 설정에서 열기',
    route: id === 'index' ? '/' : '/' + id,
    search: [TAB_SEARCH[id], index < bar.length ? '하단 ' + (index + 1) + '번째' : index < shown.length ? '하단 더 · 아래 탭 더' : ''].filter(Boolean).join(' · '),
  }));
  return [...tabs, ...other, ...availableScreens(android).map(screen => {
    const domain = SETTINGS_DOMAINS.find(d => d.id === screen.domain);
    const entries = SETTINGS_ENTRIES.filter(e => e.screen === screen.id && (android || !e.androidOnly));
    return {
      id: 'settings.' + screen.id, title: screen.title, icon: screen.icon, route: screen.route, formerly: screen.formerly,
      location: '설정 → ' + (domain?.title ?? '프로필'),
      description: screen.id === 'mcp'
        ? '개인 기록 공유 설정 · 외부 AI 변경 되돌리기(지난 할 일 옮기기와 습관 기록 삭제 각각 최근 1회)'
        : entries.map(entry => entry.label).join(' · ') || screen.title,
      search: [...screen.keywords, ...entries.flatMap(entry => entry.keywords ?? [])].join(' '),
    };
  })];
}

export function screenTitle(id: string, guide: readonly GuideEntry[]): string {
  return guide.find(entry => entry.id === id)?.title
    ?? (id === 'taskDetail' ? '할 일 상세' : id === 'habitDetail' ? '습관 상세' : 'Dayframe');
}

const compact = (s: string) => s.toLowerCase().replace(/\s/g, '');
/** The title first, then the names before it. */
const names = (entry: GuideEntry) => [entry.title, ...(entry.formerly ?? [])].map(compact);

export function guideMatches(guide: readonly GuideEntry[], query: string): GuideEntry[] {
  const q = compact(query);
  if (!q) return [...guide];
  const rank = (entry: GuideEntry) => names(entry).includes(q) ? 0 : names(entry).some(name => name.includes(q)) ? 1
    : compact(entry.search ?? '').includes(q) ? 2 : 3;
  const text = (entry: GuideEntry) => compact([entry.title, entry.location, entry.description, entry.search, ...(entry.formerly ?? [])].join(' '));
  const whole = guide.filter(entry => text(entry).includes(q));
  if (whole.length) return whole.sort((a, b) => rank(a) - rank(b));
  // Not there as one phrase: every word on its own, screens with one in their name first.
  const words = query.toLowerCase().trim().split(/\s+/);
  const named = (entry: GuideEntry) => words.some(word => compact(entry.title).includes(word)) ? 0 : 1;
  return guide.filter(entry => words.every(word => text(entry).includes(word))).sort((a, b) => named(a) - named(b));
}

/**
 * The screens the task search offers beside its results: with tasks found only those whose name begins with what was
 * typed, two at most, so that tasks stay what the page is about; with none, whatever 화면 찾기 would find.
 */
export function screensForSearch(guide: readonly GuideEntry[], query: string, found: boolean): GuideEntry[] {
  const q = compact(query);
  // The page itself and its own row for the records are there already. #목록, @태그 and "-" words filter tasks.
  if (q.length < 2 || /(^|\s)-?[#@]/.test(query)) return [];
  const others = guideMatches(guide, query).filter(entry => entry.id !== 'search' && entry.id !== 'recordsSearch');
  if (!found) return others.slice(0, 5);
  // A name it has now goes before one it had.
  const now = (entry: GuideEntry) => names(entry)[0].startsWith(q) || names(entry).includes(q) ? 0 : 1;
  return others.filter(entry => names(entry).some(name => name.startsWith(q))).sort((a, b) => now(a) - now(b)).slice(0, 2);
}

export function guidePrompt(guide: readonly GuideEntry[]): string {
  return guide.map(entry => entry.id + ' | ' + entry.title + ' | ' + entry.location + ' | ' + entry.description).join('\n');
}

export function guideRoute(entry: GuideEntry, date?: string): string {
  let route = entry.route;
  if (date && entry.id === 'upcoming') route += '?view=month&date=' + date;
  if (date && (entry.id === 'thought' || entry.id === 'dayReview' || entry.id === 'rewrite')) route += '&date=' + date;
  return route.includes('?') ? route + '&at=' + Date.now() : route;
}
