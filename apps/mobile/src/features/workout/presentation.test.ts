import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ACCENTS } from '../settings/palettes.ts';
import { contrastRatio } from '../../theme/color.ts';
import { colorsFor } from '../../theme/tokens.ts';

import { menuPlacement } from './placement.ts';

test('set values, automatic values and placeholders meet AA on all workout row tones', () => {
  for (const dark of [false, true]) for (const { id } of ACCENTS) {
    const colors = colorsFor(dark, id);
    for (const background of ['surface', 'accentSoft', 'surfaceMuted'] as const) {
      const ratios = (['text', 'textMuted', 'textFaint', 'accentText'] as const).map(ink => {
        const ratio = contrastRatio(colors[ink], colors[background]);
        assert.ok(ratio >= 4.5, [dark, id, background, ink, ratio].join(' '));
        return ratio;
      });
      assert.ok(ratios[0] > ratios[1] && ratios[1] > ratios[2]);
    }
  }
});

test('popover aligns to its button in inset editor coordinates and flips above the last card', () => {
  const frame = { x: 30, y: 48, width: 360, height: 660 };
  const dots = { x: 319, y: 160, width: 48, height: 48 };
  const top = menuPlacement(frame, dots, 6, 1);
  assert.equal(top.left + top.width, dots.x + dots.width - frame.x);
  assert.equal(top.top, dots.y + dots.height - frame.y + 2);
  const lower = { ...dots, y: 580 };
  const bottom = menuPlacement(frame, lower, 8, 1);
  assert.equal(bottom.bottom, frame.y + frame.height - lower.y + 2);
  assert.ok(bottom.maxHeight >= 8 * 48);
});

test('narrow or short editors clamp the width and scroll on the roomier side', () => {
  const frame = { x: 0, y: 24, width: 320, height: 300 };
  for (const x of [-4, 276]) for (const y of [24, 130, 190, 276]) {
    const menu = menuPlacement(frame, { x, y, width: 48, height: 48 }, 9, 2);
    assert.ok(menu.left >= 8 && menu.left + menu.width <= 312);
    assert.ok(menu.maxHeight >= 100);
    assert.equal((menu.top ?? menu.bottom!) + menu.maxHeight, 292);
  }
});
