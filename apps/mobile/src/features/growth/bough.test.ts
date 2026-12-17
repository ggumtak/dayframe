import assert from 'node:assert/strict';
import { test } from 'node:test';

import { drawing, foliage } from './bough.ts';

test('a new leaf never moves or replaces an existing leaf at any scale', () => {
  const mature = foliage(1000);
  assert.equal(new Set(mature.map(v => v.face)).size, 1000);
  for (const n of [0, 1, 5, 20, 100, 300, 999, 1000]) {
    const early = foliage(n);
    assert.equal(early.length, n);
    assert.deepEqual(early, mature.slice(0, n));
    assert.deepEqual(foliage(n + 1).slice(0, n), early);
    const paths = drawing(n).flatMap(v => [v.wood, v.fold, v.vein, ...v.faces]).filter(Boolean);
    assert.ok(paths.length <= 28);
    assert.ok(!paths.some(path => /NaN|Infinity|undefined/.test(path)));
    assert.equal(drawing(n).flatMap(v => v.faces).join('').split('Z').length - 1, n);
  }
});

test('all leaf tips stay inside the common phone and tablet viewBox', () => {
  for (const leaf of foliage(1000)) {
    const [x, y, , , , , tipX, tipY] = leaf.face.replace(/[A-Z]/g, ' ').trim().split(/\s+/).map(Number);
    assert.ok([x, tipX].every(n => n >= 0 && n <= 360));
    assert.ok([y, tipY].every(n => n >= 0 && n <= 186));
  }
});
