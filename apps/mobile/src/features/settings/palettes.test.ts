import assert from 'node:assert/strict';
import { test } from 'node:test';

import { toOklch } from '../../theme/color.ts';

import { contrastRatio, relativeLuminance } from './contrast.ts';
import {
  ACCENTS, DEFAULT_ACCENT, DEFAULT_MODE, accentPalette, isAccentId, MODE_LABELS, parseAccent, parseThemeMode, RETIRED_ACCENTS,
} from './palettes.ts';

test('contrast ratio matches the WCAG reference points', () => {
  assert.equal(relativeLuminance('#000000'), 0);
  assert.equal(relativeLuminance('#FFFFFF'), 1);
  assert.equal(contrastRatio('#000000', '#FFFFFF'), 21);
  assert.equal(contrastRatio('#777777', '#777777'), 1);
  assert.ok(contrastRatio('#767676', '#FFFFFF') >= 4.5);
  assert.ok(contrastRatio('#777777', '#FFFFFF') < 4.5);
  assert.equal(contrastRatio('#123456', '#ABCDEF'), contrastRatio('#ABCDEF', '#123456'));
  assert.throws(() => relativeLuminance('blue'));
});

test('five RPG accents are offered, 아케인 퍼플 (royal) first and by default', () => {
  assert.deepEqual(ACCENTS.map((palette) => palette.label), ['아케인 퍼플', '황금 기사', '에메랄드', '사파이어', '문라이트']);
  assert.deepEqual(ACCENTS.map((palette) => palette.id), ['royal', 'gold', 'sage', 'steel', 'ivory']);
  assert.equal(ACCENTS[0].id, DEFAULT_ACCENT);
  assert.equal(DEFAULT_ACCENT, 'royal');
});

test('retired legacy accents read back as default 아케인 퍼플', () => {
  for (const retired of RETIRED_ACCENTS) {
    assert.equal(isAccentId(retired), false);
    assert.equal(parseAccent(retired), 'royal');
  }
  assert.deepEqual([...RETIRED_ACCENTS].sort(), ['blue', 'green', 'orange', 'pink', 'purple', 'slate', 'teal']);
});

for (const palette of ACCENTS) {
  const light = toOklch(palette.light.accent);
  const dark = toOklch(palette.dark.accent);

  test(`${palette.label}: bright fill in dark mode and rich deep fill in light mode`, () => {
    assert.ok(dark.l > 0.7, `dark fill lightness ${dark.l.toFixed(2)}`);
    assert.ok(light.l < 0.56, `light fill lightness ${light.l.toFixed(2)}`);
    assert.ok(dark.l > light.l + 0.2);
  });

  test(`${palette.label}: accent text sits on the reading side of the fill`, () => {
    assert.ok(toOklch(palette.dark.accentText).l >= dark.l, `${palette.dark.accentText} vs ${palette.dark.accent}`);
    assert.ok(toOklch(palette.light.accentText).l <= light.l, `${palette.light.accentText} vs ${palette.light.accent}`);
  });
}

test('stored accents are validated on read', () => {
  assert.equal(parseAccent('royal'), 'royal');
  assert.equal(parseAccent('gold'), 'gold');
  assert.equal(parseAccent('steel'), 'steel');
  assert.equal(parseAccent('magenta'), DEFAULT_ACCENT);
  assert.equal(parseAccent(null), DEFAULT_ACCENT);
  assert.equal(parseAccent(undefined), DEFAULT_ACCENT);
  assert.equal(isAccentId('sage'), true);
  assert.equal(isAccentId('toString'), false);
  assert.equal(accentPalette('ivory').label, '문라이트');
});

test('the theme mode is 다크 when nothing is stored, and a stored choice is kept', () => {
  assert.equal(DEFAULT_MODE, 'dark');
  assert.equal(parseThemeMode(null), 'dark');
  assert.equal(parseThemeMode(undefined), 'dark');
  assert.equal(parseThemeMode('sepia'), 'dark');
  for (const mode of ['system', 'light', 'dark'] as const) assert.equal(parseThemeMode(mode), mode);
  assert.deepEqual(MODE_LABELS, { system: '시스템', light: '라이트', dark: '다크' });
});
