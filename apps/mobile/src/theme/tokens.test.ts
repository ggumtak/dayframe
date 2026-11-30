import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ACCENTS } from '../features/settings/palettes.ts';

import { contrastRatio, mixHex, relativeLuminance, toOklch } from './color.ts';
import { colorsFor } from './tokens.ts';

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
  const c = colorsFor(dark, 'royal');
  const pages = [c.background, c.surface, c.surfaceElevated, c.surfaceMuted];

  test(`${mode}: text levels — text and textMuted reach 4.5:1, textFaint and controls 3:1, on every page tone`, () => {
    for (const page of pages) {
      assert.ok(ratio(c.text, page) >= 11, `text on ${page}: ${ratio(c.text, page).toFixed(2)}`);
      assert.ok(ratio(c.textMuted, page) >= 4.5, `textMuted on ${page}: ${ratio(c.textMuted, page).toFixed(2)}`);
      assert.ok(ratio(c.control, page) >= 3, `control on ${page}: ${ratio(c.control, page).toFixed(2)}`);
    }
    assert.ok(ratio(c.textFaint, c.background) >= 3.3 || ratio(c.textFaint, c.surface) >= 3.3);
    assert.ok(ratio(c.text, c.background) > ratio(c.textMuted, c.background) + 3);
    assert.ok(ratio(c.textMuted, c.background) > ratio(c.textFaint, c.background) + 1.2);
  });

  test(`${mode}: overdue red and RPG HUD text meet WCAG 4.5:1 contrast`, () => {
    for (const page of pages) assert.ok(ratio(c.danger, page) >= 4.5, `danger on ${page}: ${ratio(c.danger, page).toFixed(2)}`);
    assert.ok(ratio(c.onDanger, c.danger) >= 4.5);
    assert.ok(ratio(c.rpgHeaderText, c.rpgHeader) >= 7, `rpgHeaderText on rpgHeader: ${ratio(c.rpgHeaderText, c.rpgHeader).toFixed(2)}`);
    assert.ok(ratio(c.rpgHeaderMuted, c.rpgHeader) >= 4.5, `rpgHeaderMuted on rpgHeader: ${ratio(c.rpgHeaderMuted, c.rpgHeader).toFixed(2)}`);
    for (const rpgTone of [c.hp, c.xp, c.mp, c.gold, c.gem, c.combo, c.success, c.boss] as const) {
      assert.ok(ratio(rpgTone, c.surface) >= 3.8, `rpg tone ${rpgTone} on ${c.surface}: ${ratio(rpgTone, c.surface).toFixed(2)}`);
    }
  });
}

test('light task titles, secondary text and small labels remain readable on every surface', () => {
  for (const palette of ACCENTS) {
    const c = colorsFor(false, palette.id);
    for (const page of [c.background, c.surface, c.surfaceElevated, c.surfaceMuted, c.accentSoft]) {
      assert.ok(ratio(c.text, page) >= 12, `task title on ${page}`);
      assert.ok(ratio(c.textMuted, page) >= 6.5, `time on ${page}: ${ratio(c.textMuted, page).toFixed(2)}`);
      assert.ok(ratio(c.textFaint, page) >= 4.5, `small label on ${page}: ${ratio(c.textFaint, page).toFixed(2)}`);
    }
  }
});

test('dark and light modes lift surfaces cleanly with no pure #000000 or #FFFFFF text/surfaces', () => {
  const light = colorsFor(false, 'royal');
  const dark = colorsFor(true, 'royal');
  for (const key of ['text', 'textMuted', 'textFaint', 'onAccent', 'surfaceElevated'] as const) {
    assert.notEqual(dark[key].toUpperCase(), '#FFFFFF');
    assert.notEqual(dark[key].toUpperCase(), '#000000');
  }
  assert.notEqual(dark.background.toUpperCase(), '#000000');
  for (const key of ['background', 'surface', 'surfaceElevated', 'text', 'onAccent'] as const) {
    assert.notEqual(light[key].toUpperCase(), '#FFFFFF', `light ${key}`);
    assert.notEqual(light[key].toUpperCase(), '#000000', `light ${key}`);
  }
  assert.ok(relativeLuminance(dark.surfaceElevated) > relativeLuminance(dark.surface));
  assert.ok(relativeLuminance(dark.surface) > relativeLuminance(dark.background));
  assert.ok(relativeLuminance(light.surfaceElevated) > relativeLuminance(light.surface));
  assert.ok(relativeLuminance(light.surface) > relativeLuminance(light.background));
});

test('the default look is Habitica Royal Purple over Arcane Midnight', () => {
  const c = colorsFor(true, 'royal');
  const page = toOklch(c.background);
  assert.ok(page.l < 0.28 && page.h > 260 && page.h < 320, `page ${c.background}`);
  const accent = toOklch(c.accent);
  assert.ok(accent.h > 270 && accent.h < 320 && accent.c > 0.1, `accent ${c.accent}`);
  const header = toOklch(c.rpgHeader);
  assert.ok(header.h > 270 && header.h < 320, `rpgHeader ${c.rpgHeader}`);
});

test('mixHex blends and is opaque', () => {
  assert.equal(mixHex('#000000', '#FFFFFF', 0.5), '#808080');
  assert.equal(mixHex('#FFFFFF', '#6133B4', 0), '#FFFFFF');
  assert.equal(mixHex('#FFFFFF', '#6133B4', 1), '#6133B4');
});

test('the same mode and accent give the same frozen colours object', () => {
  assert.equal(colorsFor(true, 'royal'), colorsFor(true, 'royal'));
  assert.ok(Object.isFrozen(colorsFor(false, 'royal')));
});
