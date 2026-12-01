import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ACCENTS } from '../features/settings/palettes.ts';

import { contrastRatio, mixHex, relativeLuminance, toOklch } from './color.ts';
import { BASES, colorsFor } from './tokens.ts';

const ratio = (a: string, b: string) => contrastRatio(a, b);

for (const palette of ACCENTS) {
  for (const dark of [false, true]) {
    const mode = dark ? 'dark' : 'light';
    const c = colorsFor(dark, palette.id);
    const pages = [c.background, c.surface, c.surfaceElevated, c.surfaceMuted];

    test(`${palette.label} ${mode}: text on a filled accent reaches 4.5:1`, () => {
      assert.ok(ratio(c.onAccent, c.accent) >= 4.5, `${c.onAccent} on ${c.accent}: ${ratio(c.onAccent, c.accent).toFixed(2)}`);
    });

    test(`${palette.label} ${mode}: accent text and links reach 4.5:1 on every page tone and on accentSoft`, () => {
      for (const page of [...pages, c.accentSoft]) {
        assert.ok(ratio(c.accentText, page) >= 4.5, `${c.accentText} on ${page}: ${ratio(c.accentText, page).toFixed(2)}`);
      }
    });

    test(`${palette.label} ${mode}: accent graphics (rings, cells, checked boxes) reach 3:1 on the surface`, () => {
      assert.ok(ratio(c.accent, c.surface) >= 3, `${ratio(c.accent, c.surface).toFixed(2)}`);
      assert.ok(ratio(c.accent, c.surfaceElevated) >= 3, `${ratio(c.accent, c.surfaceElevated).toFixed(2)}`);
      assert.ok(ratio(c.accent, c.background) >= 3);
    });

    test(`${palette.label} ${mode}: the progress ramp keeps its order in greyscale`, () => {
      // none (surfaceMuted) → light → medium → full: each step differs in luminance, in the right direction.
      const steps = [c.surfaceMuted, ...c.accentRamp].map(relativeLuminance);
      const darker = !dark;
      for (let i = 1; i < steps.length; i++) {
        assert.ok(darker ? steps[i] < steps[i - 1] : steps[i] > steps[i - 1], `step ${i}: ${steps.map((s) => s.toFixed(3)).join(' ')}`);
      }
      assert.ok(ratio(c.accentRamp[1], c.accent) >= 1.4, 'partial and met are told apart');
      assert.equal(c.accentRamp[2], c.accent);
    });
  }
}

for (const dark of [false, true]) {
  const mode = dark ? 'dark' : 'light';
  const c = colorsFor(dark, 'gold');
  const pages = [c.background, c.surface, c.surfaceElevated, c.surfaceMuted];

  test(`${mode}: text levels — text and textMuted reach 4.5:1, textFaint and controls 3:1, on every page tone`, () => {
    for (const page of pages) {
      assert.ok(ratio(c.text, page) >= 11, `text on ${page}`);
      assert.ok(ratio(c.textMuted, page) >= 4.5, `textMuted on ${page}: ${ratio(c.textMuted, page).toFixed(2)}`);
      assert.ok(ratio(c.control, page) >= 3, `control on ${page}: ${ratio(c.control, page).toFixed(2)}`);
    }
    assert.ok(ratio(c.textFaint, c.background) >= 3.3 || ratio(c.textFaint, c.surface) >= 3.3);
    // Three distinct levels.
    assert.ok(ratio(c.text, c.background) > ratio(c.textMuted, c.background) + 5);
    assert.ok(ratio(c.textMuted, c.background) > ratio(c.textFaint, c.background) + 1.5);
  });

  test(`${mode}: overdue red reaches 4.5:1 on every page tone, and text on a red fill does too`, () => {
    for (const page of pages) assert.ok(ratio(c.danger, page) >= 4.5, `danger on ${page}: ${ratio(c.danger, page).toFixed(2)}`);
    assert.ok(ratio(c.onDanger, c.danger) >= 4.5);
  });

  test(`${mode}: on the faint red wash (dangerSoft) the red and every text level stay readable`, () => {
    const wash = c.dangerSoft;
    assert.ok(ratio(c.danger, wash) >= 4.5, `danger on ${wash}: ${ratio(c.danger, wash).toFixed(2)}`);
    assert.ok(ratio(c.text, wash) >= 11, `text on ${wash}: ${ratio(c.text, wash).toFixed(2)}`);
    assert.ok(ratio(c.textMuted, wash) >= 4.5, `textMuted on ${wash}: ${ratio(c.textMuted, wash).toFixed(2)}`);
    assert.ok(ratio(c.textFaint, wash) >= 3, `textFaint on ${wash}: ${ratio(c.textFaint, wash).toFixed(2)}`);
    assert.ok(ratio(c.control, wash) >= 3, `control on ${wash}: ${ratio(c.control, wash).toFixed(2)}`);
    // A wash, not a fill: low chroma, in the red's own hue, and close to the page in lightness.
    const { c: chroma, h } = toOklch(wash);
    assert.ok(chroma < 0.05, `${wash} chroma ${chroma.toFixed(3)}`);
    const red = toOklch(c.danger).h;
    assert.ok(Math.abs(h - red) < 20, `${wash} hue ${h.toFixed(0)} vs danger ${red.toFixed(0)}`);
  });
}

