/**
 * The text without spaces and punctuation. What makes a number another one stays: "1.5리터", "-5도", "5,000", "20%", and
 * a gap between two numbers ("3 5" is not 35).
 */
function letters(text: string): string {
  return text.replace(/[\s.,!?…~'"‘’“”·]+/gu, (gap, at: number) => {
    if (!/\d/.test(text[at + gap.length] ?? '')) return '';
    const between = /\d/.test(text[at - 1] ?? '');
    if (between && !/\s/.test(gap)) return gap;
    return (between ? ' ' : '') + ((at ? /\s\.$/ : /^\.$|\s\.$/).test(gap) ? '.' : '');
  });
}
/** Two or three words hold nothing to take out. */
const SHORT = 6;

export const worthTidying = (spoken: string) => [...letters(spoken)].length >= SHORT;

const SOUND = /^(으?음+|흠+|어+|아+|엄)$/;
/** Never missing, except for the wrong half of a correction, and that has none of them. */
const DOUBT = /^(안|못|않|없|아니|아닌|아닐|좀|모르|몰|말고|말아|별로|전혀)|않|없|못하|같/;
const NUMBER = /^([^\p{L}]+|[영공일이삼사오육칠팔구십백천만]+)$/u;
/** "뭐" is often a question, "막" often "just now", "그" often "that one". Those stay. */
const EMPTY_WHAT = /^(딱히|별|그냥|그런|그렇|그래도|암튼|아무튼|어쨌|일단|특별|솔직)/;
const JUST_NOW = /^(도착|일어|끝|왔|온|오|나왔|나온|나가|나오|들어|시작|자려|잠|깼|깨|먹|출발|퇴근|떠|받|샀|하려|했)/;
const THAT_ONE = /^(사람|때|말|날|애|친구|거|것|게|일|후|뒤|전|다음|이야기|얘기|분|남자|여자|생각|정도|쪽|중|이상|이후|이전|대신|만큼|자체|자리)/;
const PARTICLE = /(쯤에는|쯤에|쯤|에서|에는|에|까지|부터|은|는|이|가|을|를|도|로)$/;
const stem = (word: string) => word.replace(PARTICLE, '');

/** How many words from `i` on are nothing but filler. */
function filler(words: readonly string[], i: number): number {
  const word = words[i], next = words[i + 1] as string | undefined, before = words[i - 1] as string | undefined;
  if (SOUND.test(word) || word === '그러니까' || word === '그니까') return 1;
  if (word === '그' && (next === '뭐지' || next === '있잖아')) return 2;
  const blank = !next || SOUND.test(next);
  if (word === '뭐') return next && (EMPTY_WHAT.test(next) || SOUND.test(next)) ? 1 : 0;
  if (word === '막') return next && !JUST_NOW.test(next) ? 1 : 0;
  if (word === '그') return next && !THAT_ONE.test(next) ? 1 : 0;
  return word === '있잖아' && (!before || SOUND.test(before)) && !blank ? 1 : 0;
}

/** The words from `i` on that only say again, or put right, what comes after them: where the talk goes on. */
function restarts(words: readonly string[], i: number): number[] {
  const over = (at: number) => { while (at < words.length && SOUND.test(words[at])) at++; return at; };
  const found: number[] = [];
  for (let size = 1; size <= 3; size++) {
    const said = words.slice(i, i + size);
    if (said.length < size) break;
    const again = (at: number) => words.slice(at, at + size);
    let at = over(i + size);
    if (again(at).join(' ') === said.join(' ') && !said.every((word) => NUMBER.test(word))) found.push(at);
    const marker = words[at];
    if (size > 2 || (marker !== '아니' && marker !== '그러니까' && marker !== '그니까')) continue;
    at = over(at + 1);
    const right = again(at);
    if (right.length < size || right.join(' ') === said.join(' ') || [...said, ...right].some((word) => DOUBT.test(word))) continue;
    const last = said[size - 1], fixed = right[size - 1];
    const same = stem(last) === stem(fixed);
    // "아홉 시 아니 열 시" ends in the same word, "지우가 아니 지수가" in the same letter.
    if (marker === '아니' ? (size > 1 ? same : last.length > 1 && fixed.length > 1 && last.at(-1) === fixed.at(-1))
      // "여섯 시에 그러니까 여섯 시쯤에": the same words, only the ending differs.
      : size > 1 && same && said[0] === right[0]) found.push(at);
  }
  return found;
}

/**
 * Whether `tidy` is `spoken` word for word, with nothing missing but filler sounds, immediate repeats and the wrong half
 * of a correction. No new word may appear, also not a misheard one put right. Numbers are the same to the last sign.
 */
export function tidyFits(spoken: string, tidy: string): boolean {
  if (/[^\p{L}\p{N}\s.,!?…~'"‘’“”·]/u.test(tidy.replace(/./gsu, (sign) => spoken.includes(sign) ? '' : sign))) return false;
  const words = spoken.split(/\s+/).map(letters).filter(Boolean);
  const answer = letters(tidy);
  if (!answer) return false;
  // For every word, how much of the answer may be used up before it.
  const reached = words.map(() => new Set<number>());
  const end = new Set<number>();
  const at = (i: number) => i < words.length ? reached[i] : end;
  if (!words.length) return false;
  reached[0].add(0);
  words.forEach((word, i) => {
    if (!reached[i].size) return;
    const skips = restarts(words, i);
    const empty = filler(words, i);
    if (empty) skips.push(i + empty);
    for (const used of reached[i]) {
      const next = (/\d/.test(answer[used - 1] ?? '') && /^\.?\d/.test(word) ? ' ' : '') + word;
      if (answer.startsWith(next, used)) at(i + 1).add(used + next.length);
      for (const to of skips) at(to).add(used);
    }
  });
  return end.has(answer.length);
}
