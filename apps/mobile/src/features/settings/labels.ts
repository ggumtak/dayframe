/** The words each setting's values are shown with, shared by its screen and the 설정 hub's one-line summaries. */
import type {
  Density, FocusQuiet, FocusSound, StartOfWeek, StartupTab, SwipeAction, SwipeRightSecondary, TimeFormat, TodayBadgeMode, TodayHabitsPosition,
} from './prefs.ts';
import { TAB_LABELS } from './tabBar.ts';

type Options<T> = readonly { value: T; label: string }[];

export const labelOf = <T>(options: Options<T>, value: T): string => options.find((option) => option.value === value)?.label ?? '';

export const DAY_START_OPTIONS: Options<number> = [
  { value: 0, label: '자정' },
  { value: 1, label: '새벽 1시' },
  { value: 2, label: '새벽 2시' },
  { value: 3, label: '새벽 3시' },
  { value: 4, label: '새벽 4시' },
  { value: 5, label: '새벽 5시' },
];

export const START_OF_WEEK_LABELS: Record<StartOfWeek, string> = { monday: '월요일', sunday: '일요일' };
export const TIME_FORMAT_LABELS: Record<TimeFormat, string> = { '12h': '12시간', '24h': '24시간' };

export const TODAY_HABITS_OPTIONS: Options<TodayHabitsPosition> = [
  { value: 'top', label: '한 줄 · 위' },
  { value: 'bottom', label: '한 줄 · 아래' },
  { value: 'list', label: '할 일 목록' },
  { value: 'hidden', label: '숨김' },
];

export const TODAY_BADGE_OPTIONS: Options<TodayBadgeMode> = [
  { value: 'overdue', label: '지난 할 일 있을 때' },
  { value: 'off', label: '꺼짐' },
];

export const DENSITY_LABELS: Record<Density, string> = { compact: '좁게', default: '기본', comfortable: '여유롭게' };

export const STARTUP_LABELS: Record<StartupTab, string> = {
  ...TAB_LABELS,
  last: '마지막에 연 탭',
};

/** The action a swipe to the right runs at once (`swipeLeft`: the side it uncovers). */
export const SWIPE_RIGHT_OPTIONS: Options<SwipeAction> = [
  { value: 'complete', label: '완료' },
  { value: 'tomorrow', label: '내일로' },
  { value: 'schedule', label: '일정 바꾸기' },
  { value: 'focus', label: '집중 시작' },
  { value: 'none', label: '꺼짐' },
];

/** The first button a swipe to the left uncovers (`swipeRightPrimary`). */
export const SWIPE_BUTTON_1_OPTIONS: Options<SwipeAction> = [
  { value: 'schedule', label: '일정 바꾸기' },
  { value: 'tomorrow', label: '내일로' },
  { value: 'focus', label: '집중 시작' },
  { value: 'complete', label: '완료' },
  { value: 'none', label: '꺼짐' },
];

/** The second button (`swipeRightSecondary`). */
export const SWIPE_BUTTON_2_OPTIONS: Options<SwipeRightSecondary> = [
  { value: 'delete', label: '삭제' },
  { value: 'tomorrow', label: '내일로' },
  { value: 'schedule', label: '일정 바꾸기' },
  { value: 'focus', label: '집중 시작' },
  { value: 'none', label: '꺼짐' },
];

export const FOCUS_GOAL_OPTIONS: Options<number> = [
  { value: 0, label: '꺼짐' },
  { value: 30, label: '30분' },
  { value: 60, label: '1시간' },
  { value: 90, label: '1시간 30분' },
  { value: 120, label: '2시간' },
  { value: 180, label: '3시간' },
];

export const FOCUS_QUIET_OPTIONS: Options<FocusQuiet> = [
  { value: 'hide', label: '허용 앱 알림만 받기' },
  { value: 'dnd', label: '전부 조용히' },
  { value: 'off', label: '꺼짐' },
];

export const FOCUS_SOUND_OPTIONS: Options<FocusSound> = [
  { value: 'earphones', label: '이어폰일 때만 작게' },
  { value: 'alert', label: '알림 소리' },
  { value: 'off', label: '꺼짐' },
];

// The view choices, by the words of the screens that offer them.
export const TODAY_VIEW_LABELS = { list: '목록', timeline: '시간표', matrix: '우선순위표' };
export const TODAY_SORT_LABELS = { schedule: '일정순', smart: '추천순', priority: '우선순위순', manual: '직접 정렬' };
export const TODAY_GROUP_LABELS = { none: '그룹 없음', project: '목록별', time: '시간대별', priority: '우선순위별' };
export const LIST_SORT_LABELS = { manual: '직접 정렬', smart: '추천순', schedule: '일정순', priority: '우선순위순', title: '이름순' };
export const DONE_WINDOW_LABELS = { today: '오늘', 3: '최근 3일', 7: '최근 7일', 30: '최근 30일', all: '전체' };
