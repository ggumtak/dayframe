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
export const VIEW_ORDER = SECTION_OPTIONS.map(option => option.value);

// Old links, preferences and backups keep their original value.
export function diarySection(value: unknown): DiarySection | null {
  return value === 'box' ? 'thought' : isDiarySection(value) ? value : null;
}

export const isDiaryView = (value: unknown) => diarySection(value) !== null;

/** Allow for the 3 dp inset, 2 dp gaps and 6 dp on either side of each label. */
export function notebookGrid(width: number, widest: number) {
  const columns = !width || (width - 6 - 4) / 3 >= widest + 12 ? 3 : 2;
  return { columns, labelWidth: (width - 6 - (columns - 1) * 2) / columns - 12 };
}
