const HOURS: Record<string, number> = {
  한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10, 열한: 11, 열두: 12,
};
const DIGITS = '영일이삼사오육칠팔구';
const DAY = '오전|오후|새벽|아침|점심|저녁|밤|낮';
/** What may stand behind a time of the day: never 시간, 시리즈, 시작, 한시도. */
const BEHIND = '(?=$|[^\\p{L}\\p{N}]|에|쯤|경|까지|부터|정각|이후|이전|전|로|으로|은|는|이야|이고|예요|이에요)';
const TIME = new RegExp(
  `(?<![\\p{L}\\p{N}])((?:${DAY})\\s*)?(열\\s?한|열\\s?두|다섯|여섯|일곱|여덟|아홉|열|한|두|세|네|\\d{1,2})\\s?시`
  + `(?:(\\s*반)${BEHIND}|\\s*([이삼사오]?\\s?십\\s?[일이삼사오육칠팔구]?|[일이삼사오육칠팔구])\\s?분${BEHIND}|${BEHIND})`, 'gu');

function minutes(words: string): number {
  const [tens, ones] = words.replace(/\s/g, '').split('십');
  return ones === undefined ? DIGITS.indexOf(tens) : (tens ? DIGITS.indexOf(tens) : 1) * 10 + (ones ? DIGITS.indexOf(ones) : 0);
}

/**
 * "오후 세 시 이십 분" → "오후 3시 20분". Speech arrives in words, and quick add reads times of the day in digits only.
 * Durations ("세 시간", "십 분") stay as they are.
 */
export function clockInDigits(spoken: string): string {
  return spoken.replace(TIME, (_, day: string | undefined, hour: string, half: string | undefined, minute: string | undefined) => (
    (day ?? '') + (HOURS[hour.replace(/\s/g, '')] ?? hour) + '시' + (half ? ' 반' : minute ? ` ${minutes(minute)}분` : '')
  ));
}
