import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

import { Temporal as plain } from '@js-temporal/polyfill';

import { fixedFormatter, withFixedZones } from './fixedZones.ts';

// The same library a second time (its CommonJS copy), loaded the way the app loads it.
const load = createRequire(import.meta.url);
const System = Intl.DateTimeFormat;
const { supportedValuesOf } = Intl;
const { toLocaleDateString } = Date.prototype;
let asked = 0;
let fast!: typeof plain;
withFixedZones(() => ({ Temporal: fast = load('@js-temporal/polyfill').Temporal }));

const options = {
  hour12: false, era: 'short', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
} as const;
const words = (text: string) => text.split(/[^\w]+/).map((part, i) => i === 3 ? part[0] : Number(part) % (i === 4 ? 24 : Infinity));
const BOUNDARY = Date.UTC(1988, 9, 8, 17);
const times = [
  0, 1, 999, BOUNDARY - 1, BOUNDARY, BOUNDARY + 1, Date.UTC(2024, 1, 29, 14, 59, 59, 999), Date.UTC(2024, 1, 29, 15),
  Date.UTC(2026, 11, 31, 14, 59, 59), Date.UTC(2026, 11, 31, 15), -1, Date.UTC(1950, 5, 1), Date.UTC(1987, 6, 1), Date.UTC(9998, 11, 31),
  ...Array.from({ length: 6000 }, (_, i) => Math.round(Date.UTC(1986, 0) + i * 86_400_000 * 9.7371 + i * 1234.567)),
];

test('the stand-in writes what the system writes', () => {
  for (const zone of ['asia/seoul', 'utc']) {
    const system = new System('en-us', { ...options, timeZone: zone });
    const own = fixedFormatter(zone, () => { asked += 1; return system; })!;
    for (const ms of times) assert.deepEqual(words(own.format(ms)), words(system.format(ms)), zone + ' ' + ms);
    assert.equal(own.resolvedOptions().timeZone.toLowerCase(), zone);
  }
  assert.ok(asked > 0, 'times before the last change ask the system');
  assert.equal(fixedFormatter('america/new_york', () => assert.fail()), undefined);
  assert.equal(fixedFormatter('constructor', () => assert.fail()), undefined);
});

test('Temporal answers the same as without it, in Seoul, UTC and elsewhere', () => {
  for (const zone of ['Asia/Seoul', 'asia/seoul', 'UTC', 'America/New_York', 'Asia/Calcutta', '+09:00']) {
    const all = zone === 'Asia/Seoul' ? times : times.slice(0, 400);
    for (const ms of all) {
      const [a, b] = [plain, fast].map(T => {
        const at = T.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone);
        const local = at.toPlainDateTime();
        return [at.toString(), at.startOfDay().toString(), at.hoursInDay, local.toZonedDateTime(zone).toString(), local.toPlainDate().toZonedDateTime(zone).epochMilliseconds];
      });
      assert.deepEqual(b, a, zone + ' ' + ms);
    }
  }
  assert.throws(() => fast.Now.zonedDateTimeISO('Mars/Base'), RangeError);
  assert.equal(fast.ZonedDateTime.from('1988-10-09T02:30:00[Asia/Seoul]').toString(), plain.ZonedDateTime.from('1988-10-09T02:30:00[Asia/Seoul]').toString());
});

test('a date for the screen is still written by the system', () => {
  const date = '2026-12-25T15:04:05[Asia/Seoul]';
  assert.equal(fast.ZonedDateTime.from(date).toLocaleString('ko-KR'), plain.ZonedDateTime.from(date).toLocaleString('ko-KR'));
  assert.equal(fast.PlainDate.from('2026-12-25').toLocaleString('en-US', { era: 'short' }), plain.PlainDate.from('2026-12-25').toLocaleString('en-US', { era: 'short' }));
});

test('nothing stays replaced, also when loading fails', () => {
  const same = () => {
    assert.equal(Intl.DateTimeFormat, System);
    assert.equal(Intl.supportedValuesOf, supportedValuesOf);
    assert.equal(Date.prototype.toLocaleDateString, toLocaleDateString);
  };
  same();
  assert.throws(() => withFixedZones(() => { throw new Error('broken'); }), /broken/);
  same();
});
