import type { AskChoice } from './askRuntime';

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

export const sameChoice = (a: AskChoice, b: AskChoice) => a.attachment === b.attachment && a.shareWriting === b.shareWriting;

/** Whether the box still holds what a send took from it: anything else in it was written since. */
export function stillTaken(taken: { room: string; text: string }, now: { room: string; text?: string }): boolean {
  return now.room === taken.room && now.text?.trim() === taken.text;
}
