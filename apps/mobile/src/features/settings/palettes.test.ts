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

test('five accents are offered, 파랑 first and by default', () => {
  assert.deepEqual(ACCENTS.map((palette) => palette.label), ['파랑', '남색', '민트', '노랑', '무채색']);
  assert.deepEqual(ACCENTS.map((palette) => palette.id), ['blue', 'indigo', 'teal', 'amber', 'mono']);
  assert.equal(ACCENTS[0].id, DEFAULT_ACCENT);
  assert.equal(DEFAULT_ACCENT, 'blue');
});

test('every earlier accent (골드, 세이지, steel 블루, ivory 모노, 바이올렛 and the older ones) reads back as 파랑', () => {
  for (const retired of RETIRED_ACCENTS) {
    assert.equal(isAccentId(retired), false, retired);
    assert.equal(parseAccent(retired), 'blue', retired);
  }
  assert.deepEqual(
    [...RETIRED_ACCENTS].sort(),
    ['gold', 'green', 'ivory', 'orange', 'pink', 'purple', 'royal', 'sage', 'slate', 'steel'],
  );
  // The ids of the previous look, one by one: a phone that stored any of them now shows 파랑, never a fallback crash.
  for (const id of ['gold', 'sage', 'steel', 'ivory', 'royal']) assert.equal(accentPalette(parseAccent(id)).label, '파랑');
});

const CHROMATIC = ACCENTS.filter((palette) => palette.id !== 'mono');

for (const palette of ACCENTS) {
  const light = toOklch(palette.light.accent);
  const dark = toOklch(palette.dark.accent);

  test(`${palette.label}: a deep fill in the light mode and a lighter fill in the dark mode`, () => {
    assert.ok(light.l < 0.62, `light fill lightness ${light.l.toFixed(2)}`);
    assert.ok(dark.l > 0.62, `dark fill lightness ${dark.l.toFixed(2)}`);
    assert.ok(dark.l > light.l + 0.08);
  });

  test(`${palette.label}: accent text sits on the reading side of the fill`, () => {
    // In the dark mode text is at least as light as the fill; in the light mode at least as deep.
    assert.ok(toOklch(palette.dark.accentText).l >= dark.l, `${palette.dark.accentText} vs ${palette.dark.accent}`);
    assert.ok(toOklch(palette.light.accentText).l <= light.l, `${palette.light.accentText} vs ${palette.light.accent}`);
  });

  test(`${palette.label}: the selected-row wash is quiet (low chroma) in both modes`, () => {
    for (const tone of [palette.light, palette.dark]) {
      assert.ok(toOklch(tone.accentSoft).c < 0.08, `${tone.accentSoft} chroma ${toOklch(tone.accentSoft).c.toFixed(3)}`);
    }
  });
}

for (const palette of CHROMATIC) {
  const light = toOklch(palette.light.accent);
  const dark = toOklch(palette.dark.accent);

  test(`${palette.label}: one clear hue, a signal rather than grey ink`, () => {
    for (const hex of [palette.light.accent, palette.dark.accent, palette.light.accentText, palette.dark.accentText]) {
      assert.ok(toOklch(hex).c > 0.07, `${hex} chroma ${toOklch(hex).c.toFixed(3)}`);
    }
  });

  test(`${palette.label}: the two modes keep one hue`, () => {
    // Warm yellows read yellower as they get lighter, so 앰버's light dark-mode fill sits up to 20° away; the cool
    // accents hold within 8°.
    const limit = palette.id === 'amber' ? 20 : 8;
    assert.ok(Math.abs(dark.h - light.h) < limit, `hue ${light.h.toFixed(1)} → ${dark.h.toFixed(1)}`);
  });
}

test('the mono accent is the neutral ink itself', () => {
  const mono = accentPalette('mono');
  for (const hex of [mono.light.accent, mono.dark.accent, mono.light.accentSoft, mono.dark.accentSoft]) {
    assert.ok(toOklch(hex).c < 0.03, `${hex} chroma ${toOklch(hex).c.toFixed(3)}`);
  }
});

test('the accents stay clear of the overdue red', () => {
  // danger sits near hue 23–26° in both modes (src/theme/tokens.ts); an accent next to it would blur the two meanings.
  for (const palette of CHROMATIC) {
    for (const hex of [palette.light.accent, palette.dark.accent]) {
      const { h } = toOklch(hex);
      assert.ok(h > 55, `${palette.label} ${hex} hue ${h.toFixed(0)}`);
    }
  }
});

test('stored accents are validated on read', () => {
  assert.equal(parseAccent('teal'), 'teal');
  assert.equal(parseAccent('magenta'), DEFAULT_ACCENT);
  assert.equal(parseAccent(null), DEFAULT_ACCENT);
  assert.equal(parseAccent(undefined), DEFAULT_ACCENT);
  assert.equal(isAccentId('indigo'), true);
  assert.equal(isAccentId('toString'), false);
  assert.equal(accentPalette('mono').label, '무채색');
  assert.equal(accentPalette('teal').label, '민트');
});

test('the theme mode follows the system when nothing is stored, and a stored choice is kept', () => {
  assert.equal(DEFAULT_MODE, 'system');
  assert.equal(parseThemeMode(null), 'system');
  assert.equal(parseThemeMode(undefined), 'system');
  assert.equal(parseThemeMode('sepia'), 'system');
  // Someone who picked 라이트 or 다크 (the old default was 다크 without storing anything) keeps exactly that.
  for (const mode of ['system', 'light', 'dark'] as const) assert.equal(parseThemeMode(mode), mode);
  assert.deepEqual(MODE_LABELS, { system: '시스템', light: '라이트', dark: '다크' });
});
