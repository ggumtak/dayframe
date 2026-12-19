// Quick Add copy. New wording here is placeholder text: the copywriter revises it in a separate pass.
export { parseErrorMessage } from './messages.ts';

export const quickAddCopy = {
  /** The date a task gets when none is typed, shown muted so it never reads as a recognized word. */
  defaultDate: (label: string) => `${label} · 기본`,
  /** Leads the row of insertion shortcuts, so they never read as applied values. */
  insertRow: '빠른 입력',
  insertA11y: (label: string) => `${label} 넣기`,
};
