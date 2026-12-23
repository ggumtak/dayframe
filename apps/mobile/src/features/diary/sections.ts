export const SECTION_OPTIONS = [
  { value: 'thought', label: '관찰일기' },
  { value: 'mistake', label: '실수노트' },
  { value: 'insight', label: '깨달음' },
  { value: 'rewrite', label: '우정잉 일기' },
  { value: 'bucket', label: '버킷리스트' },
  { value: 'note', label: '자유노트' },
] as const;

export type DiarySection = (typeof SECTION_OPTIONS)[number]['value'];

export function isDiarySection(value: unknown): value is DiarySection {
  return SECTION_OPTIONS.some(option => option.value === value);
}

export const SECTION_LABELS = SECTION_OPTIONS.map(option => option.label).join('·');

/** Opened from 모아보기, with their own name and a back arrow instead of the strip. */
export type CollectionSection = 'insight' | 'bucket' | 'note';
export const isCollection = (section: DiarySection): section is CollectionSection =>
  section === 'insight' || section === 'bucket' || section === 'note';

// Keep the original section order for [ / ].
export const WRITING_SECTIONS = SECTION_OPTIONS.filter(option =>
  option.value !== 'insight' && option.value !== 'bucket' && option.value !== 'note');
export type WritingSection = (typeof WRITING_SECTIONS)[number]['value'];
