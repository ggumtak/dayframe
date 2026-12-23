/** The list (`scope` of 목록) where tasks just made by 메모 정리 can all be seen: their one list, or 전체 for several. */
export function savedScope(projectIds: readonly (string | null)[]): string {
  const places = new Set(projectIds.map((id) => id ?? 'inbox'));
  return places.size === 1 ? [...places][0] : 'all';
}
