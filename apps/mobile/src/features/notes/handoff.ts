import { noteLines, type NotePage, noteTime } from '../../../../../packages/shared/notes.ts';
import { searchWords } from './list.ts';

const LIMIT = 16_000;
const TITLES = 60;

/** How well a note fits the question. A word also counts without its last letter, as in 여행은 or 여행을. */
function score(page: NotePage, words: readonly string[]) {
  const name = (page.title.value + '\n' + (page.book.value?.title ?? '')).toLowerCase();
  const text = page.text.value.toLowerCase();
  let sum = 0;
  for (const word of words) {
    for (const part of word.length > 2 ? [word, word.slice(0, -1)] : [word]) {
      if (name.includes(part)) { sum += 3; break; }
      if (text.includes(part)) { sum += 1; break; }
    }
  }
  return sum;
}

/**
 * The 자료 record for 에일리: the notes that fit the question best, then the newest, each whole while there is room.
 * The others are named, so she can ask for one. `pages` are live notes, the newest first.
 */
export function notesAttachment(pages: readonly NotePage[], request: string) {
  const words = [...new Set(searchWords(request.replace(/[^\p{L}\p{N}\s]/gu, ' ')))].filter(word => word.length > 1);
  const ranked = pages.map((page, i) => ({ page, i, score: score(page, words) })).sort((a, b) => b.score - a.score || a.i - b.i);
  const about = (page: NotePage) => ({
    title: noteLines(page).heading, book: page.book.value?.title, updated: new Date(noteTime(page)).toISOString().slice(0, 10),
  });
  const names = ranked.map(({ page }) => about(page));
  const build = (texts: readonly { text: string; partial?: true }[], titles: number) => ({
    total: pages.length,
    notes: texts.map((text, i) => ({ ...names[i], ...text })),
    only_titles: names.slice(texts.length, texts.length + titles),
    not_listed: Math.max(0, pages.length - texts.length - titles),
  });
  const size = (texts: Parameters<typeof build>[0], titles = TITLES) => JSON.stringify(build(texts, titles)).length;
  const texts: { text: string; partial?: true }[] = [];
  for (const { page } of ranked) {
    const next = { text: page.text.value };
    if (page.text.value.length > LIMIT || size([...texts, next]) >= LIMIT) break;
    texts.push(next);
  }
  // The best match alone can be too long: its beginning is shared, marked as such.
  if (!texts.length && ranked.length) {
    for (let length = LIMIT; length > 0 && !texts.length; length -= 1000) {
      const part = { text: ranked[0].page.text.value.slice(0, length).replace(/[\uD800-\uDBFF]$/, ''), partial: true as const };
      if (size([part]) < LIMIT) texts.push(part);
    }
  }
  return build(texts, TITLES);
}
