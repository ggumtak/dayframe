export type TaskKind = 'focus' | 'check';
export const CHECK_ONLY_TAG = '__df_checkonly';
export function isHiddenTag(name: string) {
  return name.trim().normalize('NFC').toLowerCase() === CHECK_ONLY_TAG;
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
