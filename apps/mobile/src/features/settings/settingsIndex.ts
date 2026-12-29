/**
 * The one map of every setting: which screen holds it, under which words it can be found, and where that screen is.
 * 설정's search bar and the command palette both read it; settingsIndex.test.ts checks that every route is a real
 * screen under src/app and is registered in the root layout. Kept free of React Native so Node can test it.
 */
import type { IconName } from '@/components/ui';

import { matchScore } from '../../lib/search.ts';
import * as planning from '../planning/copy.ts';

export const SETTINGS_DOMAINS = [
  { id: 'display', title: '화면 · 이동' },
  { id: 'tasks', title: '할 일 · 오늘' },
  { id: 'focus', title: '집중 · 루틴' },
  { id: 'alerts', title: '알림' },
  { id: 'ai', title: 'AI · 연결' },
  { id: 'data', title: '데이터 · 앱' },
] as const;
export type SettingsDomain = (typeof SETTINGS_DOMAINS)[number]['id'];

export type SettingsScreenId =
  | 'account' | 'appearance' | 'tabBar' | 'today' | 'gestures' | 'focus' | 'focusBlock' | 'reminders' | 'aiKey' | 'mcp'
  | 'data' | 'keyboard' | 'appUpdate' | 'planning' | 'lockScreen';

export interface SettingsScreen {
  id: SettingsScreenId;
  title: string;
  route: string;
  icon: IconName;
  /** The hub card it is listed in; the account screen is the profile card instead. */
  domain: SettingsDomain | null;
  /** Shown only on Android (it controls something only the Android app has). */
  androidOnly?: boolean;
  keywords: readonly string[];
  /** Titles it had before, which still lead here like its own (화면 찾기 and the task search read them too). */
  formerly?: readonly string[];
}

export const SETTINGS_HUB_ROUTE = '/settings';

export const SETTINGS_SCREENS: readonly SettingsScreen[] = [
  { id: 'planning', title: planning.planningSettingsTitle, route: '/settings/planning', icon: 'sunrise', domain: 'tasks', keywords: [planning.planningTitle, ...planning.planningFormerly] },
  { id: 'account', title: '계정', route: '/settings/account', icon: 'user', domain: null, keywords: ['계정', '프로필', 'account'] },
  { id: 'appearance', title: '화면 테마 · 표시', route: '/appearance', icon: 'droplet', domain: 'display', keywords: ['외관', '테마', 'theme', 'appearance', '화면 · 탐색'], formerly: ['테마 및 화면'] },
  { id: 'tabBar', title: '아래 탭 · 시작 화면', route: '/tab-bar', icon: 'sidebar', domain: 'display', keywords: ['탭 바', '하단 탭', 'tab bar', '화면 · 탐색'], formerly: ['탭 바 및 시작 화면'] },
  {
    id: 'lockScreen', title: '잠금화면 다짐', route: '/resolution/lock-screen', icon: 'lock', domain: 'display', androidOnly: true,
    keywords: ['잠금 화면', '배경화면', '하루의 다짐', 'wallpaper', 'lock screen'],
  },
  { id: 'today', title: '할 일 · 시간 기준', route: '/settings/today', icon: 'sun', domain: 'tasks', keywords: ['오늘', '할 일', '시간', '날짜', '출근', '쉬는 날'] },
  { id: 'gestures', title: '빠른 추가 · 밀기 동작', route: '/settings/gestures', icon: 'zap', domain: 'tasks', keywords: ['빠른 추가', '스와이프', '제스처', 'swipe', 'gesture'], formerly: ['빠른 추가 · 제스처'] },
  { id: 'focus', title: '집중 타이머 · 소리 · 알림', route: '/settings/focus', icon: 'target', domain: 'focus', keywords: ['집중', '타이머', 'focus', 'timer'] },
  {
    id: 'focusBlock', title: '앱 차단 · 루틴 허용 앱', route: '/focus-block', icon: 'shield', domain: 'focus', androidOnly: true,
    keywords: ['집중 앱 차단', '앱 차단', 'block'],
  },
  { id: 'reminders', title: '할 일 · 습관 알림', route: '/settings/reminders', icon: 'bell', domain: 'alerts', keywords: ['알림', '리마인더', 'reminder', 'notification'] },
  { id: 'aiKey', title: '에일리 설정', route: '/ai-key', icon: 'key', domain: 'ai', keywords: ['AI 비서', 'AI · 연동', 'API 키', 'Anthropic', 'Claude'], formerly: ['AI 비서 설정'] },
  { id: 'mcp', title: '외부 AI 연결', route: '/ai', icon: 'link', domain: 'ai', keywords: ['MCP', 'AI 연결', 'AI · 연동', '커넥터', 'ChatGPT', 'Claude', '외부 AI 변경 되돌리기', '지난 일 이동', '지난 할 일 옮기기', '습관 기록 복원'], formerly: ['외부 AI 연동 (MCP)'] },
  { id: 'data', title: '데이터 · 백업 · 동기화', route: '/settings/data', icon: 'database', domain: 'data', keywords: ['데이터', '백업', '동기화', 'backup', 'sync'] },
  { id: 'keyboard', title: '키보드 단축키', route: '/settings/keyboard', icon: 'command', domain: 'data', keywords: ['키보드', '단축키', 'shortcut', 'keyboard'] },
  { id: 'appUpdate', title: '앱 업데이트 · 정보', route: '/app-update', icon: 'download', domain: 'data', keywords: ['업데이트', '버전', '앱 정보', 'update', 'version'], formerly: ['앱 업데이트 및 정보'] },
];

