import { sharedWriting } from './model.ts';
import type { NoteDraft } from './writingDraftsModel.ts';

/** A box this long still answers. Only a share is ever cut, and the screen says so. */
const MAX_SHARED = 20_000;

/** Shared words go after what is already in the box, never over it. The same share twice is there once. */
export function takeShared(now: { text: string; link: string }, shared: string): { text: string; link: string; cut: boolean } {
  const { text: whole, link = '' } = sharedWriting(shared);
  const cut = whole.length > MAX_SHARED, text = cut ? whole.slice(0, MAX_SHARED).replace(/[\uD800-\uDBFF]$/, '') : whole;
  // One address stands beside the words. A second one stays readable among them.
  const words = link && now.link && now.link !== link ? [text, link].filter(Boolean).join('\n') : text;
  const kept = now.link || link;
  if (!words || `\n${now.text}\n`.includes(`\n${words}\n`)) return { text: now.text, link: kept, cut: false };
  return { text: now.text.trim() ? now.text.trimEnd() + '\n\n' + words : words, link: kept, cut };
}

/** Two texts of one box. Only the very same text is not put there twice. */
function joinTexts(earlier: string, later: string): string {
  if (!earlier.trim() || later.trim() === earlier.trim()) return later;
  return later.trim() ? earlier.trimEnd() + '\n\n' + later : earlier;
}

/**
 * 실행 취소 of 새로 적기. `fresh`: what the boxes held right after it, `now`: what they hold by now. A box nobody touched
 * since gets its text back; what was written meanwhile stays, after it.
 */
export function undoStartOver(before: NoteDraft, fresh: NoteDraft, now: NoteDraft): NoteDraft {
  const back = (name: 'text' | 'moment' | 'meaning') => now[name] === fresh[name] ? before[name] : joinTexts(before[name], now[name]);
  const text = back('text');
  // Two addresses: the later one stands beside the words, the earlier one stays readable among them.
  const both = !!before.link && !!now.link && now.link !== before.link && now.link !== fresh.link;
  return { ...now, moment: back('moment'), meaning: back('meaning'), text: both ? joinTexts(text, before.link) : text, link: both ? now.link : before.link || (now.link === fresh.link ? '' : now.link) };
}