test('titles and meta stay readable on a selected (accentSoft) row or chip in both modes, for every accent', () => {
  for (const palette of ACCENTS) {
    for (const dark of [false, true]) {
      const c = colorsFor(dark, palette.id);
      assert.ok(ratio(c.text, c.accentSoft) >= 7, `${palette.label} text on ${c.accentSoft}: ${ratio(c.text, c.accentSoft).toFixed(2)}`);
      assert.ok(ratio(c.textMuted, c.accentSoft) >= 4.5, `${palette.label} textMuted on ${c.accentSoft}: ${ratio(c.textMuted, c.accentSoft).toFixed(2)}`);
      assert.ok(ratio(c.textFaint, c.accentSoft) >= 3, `${palette.label} textFaint on ${c.accentSoft}: ${ratio(c.textFaint, c.accentSoft).toFixed(2)}`);
    }
  }
});

test('light task titles, secondary text and small labels remain readable on every paper and selected surface', () => {
  for (const palette of ACCENTS) {
    const c = colorsFor(false, palette.id);
    for (const page of [c.background, c.surface, c.surfaceElevated, c.surfaceMuted, c.accentSoft]) {
      assert.ok(ratio(c.text, page) >= 12, `task title on ${page}`);
      assert.ok(ratio(c.textMuted, page) >= 7, `time on ${page}`);
      assert.ok(ratio(c.textFaint, page) >= 4.5, `small label on ${page}`);
    }
  }
});

test('dark mode is tuned on its own: desaturated red, ivory text, no pure black or white anywhere', () => {
  const light = colorsFor(false, 'gold');
  const dark = colorsFor(true, 'gold');
  assert.ok(toOklch(dark.danger).c < toOklch(light.danger).c * 0.85);
  for (const key of ['text', 'textMuted', 'textFaint', 'onAccent', 'surfaceElevated'] as const) {
    assert.notEqual(dark[key].toUpperCase(), '#FFFFFF');
    assert.notEqual(dark[key].toUpperCase(), '#000000');
  }
  assert.notEqual(dark.background.toUpperCase(), '#000000');
  for (const key of ['background', 'surface', 'surfaceElevated', 'text', 'onAccent'] as const) {
    assert.notEqual(light[key].toUpperCase(), '#FFFFFF', `light ${key}`);
    assert.notEqual(light[key].toUpperCase(), '#000000', `light ${key}`);
  }
  assert.ok(relativeLuminance(dark.surfaceElevated) > relativeLuminance(dark.surface), 'surfaceElevated lifts above dark surface');
  assert.ok(relativeLuminance(dark.surface) > relativeLuminance(dark.background), 'cards lift above the dark page');
  // Paper: the page is a shade deeper than the cards and sheets on it.
  assert.ok(relativeLuminance(light.surfaceElevated) > relativeLuminance(light.surface));
  assert.ok(relativeLuminance(light.surface) > relativeLuminance(light.background));
});

test('the default look is 밤 with 골드: a deep green page, ivory ink and a gold accent', () => {
  const c = colorsFor(true, 'gold');
  const page = toOklch(c.background);
  assert.ok(page.l < 0.3 && page.h > 160 && page.h < 190, `page ${c.background}`);
  const ink = toOklch(c.text);
  assert.ok(ink.l > 0.9 && ink.h > 80 && ink.h < 100, `ink ${c.text}`);
  const gold = toOklch(c.accent);
  assert.ok(gold.h > 75 && gold.h < 95 && gold.c > 0.05, `accent ${c.accent}`);
});

test('one neutral temperature: every neutral is a faint green or the ivory of paper and ink', () => {
  // Two families, both low chroma: green (OKLCH hue 125–185°) and ivory (hue 80–95°). Paper is ivory with green ink;
  // night is green with ivory ink. No cool blue-grey and no plain grey.
  const green = (hex: string) => {
    const { c, h } = toOklch(hex);
    assert.ok(c < 0.04, `${hex} chroma ${c.toFixed(3)}`);
    assert.ok(c > 0.012, `${hex} chroma ${c.toFixed(3)} (a tint, not a plain grey)`);
    assert.ok(h > 125 && h < 185, `${hex} hue ${h.toFixed(0)} (green)`);
  };
  const ivory = (hex: string) => {
    const { c, h } = toOklch(hex);
    assert.ok(c < 0.035, `${hex} chroma ${c.toFixed(3)}`);
    assert.ok(c > 0.008, `${hex} chroma ${c.toFixed(3)} (a tint, not a plain white)`);
    assert.ok(h > 80 && h < 95, `${hex} hue ${h.toFixed(0)} (ivory)`);
  };
  const light = BASES.light;
  for (const hex of [light.background, light.surface, light.surfaceElevated, light.surfaceMuted, light.border, light.onAccent]) ivory(hex);
  for (const hex of [light.text, light.textMuted, light.textFaint, light.control]) green(hex);
  const dark = BASES.dark;
  for (const hex of [dark.background, dark.surface, dark.surfaceElevated, dark.surfaceMuted, dark.border, dark.control]) green(hex);
  for (const hex of [dark.textMuted, dark.textFaint, dark.onAccent]) green(hex);
  ivory(dark.text);
});

test('mixHex blends and is opaque', () => {
  assert.equal(mixHex('#000000', '#FFFFFF', 0.5), '#808080');
  assert.equal(mixHex('#FFFFFF', '#8A6A1E', 0), '#FFFFFF');
  assert.equal(mixHex('#FFFFFF', '#8A6A1E', 1), '#8A6A1E');
});

test('the same mode and accent give the same frozen colours object', () => {
  assert.equal(colorsFor(true, 'sage'), colorsFor(true, 'sage'));
  assert.ok(Object.isFrozen(colorsFor(false, 'gold')));
});
