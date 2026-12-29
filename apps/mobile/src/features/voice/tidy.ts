import type { Added } from './text.ts';

const letters = (text: string) => [...text.replace(/[\s\p{P}\p{S}]+/gu, '')];
/** Two or three words hold nothing to take out. */
const SHORT = 6;
/** So many letters can be nothing but filler, whatever the length. */
const FILLER = 12;

export const worthTidying = (spoken: string) => letters(spoken).length >= SHORT;

/**
 * Whether `tidy` can be `spoken` with only its filler gone. It never adds, so what it says is made of the same letters
 * (a misheard word put right changes a few), and much more than filler is not gone.
 */
export function tidyFits(spoken: string, tidy: string): boolean {
  const from = letters(spoken), to = letters(tidy);
  if (!to.length || to.length > from.length || from.length - to.length > Math.max(FILLER, from.length * 0.4)) return false;
  const left = new Map<string, number>();
  for (const letter of from) left.set(letter, (left.get(letter) ?? 0) + 1);
  let fresh = 0;
  for (const letter of to) {
    const count = left.get(letter) ?? 0;
    if (count) left.set(letter, count - 1);
    else fresh++;
  }
  return fresh <= Math.max(2, to.length * 0.05);
}

/** The spoken words as one stretch, nothing if something was typed between them. */
export function oneStretch(added: readonly Added[]): Added | null {
  const parts = [...added].sort((a, b) => a.at - b.at);
  if (!parts.length) return null;
  return parts.slice(1).reduce<Added | null>((whole, part) => (
    whole && whole.at + whole.text.length === part.at ? { at: whole.at, text: whole.text + part.text, over: whole.over + part.over } : null
  ), parts[0]);
}

/** Puts `to` where the spoken words `from` are, or gives nothing if they are not there as they were. */
export function swapSpoken(added: readonly Added[], from: string, to: string): { start: number; end: number; added: Added[] } | null {
  const spoken = oneStretch(added);
  if (!spoken || spoken.text.trim() !== from) return null;
  const lead = spoken.text.length - spoken.text.trimStart().length;
  const start = spoken.at + lead;
  return {
    start, end: start + from.length,
    added: [{ ...spoken, text: spoken.text.slice(0, lead) + to + spoken.text.slice(lead + from.length) }],
  };
}
