export const SECTION_OPTIONS = [
  { value: 'thought', label: '관찰일기' },
  { value: 'mistake', label: '실수노트' },
  { value: 'insight', label: '깨달음' },
  { value: 'rewrite', label: '우정잉 일기' },
  { value: 'bucket', label: '버킷리스트' },
] as const;

export type DiarySection = (typeof SECTION_OPTIONS)[number]['value'];

export function isDiarySection(value: unknown): value is DiarySection {
  return SECTION_OPTIONS.some(option => option.value === value);
}

export const SECTION_LABELS = SECTION_OPTIONS.map(option => option.label).join('·');

// Keep the original five-section order for Tab and [ / ].
export const WRITING_SECTIONS = SECTION_OPTIONS.filter(option => option.value !== 'insight' && option.value !== 'bucket');
export type WritingSection = (typeof WRITING_SECTIONS)[number]['value'];
