/** One send per room from the tap until its request runs. Null for a second one meanwhile; the first ends with a call of what it got. */
export function createClaims() {
  const held = new Set<string>();
  return (room: string): (() => void) | null => {
    if (held.has(room)) return null;
    held.add(room);
    let mine = true;
    return () => {
      if (mine) held.delete(room);
      mine = false;
    };
  };
}
