export type NoteLine = { week?: string; text: string };

// The weeks a plan is for: 1주차, 1·4주, 3~5주차, 1주차/2주차, W1-2. A slash with spaces around it parts two plans, so
// between bare numbers only a tight one joins weeks. Keyboards have several middle dots.
const between = String.raw`(?:\s*[·ㆍ・•‧∙,~–-]\s*|\s*및\s*|[.\/])`;
const unit = String.raw`\s*주차?`;
const numbered = String.raw`\d{1,2}(?:(?:${unit}(?:${between}|\s*\/\s*)|${between})\d{1,2})*${unit}`;
const lettered = String.raw`W\d{1,2}(?:[·ㆍ・•‧∙,\/~–-]W?\d{1,2}(?!\d|\s*[x×*회세.@%])|\s*[·ㆍ・•‧∙,\/~–-]\s*W\d{1,2})*`;
// What follows has to be the plan itself. 주 alone also counts time: 2주 동안, 3주 뒤.
const heading = new RegExp(String.raw`(?<=^|[\s,\/|·ㆍ・•‧∙;])(?<!(?:RPE|RIR|[x×*@])\s*)(?:${numbered}|${lettered})`
  + String.raw`(?=\s*[:：]\s*\S|\s+(?!동안|이상|이하|정도|연속|간격|까지|부터|마다|이내|뒤|후|전|간|째|내|쉬)[^\s:：,\/|·ㆍ・•‧∙;~–])`, 'gi');
const anyWeek = /\d\s*주|(?<![a-z\d])W\s?\d/gi;
const separators = String.raw`[\s,\/|·ㆍ・•‧∙;]`;
const tail = new RegExp(separators + '+$');
// "3 / 4주차": the 3 may be a week or a count.
const looseNumber = new RegExp(String.raw`(?:^|${separators})(\d{1,2})$`);
const counted = /(?:RPE|RIR|[x×*@])\s*\d{1,2}$/i;
const lastWeek = 24;

const marks = (week: string) => new Set(week.match(/[·ㆍ・•‧∙.,\/~–-]|및/g));
/** A mark with whether spaces stand around it, as 3·5 and 5회 · 6회 use it for different things. A comma is one either way. */
const joint = (text: string) => (/[^\s\d]/.exec(text)?.[0] ?? ' ') + (/\s/.test(text) && !text.includes(',') ? ' ' : '');
/** The mark between weeks that share one 주, or '' when each has its own. */
const bare = (week: string) => { const at = /\d(\s*(?:[·ㆍ・•‧∙.,\/~–-]|및)\s*)\d/.exec(week); return at ? joint(at[1]) : ''; };
type Plan = { from: number; body: number; week: string };

/** Where each week's plan starts, or nothing when any part of the line can be read in another way. */
function plans(line: string): Plan[] | undefined {
  const found: Plan[] = [], gaps = new Set<string>();
  for (const match of line.matchAll(heading)) {
    const [week] = match, from = match.index;
    const before = line.slice(0, from), said = before.replace(tail, '');
    const gap = before.slice(said.length);
    const weeks = week.match(/\d+/g)!.map(Number);
    if (weeks.some((n, i) => n < 1 || n > lastWeek || (i > 0 && n <= weeks[i - 1])) || marks(week).size > 1) return;
    const loose = looseNumber.exec(said);
    if (loose && +loose[1] <= lastWeek && !counted.test(said)) return;
    const depth = (said.match(/[([{]/g) ?? []).length - (said.match(/[)\]}]/g) ?? []).length;
    if (depth) return;
    const body = from + week.length + /^\s*[:：]?\s*/.exec(line.slice(from + week.length))![0].length;
    if (said) {
      const spaced = !gap.trim();
      if (spaced) {
        // Only a space before it: a list of weeks could have begun with the plan before, and 주 could be a word of it.
        if (weeks.length > 1 || (!/[:：]\s*$/.test(line.slice(from, body)) && !/차$|^W/i.test(week))) return;
        if (!found.length && !/[.!?)]$/.test(said)) return;
      } else if (bare(week) && !/^[\/|;]$/.test(gap.trim()) && !found.some(p => bare(p.week) === bare(week))) {
        // "5회, 3·4주차": the 3 is a week for certain only when a list before it was written the same way.
        return;
      }
      gaps.add(joint(gap));
    }
    found.push({ from, body, week });
  }
  // The same mark parts the plans and joins the weeks: "4x8/3/4주차".
  if (found.some(p => gaps.has(bare(p.week)))) return;
  // A week that is not one of these headings makes the rest a guess.
  const known = (at: number) => found.some(p => at >= p.from && at < p.from + p.week.length);
  if (!found.length || [...line.matchAll(anyWeek)].some(match => !known(match.index))) return;
  return found.length > 1 || !found[0].from ? found : undefined;
}

/**
 * A note often holds the plan of every week in one run. Give each plan its own line, so today's can be found.
 * Nothing here knows which week it is. The words stay as they were written, in order, and a line that is not certain
 * to be such a list stays whole: a wrong split would show a wrong plan.
 */
export function noteLines(note: string): NoteLine[] {
  return note.split('\n').flatMap(raw => {
    const line = raw.trim();
    if (!line) return [];
    const found = plans(line);
    if (!found) return [{ text: line }];
    const lead = line.slice(0, found[0].from).replace(tail, '');
    const rows = found.map(({ body, week }, i) => ({ week, text: line.slice(body, found[i + 1]?.from).replace(tail, '') }));
    if (rows.some(row => !row.text)) return [{ text: line }];
    return lead ? [{ text: lead }, ...rows] : rows;
  });
}

/** Weekly plans, or more than a line or two: what a rest does not need on screen. */
export function longText(lines: NoteLine[], width: number, size: number) {
  return lines.some(line => line.week) || noteRows(lines, width, size) > 2;
}

/** About how many lines the words take. Hangul is as wide as the type is tall, the rest about half of it. */
export function noteRows(lines: NoteLine[], width: number, size: number) {
  const units = (text: string) => Array.from(text).reduce((sum, c) => sum + (c > '\u1100' ? 0.88 : c === ' ' ? 0.27 : 0.5), 0);
  return lines.reduce((sum, { week, text }) => sum + (week ? week + ' ' + text : text).split('\n')
    .reduce((rows, row) => rows + Math.max(1, Math.ceil(units(row) * size / width)), 0), 0);
}
