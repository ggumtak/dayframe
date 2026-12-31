import assert from 'node:assert/strict';

import { DEFAULT_ACCENT } from '../../src/features/settings/palettes.ts';
import { colorsFor } from '../../src/theme/tokens.ts';

export const notebooks = { thought: '관찰일기', rewrite: '우정잉 일기', mistake: '실수노트', insight: '깨달음', bucket: '버킷리스트', note: '자유노트' };
// On Saturdays the review takes the place of the mistake composer.
export const writingDay = Date.parse('2026-12-29T10:00:00+09:00');
const labels = Object.values(notebooks);
const grid = page => page.getByRole('tablist').filter({ has: page.getByRole('tab', { name: notebooks.thought, exact: true }) });
export const tab = (page, section) => grid(page).getByRole('tab', { name: notebooks[section], exact: true });
export const choose = section => ({ measure: page => tab(page, section).click({ timeout: 4000 }) });
const button = (page, name) => page.getByRole('button', { name, exact: true }).filter({ visible: true });
const palette = async page => colorsFor(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches), DEFAULT_ACCENT);
const rgb = hex => 'rgb(' + hex.slice(1).match(/../g).map(part => parseInt(part, 16)).join(', ') + ')';

/** Check the actual grid, including the labels, independently of the bottom bar and the insight filter. */
export const notebook = (section, columns) => ({ measure: async page => {
  const list = grid(page);
  await list.getByRole('tab', { name: notebooks[section], exact: true, selected: true }).waitFor({ timeout: 4000 });
  assert.equal(await list.count(), 1);
  await page.waitForFunction(el => [...el.querySelectorAll('[role=tab]')].every(key =>
    Number(getComputedStyle(key.firstElementChild).opacity) === Number(key.getAttribute('aria-selected') === 'true')),
  await list.elementHandle(), { timeout: 3000 });
  const colors = await palette(page);
  const { frame, fill, cells, widest } = await list.evaluate(el => {
    const frame = el.getBoundingClientRect().toJSON();
    const ctx = document.createElement('canvas').getContext('2d');
    let widest = 0;
    const cells = [...el.querySelectorAll('[role=tab]')].map(node => {
      const r = node.getBoundingClientRect(), label = node.querySelector('[dir]'), style = getComputedStyle(label);
      for (const weight of [500, 700]) {
        ctx.font = weight + ' ' + style.fontSize + ' ' + style.fontFamily;
        widest = Math.max(widest, Math.ceil(ctx.measureText(label.textContent).width));
      }
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      const face = getComputedStyle(node.firstElementChild);
      return { name: node.getAttribute('aria-label'), text: label.textContent, selected: node.getAttribute('aria-selected') === 'true',
        weight: style.fontWeight, color: style.color, fill: face.backgroundColor, border: face.borderTopColor,
        stroke: parseFloat(face.borderTopWidth), visible: !!hit && node.contains(hit),
        clipped: label.scrollWidth > label.clientWidth + 1 || label.scrollHeight > label.clientHeight + 1,
        x: r.left, y: r.top, width: r.width, height: r.height };
    });
    return { frame, fill: getComputedStyle(el).backgroundColor, cells, widest };
  });
  assert.equal(fill, rgb(colors.surfaceMuted));
  assert.deepEqual(cells.map(c => c.name), labels);
  assert.deepEqual(cells.map(c => c.text), labels);
  assert.deepEqual(cells.filter(c => c.selected).map(c => c.name), [notebooks[section]]);
  const count = cells.filter(c => c.y === cells[0].y).length;
  assert.equal(count, columns ?? (3 * (widest + 12) + 10 <= frame.width ? 3 : 2));
  const w = (frame.width - 6 - 2 * (count - 1)) / count;
  for (const [i, c] of cells.entries()) {
    assert.ok(c.visible && !c.clipped && c.x >= 0 && c.x + c.width <= page.viewportSize().width + 1, c.name);
    assert.ok(c.height >= 48 && Math.abs(c.height - cells[0].height) < 1 && Math.abs(c.width - w) < 1, c.name);
    assert.ok(Math.abs(c.x - frame.x - 3 - i % count * (w + 2)) < 1, c.name);
    assert.ok(Math.abs(c.y - frame.y - 3 - Math.floor(i / count) * (c.height + 2)) < 1, c.name);
    assert.equal(c.weight, c.selected ? '700' : '500');
    assert.equal(c.color, rgb(c.selected ? colors.accentText : colors.textMuted));
    if (c.selected) assert.ok(c.fill === rgb(colors.surface) && c.stroke > 0 && c.border === rgb(colors.border));
  }
  // The tab that was open before stays in the page behind this one.
  const search = button(page, '모든 기록 검색').last(), ailey = button(page, 'AI 비서 에일리 열기').last();
  const s = await search.boundingBox(), a = await ailey.boundingBox();
  const title = await page.getByRole('heading', { name: '기록', exact: true }).first().boundingBox();
  assert.ok(title && s && a && s.y + s.height <= frame.y && s.x + s.width <= a.x && s.width >= 40 && s.height >= 40);
  assert.ok(title.x + title.width <= s.x || title.y + title.height <= s.y);
  const actions = await search.evaluate(el => [...el.parentElement.parentElement.querySelectorAll('[role=button]')].map(key => {
    const r = key.getBoundingClientRect();
    return { name: key.getAttribute('aria-label'), inside: r.left >= 0 && r.right <= innerWidth && r.width >= 40 &&
      r.height >= 40 && key.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) };
  }));
  assert.deepEqual(actions.slice(0, 2).map(key => key.name), ['모든 기록 검색', 'AI 비서 에일리 열기']);
  assert.ok(actions.length <= 4 && actions.every(key => key.inside), JSON.stringify(actions));
  assert.equal(await button(page, '검색 결과로 돌아가기').count(), 0);
  assert.equal(await page.locator('[aria-label*="노트함"]:visible').count(), 0);
  return cells.map(({ x, y, width, height }) => [x, y, width, height]);
} });