export interface SettingsEntry {
  label: string;
  screen: SettingsScreenId;
  /** The row or group it is on that screen (Spot.tsx brings it into view), when that is not called `label`. */
  at?: string;
  keywords?: readonly string[];
  androidOnly?: boolean;
}

/** Every individual setting, by the words someone would type to find it. */
export const SETTINGS_ENTRIES: readonly SettingsEntry[] = [
  { screen: 'planning', label: planning.planningEnabled, keywords: [planning.planningTitle, ...planning.planningFormerly] },
  { screen: 'planning', label: planning.planningBoot, keywords: [planning.planningTrouble, planning.planningAllowOverlay, planning.planningAllowNotice, planning.planningNoticeSettings, planning.planningDeviceOnly] },
  { screen: 'planning', label: planning.planningCutoff, keywords: ['자동 해제 시각', '자동 해제', planning.planningRelease] },
  { screen: 'planning', label: planning.planningHabitsTitle, keywords: [planning.planningMorningHabit, planning.planningEveningHabit] },
  { screen: 'account', label: '이메일', keywords: ['계정', '로그인', 'email'] },
  { screen: 'account', label: '표준 시간대', keywords: ['타임존', 'timezone', '지역', '이 기기 표준 시간대로 바꾸기'] },
  { screen: 'account', label: '로그아웃', keywords: ['sign out', 'logout', '계정 전환'] },

  { screen: 'appearance', label: '화면 테마', keywords: ['화면 모드', '다크 모드', '라이트 모드', '시스템', '밤', '어둡게', 'dark', 'light', '어두운 화면', '밝은 화면'] },
  { screen: 'appearance', label: '강조색', keywords: ['색상', '포인트 색', '파랑', '남색', '노랑', '무채색', '블루', '인디고', '민트', '앰버', '모노', 'accent', 'color'] },
  { screen: 'appearance', label: '완료 효과', keywords: ['에일리', '체크', '반짝임', '축하', '애니메이션', '미리보기'] },
  { screen: 'appearance', label: '화면 간격', keywords: ['목록 밀도', '표시 밀도', '컴팩트', '좁게', '여유롭게', '간격', 'density', '화면 미리보기'] },

  { screen: 'lockScreen', label: '잠금화면에 적용하기', keywords: ['잠금화면 배경', '배경화면', '창문 빛', '내 사진', '다짐', '그만 쓰기', '다시 적용하기', '홈 화면 배경으로 맞추기', '휴대폰에서 배경 고르기'] },

  { screen: 'tabBar', label: '탭 표시 · 숨김', at: '탭 구성', keywords: ['숨긴 탭', '탭 숨기기', '하단 메뉴', '탭 구성'] },
  { screen: 'tabBar', label: '탭 순서', at: '탭 구성', keywords: ['순서 바꾸기', '탭 이동'] },
  { screen: 'tabBar', label: '시작 화면', keywords: ['앱 시작', '첫 화면', '마지막 탭', '마지막에 연 탭', 'startup'] },

  { screen: 'today', label: '하루 시작 시간', keywords: ['자정', '새벽', '야행성', '날짜 바뀜', 'day start', '하루 시작 시각', '새벽 1시', '새벽 2시', '새벽 3시', '새벽 4시', '새벽 5시'] },
  { screen: 'today', label: '주 시작 요일', keywords: ['월요일', '일요일', '달력', 'week'] },
  { screen: 'today', label: '시간 표시 형식', keywords: ['12시간', '24시간', '오전 오후', 'time format'] },
  { screen: 'today', label: '하루 유형 관리', keywords: ['카테고리', '출근', '쉬는 날', '근무', '교대', '비번', '주간', '야간', '유형 추가', '유형 삭제', '유형 추가 · 관리', '직접 지정 초기화'] },
  { screen: 'today', label: '출근하는 요일', keywords: ['출근', '쉬는 날', '근무', '휴일', '주말', '요일', '요일별 하루 유형', '요일별 기본 유형', '요일 유형', 'work day'] },
  { screen: 'today', label: '날짜별 출근 · 쉬는 날', at: '날짜별', keywords: ['출근', '쉬는 날', '휴가', '연차', '근무표', '달력', '미리', '하루 유형'] },
  { screen: 'today', label: '할 일 화면 습관 표시', at: '습관 표시', keywords: ['습관 위치', '한 줄', '동그라미', '습관 숨기기', '한 줄 · 위', '한 줄 · 아래', '할 일 목록'] },
  { screen: 'today', label: '할 일 탭 알림 표시', keywords: ['빨간 점', '할 일 탭 빨간 점', '배지', '뱃지', '지난 일', '기한 지남', 'badge', '지난 할 일', '지난 할 일 있을 때'] },

  { screen: 'gestures', label: '빠른 추가 기본 날짜', at: '기본 날짜', keywords: ['새 할 일', '기본 마감일', '빠른 추가 기본 마감일', '오늘로 추가'] },
  { screen: 'gestures', label: '빠른 추가 기본 목록', at: '기본 목록', keywords: ['미분류', '기본 프로젝트', '#목록'] },
  { screen: 'gestures', label: '연속 추가', keywords: ['계속 추가', '여러 개 추가', 'keep open'] },
  { screen: 'gestures', label: '빠른 추가 버튼', keywords: ['프리셋', '빠른 입력 버튼', '자주 쓰는 입력', 'preset', '버튼', '기본 버튼 복원'] },
  { screen: 'gestures', label: '오른쪽으로 밀기', keywords: ['스와이프', '오른쪽 스와이프', '완료', 'swipe right', '내일로', '일정 바꾸기'] },
  { screen: 'gestures', label: '왼쪽으로 밀기 버튼', at: '왼쪽으로 밀기 · 첫 번째 버튼', keywords: ['스와이프', '왼쪽 스와이프 버튼', '삭제 버튼', '일정 버튼', 'swipe left', '왼쪽으로 밀기 · 첫 번째 버튼', '왼쪽으로 밀기 · 두 번째 버튼', '내일로', '일정 바꾸기'] },
  { screen: 'gestures', label: '터치 진동', keywords: ['햅틱', '진동', '진동 피드백', '촉감', 'haptics', 'vibration'] },

  { screen: 'focus', label: '뽀모도로 시간', at: '뽀모도로', keywords: ['집중 시간', '짧은 휴식', '긴 휴식', '긴 휴식 주기', '세트', '25분', 'pomodoro', '휴식 시간', '쉬는 시간'] },
  { screen: 'focus', label: '타이머 기본 시간', at: '타이머', keywords: ['일반 타이머', 'timer'] },
  { screen: 'focus', label: '하루 집중 목표', keywords: ['목표 시간', 'goal'] },
  { screen: 'focus', label: '쉬는 시간에 할 것', keywords: ['휴식', '스트레칭', 'break'] },
  { screen: 'focus', label: '화면 켜짐 유지', keywords: ['화면 꺼짐', 'keep awake', '잠금', '집중하는 동안'] },
  { screen: 'focus', label: '집중 · 루틴 중 알림', keywords: ['방해금지', '방해 금지', 'DND', '무음', '알림 숨기기', '허용 앱 알림만 받기', '전부 조용히', 'do not disturb', '방해 금지 권한 허용', '알림 읽기 권한 허용', '알림 읽기 권한 열기'] },
  { screen: 'focus', label: '휴대폰 방해 금지 설정', keywords: ['방해 금지 예외', '예외 앱'], androidOnly: true },
  { screen: 'focus', label: '휴식 · 일시정지 중에도 숨기기', keywords: ['휴식 중 알림', '일시정지 알림', '쉬는 시간'] },
  { screen: 'focus', label: '오늘 루틴 완료까지 유지', keywords: ['루틴 완료까지 알림 숨기기'] },
  { screen: 'focus', label: '상태바 타이머', keywords: ['실시간 알림', '상태 표시줄', 'live update'], androidOnly: true },
  { screen: 'focus', label: '화면 위 타이머', keywords: ['다른 앱 위에 타이머', '오버레이', '떠 있는 타이머', 'overlay', '다른 앱 위에 표시', '다른 앱 위에 표시 허용'], androidOnly: true },
  { screen: 'focus', label: '끝날 때 소리', keywords: ['알림음', '이어폰', '미리 듣기', '소리', 'sound', 'chime', '종료음', '집중과 휴식이 끝날 때', '이어폰일 때만 작게', '알림 소리'] },
  { screen: 'planning', label: planning.planningQuiet, keywords: [...planning.planningKeywords, planning.planningAllowPolicy, planning.planningAllowExact, planning.planningRuleSettings, planning.planningReconnect] },

  { screen: 'focusBlock', label: '집중 중 차단할 앱', keywords: ['차단', '유튜브', '인스타그램', '접근성', 'block', '차단할 앱', '차단할 앱 모두 선택', '차단할 앱 모두 해제', '차단할 때', '접근성 설정 열기'], androidOnly: true },
  { screen: 'focusBlock', label: '오늘 루틴 완료까지 계속 차단', keywords: ['루틴 완료까지 차단'], androidOnly: true },
  { screen: 'focusBlock', label: '허용 앱', at: '허용 앱 · 집중·루틴 중 알림', keywords: ['허용 앱 · 집중 · 루틴 중 알림', '루틴 실행', '루틴 허용 앱', 'routine', '루틴 중에 열어도 되는 앱', '앱 추가'], androidOnly: true },
  { screen: 'focusBlock', label: '집중 · 루틴 중 알림', keywords: ['알림 읽기 권한', '알림 접근', '알림 숨기기', '방해 금지', '방해 금지 권한 허용', '알림 읽기 권한 허용', '알림 읽기 권한 열기'], androidOnly: true },
  { screen: 'focusBlock', label: '휴식 · 일시정지 중에도 숨기기', keywords: ['휴식 중 알림', '일시정지 알림'], androidOnly: true },
  { screen: 'focusBlock', label: '오늘 루틴 완료까지 유지', keywords: ['루틴 완료까지 알림 숨기기'], androidOnly: true },

  { screen: 'reminders', label: '할 일 알림', keywords: ['알림 켜기', '알림 끄기', 'notification', '알람', '알림 권한 허용'] },
  { screen: 'reminders', label: '기본 알림 시점', at: '기본 알림', keywords: ['미리 알림', '5분 전', '10분 전', '정시', '알림 시간', '알람 시간', '15분 전', '30분 전', '1시간 전'] },
  { screen: 'reminders', label: '종일 할 일 알림 시간', at: '종일 할 일', keywords: ['종일', '종일 할 일 알림 시각', '하루 종일', 'all day', '알림 시간', '알람 시간'] },
  { screen: 'reminders', label: '오늘 요약', at: '오늘 요약', keywords: ['아침 요약', '브리핑', '오늘 요약 브리핑', 'briefing', '저녁 알림', '아침 알림'] },
  { screen: 'reminders', label: '습관 알림', at: '습관', keywords: ['습관별 알림', '습관 시간', 'habit reminder', '습관 알림 시간', '습관 알람'] },
  { screen: 'reminders', label: '알림 팝업과 소리', keywords: ['알림 팝업 및 소리', '알림 채널', '시스템 알림 설정', '진동', '알림 소리', '알람 소리'] },

  { screen: 'aiKey', label: 'AI 연결 키', keywords: ['API 키', 'Anthropic API 키', 'Anthropic 키', '키 변경', '연결 확인', 'api key', '키 입력', '키 바꾸기', '키 삭제', '저장된 AI 연결 키', 'sk-ant-로 시작하는 AI 연결 키', 'Anthropic 키 발급 페이지 열기', '키 발급', '발급 페이지 주소 복사', '언제 AI로 글을 보내나요?'] },
  { screen: 'aiKey', label: 'AI 모델', at: '모델', keywords: ['모델', 'Sonnet', 'Haiku', 'Opus', 'model', '쓴 만큼 요금 청구', '요금'] },
  { screen: 'aiKey', label: 'AI 하루 계획 활동 시간', keywords: ['하루 계획', '시작 시간', '종료 시간', '활동 시간', '끝나는 시간'] },

  { screen: 'mcp', label: 'Claude · ChatGPT 연결', keywords: ['MCP', '연결 주소', '커넥터', 'connector', '연결 주소 복사', '새 연결 주소 만들기', '컴퓨터로 공유', '등록 완료', '등록 방법', '연결된 AI', '개인 기록 공유 설정', '개인 기록 권한 확인', '개인 기록 공유 중 · 끄기'] },

  { screen: 'data', label: '백업 내보내기', keywords: ['백업', '내보내기', 'export', 'backup', '백업과 복원'] },
  { screen: 'data', label: '백업 가져오기', keywords: ['복원', '가져오기', 'import', 'restore', '백업 복원', '백업과 복원', '가져오기 미리보기', '이 기기에 가져온 기록'] },
  { screen: 'data', label: '지금 동기화', keywords: ['바로 동기화', '동기화하기', 'sync now', '동기화'] },
  { screen: 'data', label: '마지막 동기화', keywords: ['동기화', 'sync', '서버', '할 일 · 습관', '할 일 · 습관 동기화'] },
  { screen: 'data', label: '일기 · 개인 기록 동기화', at: '일기 · 개인 기록', keywords: ['일기 동기화', '개인 기록', '관찰일기'] },
  { screen: 'data', label: '완료한 일', keywords: ['완료 기록', '끝낸 일', 'completed'] },
  { screen: 'data', label: '오류 기록 복사', keywords: ['오류', '버그', '로그', 'error log'] },

  { screen: 'keyboard', label: '한 글자 단축키', keywords: ['단일 키 단축키', '단축키 끄기', '단축키 동작'] },
  { screen: 'keyboard', label: '단축키 안내', at: '어디서나', keywords: ['단축키 목록', '키보드', 'shortcuts', 'help'] },

  { screen: 'appUpdate', label: '앱 버전', at: '버전', keywords: ['버전', 'version', '빌드'] },
  { screen: 'appUpdate', label: '업데이트 확인', keywords: ['새 버전', '업데이트', '빠른 업데이트', '추가 업데이트', 'OTA', 'update', '다시 확인', '업데이트 준비됨', '지금 업데이트', '지금 다시 시작', '설치 권한 설정 열기'] },
  { screen: 'appUpdate', label: '업데이트 내역', keywords: ['업데이트 기록', '릴리스', 'GitHub', 'release notes'] },
];

