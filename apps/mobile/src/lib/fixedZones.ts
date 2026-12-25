// Temporal asks the system's date formatter for the clock of a time zone, on every single lookup. On Android each question
// leaves JavaScript for Java, about 170 times before the first list. Seoul and UTC need no question: their clocks have
// not changed since the time below, so adding a number is exact.
const HOUR = 3_600_000;
const zones = new Map([
  ['asia/seoul', { id: 'Asia/Seoul', offset: 9 * HOUR, since: Date.UTC(1988, 9, 8, 17) }], // the end of the last summer time
  ['utc', { id: 'UTC', offset: 0, since: 0 }],
]);
const LAST = Date.UTC(9999, 0);

/** Stands in for the formatter Temporal makes for `zone`, with the same text. Older times still go to the real one. */
export function fixedFormatter(zone: string, real: () => Intl.DateTimeFormat) {
  const fixed = zones.get(zone);
  if (!fixed) return undefined;
  const { id, offset, since } = fixed;
  let system: Intl.DateTimeFormat | undefined;
  return {
    format(ms: number) {
      if (!(ms >= since && ms < LAST)) return (system ??= real()).format(ms);
      const at = new Date(ms + offset);
      return `${at.getUTCMonth() + 1}/${at.getUTCDate()}/${at.getUTCFullYear()} A, ${at.getUTCHours()}:${at.getUTCMinutes()}:${at.getUTCSeconds()}`;
    },
    resolvedOptions: () => ({ timeZone: id }),
  };
}

/**
 * Runs `load`, which must load Temporal for the first time, so that Temporal keeps the formatters above for itself.
 * Everything is back as it was afterwards: the rest of the app gets the system's own `Intl`.
 */
/* eslint-disable no-extend-native -- put back in the same call */
export function withFixedZones(load: () => { Temporal: typeof import('@js-temporal/polyfill').Temporal }) {
  const System = Intl.DateTimeFormat;
  const { supportedValuesOf } = Intl;
  const { toLocaleDateString } = Date.prototype;
  function Formatter(locale?: string, options?: Intl.DateTimeFormatOptions) {
    const real = () => new System(locale, options);
    // Only Temporal's own question has an era; a date for the screen is written by the system.
    return (locale === 'en-us' && options?.era === 'short' && fixedFormatter(options.timeZone ?? '', real)) || real();
  }
  Formatter.prototype = System.prototype;
  Formatter.supportedLocalesOf = System.supportedLocalesOf;
  try {
    Intl.DateTimeFormat = Formatter as unknown as typeof Intl.DateTimeFormat;
    // Known names need no check. Others are still checked with the system.
    Intl.supportedValuesOf = () => [...zones.values()].map(({ id }) => id);
    // On import Temporal formats a date to test the Indian national calendar, which the app never uses.
    Date.prototype.toLocaleDateString = () => '';
    load().Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO('UTC');
  } finally {
    Intl.DateTimeFormat = System;
    if (supportedValuesOf) Intl.supportedValuesOf = supportedValuesOf;
    else delete (Intl as { supportedValuesOf?: unknown }).supportedValuesOf;
    Date.prototype.toLocaleDateString = toLocaleDateString;
  }
}
