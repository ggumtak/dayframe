import { sharedWriting } from './model.ts';
import type { NoteDraft } from './writingDraftsModel.ts';

/** Shared words go after what is already in the box, never over it. The same share twice is there once. */
export function takeShared(now: { text: string; link: string }, shared: string): { text: string; link: string } {
  const { text, link = '' } = sharedWriting(shared);
  // One address stands beside the words. A second one stays readable among them.
  const words = link && now.link && now.link !== link ? [text, link].filter(Boolean).join('\n') : text;
  const kept = now.link || link;
  if (!words || `\n${now.text}\n`.includes(`\n${words}\n`)) return { text: now.text, link: kept };
  return { text: now.text.trim() ? now.text.trimEnd() + '\n\n' + words : words, link: kept };
}

/** Two texts of one box. One that is there already, whole or as a block of its own, is not put there twice. */
function joinTexts(earlier: string, later: string): string {
  if (!earlier.trim() || later.trim() === earlier.trim()) return later;
  const blocks = (text: string) => `\n\n${text.trim().replace(/[^\S\n]+\n/g, '\n')}\n\n`;
  return later.trim() && !blocks(earlier).includes(blocks(later)) ? earlier.trimEnd() + '\n\n' + later : earlier;
}

/** Whether `now` is still `text` with something added, cut or changed, not other writing. */
function isEdited(text: string, now: string): boolean {
  if (now.includes(text) || text.includes(now.trim())) return true;
  let start = 0, end = 0;
  const shorter = Math.min(text.length, now.length);
  while (start < shorter && text[start] === now[start]) start++;
  while (end < shorter - start && text.at(-1 - end) === now.at(-1 - end)) end++;
  return 2 * (start + end) >= Math.max(text.length, now.length);
}

/** `text` with the shared `part` in it as it reads by now. Null when it is not there as its own part, or no longer that writing. */
function withEdit(text: string, part: string, now: string): string | null {
  const at = part.trim() && now.trim() ? `\n${text}\n`.lastIndexOf(`\n${part}\n`) : -1;
  return at >= 0 && isEdited(part, now) ? text.slice(0, at) + now + text.slice(at + part.length) : null;
}

/**
 * 실행 취소 of 새로 적기. `fresh`: what the boxes held right after it, `now`: what they hold by now. A box nobody touched
 * since gets its text back; what was written meanwhile stays, after it. The shared text both of them have is there once, as it is by now.
 */
export function undoStartOver(before: NoteDraft, fresh: NoteDraft, now: NoteDraft): NoteDraft {
  const back = (name: 'text' | 'moment' | 'meaning') => now[name] === fresh[name] ? before[name] : joinTexts(before[name], now[name]);
  const text = now.text === fresh.text ? before.text : withEdit(before.text, fresh.text, now.text) ?? back('text');
  // Two addresses: the later one stands beside the words, the earlier one stays readable among them.
  const both = !!before.link && !!now.link && now.link !== before.link && now.link !== fresh.link;
  return { ...now, moment: back('moment'), meaning: back('meaning'), text: both ? joinTexts(text, before.link) : text, link: both ? now.link : before.link || (now.link === fresh.link ? '' : now.link) };
}