const SCREEN_BY_ID = new Map(SETTINGS_SCREENS.map((screen) => [screen.id, screen]));

export function settingsScreen(id: SettingsScreenId): SettingsScreen {
  const screen = SCREEN_BY_ID.get(id);
  if (!screen) throw new Error('Unknown settings screen ' + id);
  return screen;
}

/** The screens the hub (and the palette) offers on this platform, in hub order. */
export function availableScreens(android: boolean): SettingsScreen[] {
  return SETTINGS_SCREENS.filter((screen) => android || !screen.androidOnly);
}

export interface SettingsHit {
  key: string;
  label: string;
  /** The screen it lives on; for a hit on a screen itself, its card's name. */
  where: string;
  route: string;
  icon: IconName;
  /** The row or group to bring into view there (`spot` in the route); none for a hit on a screen itself. */
  at?: string;
}

/** Said along with a setting's name ("탭 순서 바꾸기"); one that matches nothing does not lose the setting. */
const ACTION_WORDS = new Set(['끄기', '켜기', '변경', '바꾸기', '설정', '설정하기', '조절', '수정', '하기']);

type Scorer = (own: readonly string[], where?: string) => number;

const bestScore = (needle: string, fields: readonly string[]) =>
  fields.reduce((top, field, index) => Math.max(top, matchScore(field, needle) * (index === 0 ? 1 : 0.7)), 0);

