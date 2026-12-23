import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ACCENTS } from '../features/settings/palettes.ts';

import { contrastRatio, mixHex, relativeLuminance, toOklch } from './color.ts';
import { BASES, colorsFor, priorityTone, quadrantTone } from './tokens.ts';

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

    test(`${palette.label} ${mode}: the toast is readable grey that stands off the cards and the canvas`, () => {
      assert.ok(ratio(c.text, c.toast) >= 7, `text ${ratio(c.text, c.toast).toFixed(2)}`);
      assert.ok(ratio(c.accentText, c.toast) >= 4.5, `undo ${c.accentText} on ${c.toast}: ${ratio(c.accentText, c.toast).toFixed(2)}`);
      assert.ok(ratio(c.danger, c.toast) >= 3, `error icon ${ratio(c.danger, c.toast).toFixed(2)}`);
      for (const page of [c.background, c.surface]) assert.ok(ratio(c.toast, page) >= 1.15, `${c.toast} on ${page}`);
      assert.ok(toOklch(c.toast).c < 0.03, 'a neutral');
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
  const c = colorsFor(dark, 'blue');
  const pages = [c.background, c.surface, c.surfaceElevated, c.surfaceMuted];

  test(`${mode}: the diary cover stays black, with legible writing, placeholder and outline`, () => {
    assert.ok(relativeLuminance(c.redaction) < 0.005);
    assert.ok(ratio(c.onRedaction, c.redaction) >= 11);
    assert.ok(ratio(c.redactionHint, c.redaction) >= 4.5);
    assert.ok(ratio(c.control, c.redaction) >= 3);
    assert.ok(ratio(c.control, c.surface) >= 3);
  });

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

test('dark task titles, secondary text and small labels remain readable on every dark and selected surface', () => {
  for (const palette of ACCENTS) {
    const c = colorsFor(true, palette.id);
    for (const page of [c.background, c.surface, c.surfaceElevated, c.surfaceMuted, c.accentSoft]) {
      assert.ok(ratio(c.text, page) >= 12, `${palette.label} dark text on ${page}: ${ratio(c.text, page).toFixed(2)}`);
      assert.ok(ratio(c.textMuted, page) >= 7, `${palette.label} dark textMuted on ${page}: ${ratio(c.textMuted, page).toFixed(2)}`);
      assert.ok(ratio(c.textFaint, page) >= 4.5, `${palette.label} dark textFaint on ${page}: ${ratio(c.textFaint, page).toFixed(2)}`);
    }
  }
});

test('dark mode is tuned on its own: desaturated red, off-white text, no pure black or white anywhere', () => {
  const light = colorsFor(false, 'blue');
  const dark = colorsFor(true, 'blue');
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
  // Light: the canvas is a shade deeper than the cards and sheets on it.
  assert.ok(relativeLuminance(light.surfaceElevated) > relativeLuminance(light.surface));
  assert.ok(relativeLuminance(light.surface) > relativeLuminance(light.background));
});

test('the default look is a neutral grey canvas with a blue accent', () => {
  for (const dark of [false, true]) {
    const c = colorsFor(dark, 'blue');
    const page = toOklch(c.background);
    assert.ok(dark ? page.l < 0.25 : page.l > 0.94, `page ${c.background}`);
    assert.ok(page.c < 0.012, `page ${c.background} chroma ${page.c.toFixed(3)} (a neutral, not a tint)`);
    const blue = toOklch(c.accent);
    assert.ok(blue.h > 255 && blue.h < 275 && blue.c > 0.15, `accent ${c.accent}`);
  }
});

test('one neutral temperature: every neutral is a faintly cool grey, with no green, cream or gold left', () => {
  // Low chroma, and where there is any tint at all it is cool (OKLCH hue 255–295°).
  const cool = (hex: string) => {
    const { c, h } = toOklch(hex);
    assert.ok(c < 0.035, `${hex} chroma ${c.toFixed(3)}`);
    if (c > 0.004) assert.ok(h > 255 && h < 295, `${hex} hue ${h.toFixed(0)} (cool grey)`);
  };
  for (const base of [BASES.light, BASES.dark]) {
    for (const key of ['background', 'surface', 'surfaceElevated', 'surfaceMuted', 'border', 'control', 'text', 'textMuted', 'textFaint', 'onAccent', 'shadow'] as const) {
      cool(base[key]);
    }
  }
});

for (const dark of [false, true]) {
  const mode = dark ? 'dark' : 'light';
  const c = colorsFor(dark, 'blue');
  const pages = [c.background, c.surface, c.surfaceElevated, c.surfaceMuted];
  // A task row can be selected (accentSoft) under any accent.
  const selected = ACCENTS.map((palette) => colorsFor(dark, palette.id).accentSoft);
  const levels = [
    { name: 'high', ...priorityTone(c, 1) },
    { name: 'medium', ...priorityTone(c, 2) },
    { name: 'low', ...priorityTone(c, 3) },
    { name: 'q4', ...quadrantTone(c, 'q4'), fill: c.priorityQ4 },
  ];

  test(`${mode}: priority outlines and flags reach 3:1 on every page tone, their own wash and a selected row`, () => {
    for (const level of levels) {
      for (const page of [...pages, level.soft, ...selected]) {
        assert.ok(ratio(level.mark, page) >= 3, `${level.name} ${level.mark} on ${page}: ${ratio(level.mark, page).toFixed(2)}`);
      }
    }
  });

  test(`${mode}: priority marks and labels (!!!, 높음) reach 4.5:1 on every page tone, their own wash and a selected row`, () => {
    for (const level of levels) {
      for (const page of [...pages, level.soft, ...selected]) {
        assert.ok(ratio(level.text, page) >= 4.5, `${level.name} ${level.text} on ${page}: ${ratio(level.text, page).toFixed(2)}`);
      }
    }
  });

  test(`${mode}: the check on a filled priority box reaches 3:1`, () => {
    for (const level of levels) {
      assert.ok(ratio(c.onAccent, level.fill) >= 3, `${level.name} ${c.onAccent} on ${level.fill}: ${ratio(c.onAccent, level.fill).toFixed(2)}`);
    }
  });

  test(`${mode}: titles and meta stay readable on a priority wash (a selected option, a matrix quadrant)`, () => {
    for (const level of levels) {
      assert.ok(ratio(c.text, level.soft) >= 11, `text on ${level.soft}: ${ratio(c.text, level.soft).toFixed(2)}`);
      assert.ok(ratio(c.textMuted, level.soft) >= 4.5, `textMuted on ${level.soft}: ${ratio(c.textMuted, level.soft).toFixed(2)}`);
      assert.ok(ratio(c.textFaint, level.soft) >= 3, `textFaint on ${level.soft}: ${ratio(c.textFaint, level.soft).toFixed(2)}`);
      assert.ok(ratio(c.control, level.soft) >= 3, `control on ${level.soft}: ${ratio(c.control, level.soft).toFixed(2)}`);
    }
  });

  test(`${mode}: the priority washes are quiet, in their own hue, and close to the page`, () => {
    for (const level of levels) {
      const wash = toOklch(level.soft);
      assert.ok(wash.c < 0.07, `${level.name} ${level.soft} chroma ${wash.c.toFixed(3)}`);
      const hue = toOklch(level.mark).h;
      const apart = Math.min(Math.abs(wash.h - hue), 360 - Math.abs(wash.h - hue));
      assert.ok(apart < 25, `${level.name} ${level.soft} hue ${wash.h.toFixed(0)} vs ${hue.toFixed(0)}`);
      assert.ok(ratio(level.soft, c.surface) < 1.35, `${level.name} ${level.soft} stays a wash`);
    }
  });

  test(`${mode}: the four priority colours are told apart at a glance`, () => {
    const hues = levels.map((level) => toOklch(level.mark).h);
    for (let i = 0; i < hues.length; i++) {
      for (let j = i + 1; j < hues.length; j++) {
        const apart = Math.min(Math.abs(hues[i] - hues[j]), 360 - Math.abs(hues[i] - hues[j]));
        assert.ok(apart > 35, `${levels[i].name} vs ${levels[j].name}: ${apart.toFixed(0)}°`);
      }
    }
    for (const level of levels) assert.ok(toOklch(level.mark).c > 0.1, `${level.name} is a colour`);
    // 없음 is the neutral control outline with nothing inside, and fills with the accent when checked.
    const none = priorityTone(c, 4);
    assert.deepEqual(none, { mark: c.control, text: c.textMuted, soft: 'transparent', fill: c.accent });
    assert.ok(toOklch(none.mark).c < 0.035);
  });
}

test('the matrix quadrants wear the priority colours: 먼저 high, 계획 medium, 오늘 low, 나중에 its own green', () => {
  for (const dark of [false, true]) {
    const c = colorsFor(dark, 'blue');
    assert.equal(quadrantTone(c, 'q1').mark, c.priorityHigh);
    assert.equal(quadrantTone(c, 'q2').mark, c.priorityMedium);
    assert.equal(quadrantTone(c, 'q3').mark, c.priorityLow);
    assert.equal(quadrantTone(c, 'q4').mark, c.priorityQ4);
    assert.equal(quadrantTone(c, 'q4').soft, c.priorityQ4Soft);
  }
});

test('mixHex blends and is opaque', () => {
  assert.equal(mixHex('#000000', '#FFFFFF', 0.5), '#808080');
  assert.equal(mixHex('#FFFFFF', '#3B66F0', 0), '#FFFFFF');
  assert.equal(mixHex('#FFFFFF', '#3B66F0', 1), '#3B66F0');
});

test('the same mode and accent give the same frozen colours object', () => {
  assert.equal(colorsFor(true, 'teal'), colorsFor(true, 'teal'));
  assert.ok(Object.isFrozen(colorsFor(false, 'blue')));
});
