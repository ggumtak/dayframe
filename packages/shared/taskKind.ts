export type TaskKind = 'focus' | 'check';
export const CHECK_ONLY_TAG = '__df_checkonly';
// Kept in step with public.is_check_only_tag by the database parity test.
export function isHiddenTag(name: string) {
  return name.trim().normalize('NFC').toLowerCase() === CHECK_ONLY_TAG;
}
export function canonicalTagName(name: string) {
  return isHiddenTag(name) ? CHECK_ONLY_TAG : name;
}
export function visibleTags<T extends { name: string }>(tags: readonly T[]): T[] {
  return tags.filter(tag => !isHiddenTag(tag.name));
}

export function inferTaskKind(input: {
  timed: boolean; durationMinutes: number | null; listDefault: boolean; override?: TaskKind; hasPomodoro?: boolean;
}): TaskKind {
  if (input.hasPomodoro) return 'focus';
  return input.override ?? (input.listDefault === true || (input.timed && !input.durationMinutes) ? 'check' : 'focus');
}