/**
 * Every word found somewhere, at least one of them in the setting's own words: the page's title (`where`) only narrows,
 * so a word in it does not bring up all the settings on that page.
 */
function wordsScorer(query: string): Scorer {
  const words = query.trim().split(/\s+/);
  if (words.length < 2) return () => 0;
  return (own, where = '') => {
    let sum = 0;
    let counted = 0;
    for (const word of words) {
      const score = bestScore(word, own);
      if (!score && !matchScore(where, word)) {
        if (ACTION_WORDS.has(word)) continue;
        return 0;
      }
      sum += score;
      counted += 1;
    }
    return sum > 0 ? sum / counted : 0;
  };
}

/**
 * Ranks screens and individual settings for a typed query (substring or 초성), best first; empty for no query. What
 * matches nowhere as one phrase is looked for word by word.
 */
export function searchSettings(query: string, { android }: { android: boolean }): SettingsHit[] {
  if (!query.trim()) return [];
  const hits = rankSettings((own) => bestScore(query, own), android);
  return hits.length ? hits : rankSettings(wordsScorer(query), android);
}

function rankSettings(scorer: Scorer, android: boolean): SettingsHit[] {
  const domainTitle = (screen: SettingsScreen) => SETTINGS_DOMAINS.find((domain) => domain.id === screen.domain)?.title ?? '설정';
  const scored: { hit: SettingsHit; score: number; order: number }[] = [];
  availableScreens(android).forEach((screen, index) => {
    const score = scorer([screen.title, ...(screen.formerly ?? []), ...screen.keywords]);
    if (score > 0) {
      scored.push({
        hit: { key: 'screen:' + screen.id, label: screen.title, where: domainTitle(screen), route: screen.route, icon: screen.icon },
        score: score + 1, order: index,
      });
    }
  });
  SETTINGS_ENTRIES.forEach((entry, index) => {
    if (entry.androidOnly && !android) return;
    const screen = settingsScreen(entry.screen);
    if (screen.androidOnly && !android) return;
    const score = scorer([entry.label, ...(entry.keywords ?? [])], screen.title);
    if (score > 0) {
      scored.push({
        hit: { key: 'entry:' + entry.screen + ':' + entry.label, label: entry.label, where: screen.title, route: screen.route, icon: screen.icon, at: entry.at ?? entry.label },
        score, order: SETTINGS_SCREENS.length + index,
      });
    }
  });
  return scored.sort((a, b) => b.score - a.score || a.order - b.order).map((item) => item.hit);
}

/** The words a screen answers to, its own settings included: the command palette matches against these. */
export function screenKeywords(id: SettingsScreenId): string[] {
  const screen = settingsScreen(id);
  return [...(screen.formerly ?? []), ...screen.keywords, ...SETTINGS_ENTRIES.filter((entry) => entry.screen === id).flatMap((entry) => [entry.label, ...(entry.keywords ?? [])])];
}
