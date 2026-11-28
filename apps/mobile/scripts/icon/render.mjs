// Draws the app icon set (assets/images/*.png) from one inline SVG mark: a day frame (rounded capsule outline) with the
// sun low in it, gold on a deep-green gradient (타임페이지, DESIGN.md).
//
//   node scripts/icon/render.mjs
//
// Writes icon.png (1024, full bleed), android-icon-foreground.png / -monochrome.png / -background.png (1024, the mark
// scaled 0.92 to sit inside the 66/108 adaptive safe zone), splash-icon.png (512, gold mark on transparency) and
// favicon.png (48). Needs Playwright with Chromium installed globally (not an app dependency).
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '../../assets/images');
const { chromium } = createRequire(execSync('npm root -g', { encoding: 'utf8' }).trim() + '/x.js')('playwright');

const GOLD = '#D2B676';
const gradient = '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#17392F"/><stop offset="1" stop-color="#0B1D19"/></linearGradient></defs>'
  + '<rect width="108" height="108" fill="url(#g)"/>';
const mark = (color, scale = 1) => `<g transform="translate(54 54) scale(${scale}) translate(-54 -54)">`
  + `<rect x="33" y="23" width="42" height="62" rx="21" fill="none" stroke="${color}" stroke-width="2.4"/>`
  + `<circle cx="54" cy="64" r="8" fill="${color}"/></g>`;
const svg = (body, viewBox = '0 0 108 108') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${body}</svg>`;

const files = [
  ['icon.png', 1024, svg(gradient + mark(GOLD))],
  ['android-icon-foreground.png', 1024, svg(mark(GOLD, 0.92))],
  ['android-icon-monochrome.png', 1024, svg(mark('#fff', 0.92))],
  ['android-icon-background.png', 1024, svg(gradient)],
  ['splash-icon.png', 512, svg(mark(GOLD), '16 16 76 76')],
  ['favicon.png', 48, svg(gradient + mark(GOLD))],
];

const browser = await chromium.launch();
try {
  for (const [name, size, markup] of files) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    await page.setContent(`<!doctype html><body style="margin:0;background:transparent"><div style="width:${size}px;height:${size}px">${markup.replace('<svg ', `<svg width="${size}" height="${size}" `)}</div></body>`);
    const png = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
    writeFileSync(join(out, name), png);
    console.log('Wrote ' + name);
    await page.close();
  }
} finally {
  await browser.close();
}
