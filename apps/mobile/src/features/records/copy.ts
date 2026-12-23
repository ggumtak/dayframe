import { SECTION_OPTIONS } from '../diary/sections.ts';
import { TAB_LABELS } from '../settings/tabBar.ts';
import type { RecordKind } from './find.ts';

export const title = '모든 기록 검색';
/** On the task search, which looks through 할 일 only. */
export const link = '할 일 말고 일기·노트 등 검색';
export const linkWith = (words: string) => `‘${words}’ 일기·노트에서도 찾기`;
export const placeholder = '어떤 기록을 찾을까요?';
export const about = '일기, 실수노트, 깨달음, 버킷리스트, 자유노트, 독서, 성장, 운동 메모를 찾아요';
export const none = '찾는 기록이 없어요';
export const more = (kind: string, rest: number) => `${kind} ${rest}개 더 보기`;
export const busy = '지금 하는 운동을 끝내야 열 수 있어요';
export const unread = '기록은 불러오지 못해 빠졌어요';
export const back = '검색 결과로 돌아가기';

export const recordNames = { memo: '주간 메모', promise: '다음 주 다짐', other: '이 날짜의 다른 기록' };
export const kindNames = {
  ...Object.fromEntries(SECTION_OPTIONS.map(option => [option.value, option.label])),
  growth: TAB_LABELS.growth, reading: '독서', workout: TAB_LABELS.workout,
} as Record<RecordKind, string>;
