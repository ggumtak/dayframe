import { MAX_INSIGHT_CHARS, sharedWriting } from './model.ts';

/** Shared words go after what is already in the box, never over it. The same share twice is there once. */
export function takeShared(now: { text: string; link: string }, shared: string): { text: string; link: string; cut: boolean } {
  const { text, link = '' } = sharedWriting(shared);
  // One address stands beside the words. A second one stays readable among them.
  const words = link && now.link && now.link !== link ? [text, link].filter(Boolean).join('\n') : text;
  const kept = now.link || link;
  if (!words || now.text.includes(words)) return { text: now.text, link: kept, cut: false };
  const all = now.text.trim() ? now.text.trimEnd() + '\n\n' + words : words;
  return { text: all.slice(0, MAX_INSIGHT_CHARS).replace(/[\uD800-\uDBFF]$/, ''), link: kept, cut: all.length > MAX_INSIGHT_CHARS };
}
