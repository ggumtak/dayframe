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
  // A well-known pair: #767676 on white is the lightest grey that passes 4.5:1.
  assert.ok(contrastRatio('#767676', '#FFFFFF') >= 4.5);
  assert.ok(contrastRatio('#777777', '#FFFFFF') < 4.5);
  assert.equal(contrastRatio('#123456', '#ABCDEF'), contrastRatio('#ABCDEF', '#123456'));
  assert.throws(() => relativeLuminance('blue'));
});

test('five accents are offered, 골드 first and by default, 바이올렛 kept last', () => {
  assert.deepEqual(ACCENTS.map((palette) => palette.label), ['골드', '세이지', '블루', '모노', '바이올렛']);
  assert.deepEqual(ACCENTS.map((palette) => palette.id), ['gold', 'sage', 'steel', 'ivory', 'royal']);
  assert.equal(ACCENTS[0].id, DEFAULT_ACCENT);
  assert.equal(DEFAULT_ACCENT, 'gold');
});

test('every earlier accent (파랑, 청록, 보라, 슬레이트, 초록, 주황, 분홍) reads back as 골드', () => {
  for (const retired of RETIRED_ACCENTS) {
    assert.equal(isAccentId(retired), false);
    assert.equal(parseAccent(retired), 'gold');
  }
  assert.deepEqual([...RETIRED_ACCENTS].sort(), ['blue', 'green', 'orange', 'pink', 'purple', 'slate', 'teal']);
});

for (const palette of ACCENTS) {
  const light = toOklch(palette.light.accent);
  const dark = toOklch(palette.dark.accent);

  test(`${palette.label}: muted in both modes (low chroma, a thin line of ink rather than a signal)`, () => {
    // 바이올렛 is the one saturated accent, kept so an earlier stored choice reads back as itself (palettes.ts).
    if (palette.id === 'royal') return;
    for (const tone of [palette.light, palette.dark]) {
      for (const hex of [tone.accent, tone.accentText]) assert.ok(toOklch(hex).c < 0.11, `${hex} chroma ${toOklch(hex).c.toFixed(3)}`);
      assert.ok(toOklch(tone.accentSoft).c < 0.04, `${tone.accentSoft} chroma ${toOklch(tone.accentSoft).c.toFixed(3)}`);
    }
  });

  test(`${palette.label}: a light fill at night and a deep fill on paper`, () => {
    assert.ok(dark.l > 0.7, `dark fill lightness ${dark.l.toFixed(2)}`);
    assert.ok(light.l < 0.56, `light fill lightness ${light.l.toFixed(2)}`);
    assert.ok(dark.l > light.l + 0.2);
  });

  test(`${palette.label}: accent text sits on the reading side of the fill`, () => {
    // At night text is at least as light as the fill; on paper at least as deep.
    assert.ok(toOklch(palette.dark.accentText).l >= dark.l, `${palette.dark.accentText} vs ${palette.dark.accent}`);
    assert.ok(toOklch(palette.light.accentText).l <= light.l, `${palette.light.accentText} vs ${palette.light.accent}`);
  });

  test(`${palette.label}: the two modes keep one hue where the accent has one`, () => {
    // 모노 is monochrome (green ink on paper, ivory at night), so only chromatic accents are held to one hue.
    if (palette.id === 'ivory') return;
    assert.ok(Math.abs(dark.h - light.h) < 8, `hue ${light.h.toFixed(1)} → ${dark.h.toFixed(1)}`);
  });
}

test('the accents stay clear of the overdue red', () => {
  // danger sits near hue 32–36° in both modes (src/theme/tokens.ts); an accent next to it would blur the two meanings.
  for (const palette of ACCENTS) {
    for (const hex of [palette.light.accent, palette.dark.accent]) {
      const { c, h } = toOklch(hex);
      if (c < 0.03) continue;
      assert.ok(h > 70, `${palette.label} ${hex} hue ${h.toFixed(0)}`);
    }
  }
});

test('stored accents are validated on read', () => {
  assert.equal(parseAccent('steel'), 'steel');
  assert.equal(parseAccent('magenta'), DEFAULT_ACCENT);
  assert.equal(parseAccent(null), DEFAULT_ACCENT);
  assert.equal(parseAccent(undefined), DEFAULT_ACCENT);
  assert.equal(isAccentId('sage'), true);
  assert.equal(isAccentId('toString'), false);
  assert.equal(accentPalette('ivory').label, '모노');
  // 바이올렛 was the default of an earlier look: a phone that stored it keeps it.
  assert.equal(parseAccent('royal'), 'royal');
  assert.equal(accentPalette('royal').label, '바이올렛');
});

test('the theme mode is 다크 when nothing is stored, and a stored choice is kept', () => {
  assert.equal(DEFAULT_MODE, 'dark');
  assert.equal(parseThemeMode(null), 'dark');
  assert.equal(parseThemeMode(undefined), 'dark');
  assert.equal(parseThemeMode('sepia'), 'dark');
  for (const mode of ['system', 'light', 'dark'] as const) assert.equal(parseThemeMode(mode), mode);
  assert.deepEqual(MODE_LABELS, { system: '시스템', light: '라이트', dark: '다크' });
});