export async function checkPair(page, secondary, primary, stacked = false) {
  const colors = await palette(page);
  const first = button(page, secondary).last();
  await first.waitFor({ timeout: 4000 });
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const pair = await first.evaluate(el => [...el.parentElement.querySelectorAll('[role=button]')].map(key => {
    const r = key.getBoundingClientRect(), text = key.querySelector('[dir]');
    return { label: key.getAttribute('aria-label'), x: r.x, y: r.y, w: r.width, h: r.height,
      fill: getComputedStyle(key).backgroundColor, fits: text.scrollWidth <= text.clientWidth + 1 && text.clientWidth <= r.width };
  }));
  assert.deepEqual(pair.map(key => key.label), [secondary, primary]);
  const [a, b] = pair;
  assert.ok(a.fits && b.fits && a.h >= 48 && a.h === b.h && Math.abs(a.w - b.w) < 1, JSON.stringify(pair));
  assert.ok(stacked ? a.x === b.x && b.y - a.y - a.h === 8 : a.y === b.y && Math.abs(b.x - a.x - a.w - 8) < 1);
  assert.notEqual(a.fill, rgb(colors.accent));
  assert.equal(b.fill, rgb(colors.accent));
}

export const emptyNotebook = (title, action) => ({ measure: async page => {
  const colors = await palette(page);
  const shape = await page.getByText(title, { exact: true }).evaluate(el => {
    const icon = el.previousElementSibling, r = icon.getBoundingClientRect(), text = getComputedStyle(el);
    let group = el.parentElement;
    while (group && !group.previousElementSibling?.clientHeight) group = group.parentElement;
    return { w: r.width, h: r.height, fill: getComputedStyle(icon).backgroundColor, size: getComputedStyle(icon.firstElementChild).fontSize,
      color: text.color, align: text.textAlign, x: r.x + r.width / 2, min: getComputedStyle(el.parentElement).minHeight,
      gap: r.top - group.previousElementSibling.getBoundingClientRect().bottom };
  });
  assert.ok(Math.abs(shape.x - page.viewportSize().width / 2) < 1);
  assert.equal(shape.gap, 24, 'the icon starts ' + shape.gap + ' below what is above it');
  assert.deepEqual([shape.w, shape.h, shape.size, shape.fill], [56, 56, '24px', rgb(colors.surfaceMuted)]);
  assert.deepEqual([shape.color, shape.align, shape.min], [rgb(colors.textMuted), 'center', '0px']);
  const filled = await page.getByRole('button').evaluateAll((keys, accent) => keys.filter(el => getComputedStyle(el).backgroundColor === accent)
    .map(el => el.getAttribute('aria-label')), rgb(colors.accent));
  assert.deepEqual(filled, [action]);
} });
