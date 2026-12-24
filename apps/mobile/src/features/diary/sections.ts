export const SECTION_OPTIONS = [
  { value: 'thought', label: '관찰일기' },
  { value: 'rewrite', label: '우정잉 일기' },
  { value: 'mistake', label: '실수노트' },
  { value: 'insight', label: '깨달음' },
  { value: 'bucket', label: '버킷리스트' },
  { value: 'note', label: '자유노트' },
] as const;

export type DiarySection = (typeof SECTION_OPTIONS)[number]['value'];

export function isDiarySection(value: unknown): value is DiarySection {
  return SECTION_OPTIONS.some(option => option.value === value);
}

export const SECTION_LABELS = SECTION_OPTIONS.map(option => option.label).join('·');

/** The page behind the last part of the strip: every notebook that is not on the strip itself. It holds no writing of its own. */
export const BOX = { value: 'box', label: '노트함' } as const;
export type DiaryView = DiarySection | typeof BOX.value;
export const isDiaryView = (value: unknown): value is DiaryView => value === BOX.value || isDiarySection(value);

/** Opened from 노트함, with their own name and a back arrow instead of the strip. */
export type CollectionSection = 'insight' | 'bucket' | 'note';
export const isCollection = (section: DiaryView): section is CollectionSection =>
  section === 'insight' || section === 'bucket' || section === 'note';

/** The strip: the notebooks used every day, then 노트함. */
export const STRIP = [...SECTION_OPTIONS.filter(option => !isCollection(option.value)), BOX];
const VIEWS = [...STRIP, ...SECTION_OPTIONS.filter(option => isCollection(option.value))];
/** For [ / ]: along the strip, then down the list in 노트함. */
export const VIEW_ORDER: DiaryView[] = VIEWS.map(option => option.value);
export const VIEW_LABELS = VIEWS.map(option => option.label).join('·');
