import { joinTexts } from '../diary/editDraftsModel.ts';
import { type InsightExtras, sharedWriting } from './model.ts';

/** A box this long still answers. Only a share is ever cut, and the screen says so. */
const MAX_SHARED = 20_000;

/** Shared words go after what is already in the box, never over it. The same share twice is there once. */
export function takeShared(now: { text: string; link: string }, shared: string): { text: string; link: string; cut: boolean } {
  const { text: whole, link = '' } = sharedWriting(shared);
  const cut = whole.length > MAX_SHARED, text = cut ? whole.slice(0, MAX_SHARED).replace(/[\uD800-\uDBFF]$/, '') : whole;
  // One address stands beside the words. A second one stays readable among them.
  const words = link && now.link && now.link !== link ? [text, link].filter(Boolean).join('\n') : text;
  const kept = now.link || link;
  if (!words || now.text.includes(words)) return { text: now.text, link: kept, cut: false };
  return { text: now.text.trim() ? now.text.trimEnd() + '\n\n' + words : words, link: kept, cut };
}

export interface Capture { text: string; link: string; more: Pick<InsightExtras, 'moment' | 'meaning'> }

/**
 * 실행 취소 of 새로 적기. `fresh`: what the boxes held right after it, `now`: what they hold by now. A box nobody touched
 * since gets its text back; what was written meanwhile stays, after it.
 */
export function undoStartOver(before: Capture, fresh: Capture, now: Capture): Capture {
  const back = (old = '', then = '', current = '') => current === then ? old : joinTexts(old, current);
  const more = { moment: back(before.more.moment, fresh.more.moment, now.more.moment), meaning: back(before.more.meaning, fresh.more.meaning, now.more.meaning) };
  const text = back(before.text, fresh.text, now.text);
  // Two addresses: the later one stands beside the words, the earlier one stays readable among them.
  const both = !!before.link && !!now.link && now.link !== before.link && now.link !== fresh.link;
  return { text: both ? joinTexts(text, before.link) : text, link: both ? now.link : before.link || (now.link === fresh.link ? '' : now.link), more };
}
