// Draws the app icon set (assets/images/*.png) from one inline SVG mark: a two-row checklist on deep green.
//
//   node scripts/icon/render.mjs
//
// Writes icon.png (1024, full bleed), android-icon-foreground.png / -monochrome.png / -background.png (1024, the mark
// scaled down to sit inside the 66/108 adaptive safe zone), splash-icon.png (512, checklist on transparency) and
// favicon.png (48). Needs Playwright with Chromium installed globally (not an app dependency).
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '../../assets/images');
const { chromium } = createRequire(execSync('npm root -g', { encoding: 'utf8' }).trim() + '/x.js')('playwright');

const PAPER = '#FFF3D9';
const TAB = '#F3B955';
const gradient = '<defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="#26564A"/><stop offset="1" stop-color="#102E28"/></linearGradient></defs>'
  + '<rect width="108" height="108" fill="url(#g)"/>';
// Punch the rows through the paper so the monochrome layer also works with launcher-selected colours.
const mark = (paper, tab, scale = 1) => `
  <defs><mask id="rows">
    <rect width="108" height="108" fill="white"/>
    <g fill="none" stroke="black" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="m35 48 4 4 7-9 M53 48h18 M53 65h14"/>
      <rect x="35.5" y="61" width="8" height="8" rx="2" stroke-width="3.5"/>
    </g>
  </mask></defs>
  <g transform="translate(54 54) scale(${scale}) translate(-54 -54)">
    <rect x="25" y="22" width="58" height="67" rx="11" fill="${paper}" mask="url(#rows)"/>
    <rect x="41" y="18" width="26" height="10" rx="5" fill="${tab}"/>
  </g>`;
const svg = (body, viewBox = '0 0 108 108') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${body}</svg>`;

const files = [
  ['icon.png', 1024, svg(gradient + mark(PAPER, TAB))],
  ['android-icon-foreground.png', 1024, svg(mark(PAPER, TAB, 0.74))],
  ['android-icon-monochrome.png', 1024, svg(mark('#fff', '#fff', 0.74))],
  ['android-icon-background.png', 1024, svg(gradient)],
  ['splash-icon.png', 512, svg(mark('#9A7835', '#C49746'), '16 16 76 76')],
  ['favicon.png', 48, svg(gradient + mark(PAPER, TAB))],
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
