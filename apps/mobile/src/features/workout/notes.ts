export type NoteLine = { week?: string; text: string };

const mark = String.raw`(?:\d{1,2}(?:\s*[~–-]\s*\d{1,2})?\s*주(?:차(?![가-힣])|(?=\s*[:：)]))|W\d{1,2}(?=\W|$))`;
const week = new RegExp('^' + mark, 'i');
const start = new RegExp('(^|[\\s,/|·;])(?=' + mark + ')', 'gi');
const edge = /^[\s,/|·;]+|[\s,/|·;]+$/g;

/**
 * A note often holds the plan of every week in one run. Give each week its own line, so today's can be found.
 * Nothing here knows which week it is, and no word is dropped.
 */
export function noteLines(note: string): NoteLine[] {
  return note.split('\n').flatMap(raw => {
    const line = raw.trim();
    if (!line) return [];
    const parts: string[] = [];
    let from = 0;
    const marks = [...line.matchAll(start)];
    // One week named in passing is not a list of weeks.
    if (marks.length > 1) for (const match of marks) {
      const at = match.index + match[1].length;
      const part = line.slice(from, at).replace(edge, '');
      // "1주차, 2주차: ..." is one plan for two weeks.
      if (!part || part.replace(week, '').replace(edge, '') === '') continue;
      parts.push(part);
      from = at;
    }
    parts.push(line.slice(from).replace(edge, ''));
    return parts.filter(Boolean).map(text => {
      const name = week.exec(text)?.[0];
      const rest = name ? text.slice(name.length).replace(/^\s*[:：)]?\s*/, '') : '';
      return name && rest ? { week: name, text: rest } : { text };
    });
  });
}

/** About how many lines the note takes. Hangul is as wide as the type is tall, the rest about half of it. */
export function noteRows(lines: NoteLine[], width: number, size: number) {
  const units = (text: string) => Array.from(text).reduce((sum, c) => sum + (c > '\u1100' ? 0.92 : 0.56), 0);
  return lines.reduce((sum, { week, text }) => sum + Math.max(1, Math.ceil(units((week ?? '') + ' ' + text) * size / width)), 0);
}
