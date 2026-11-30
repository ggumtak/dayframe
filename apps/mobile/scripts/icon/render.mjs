// Draws the app icon set (assets/images/*.png) from one inline SVG mark: a check calendar on the default dark theme background.
//
//   node scripts/icon/render.mjs
//
// Writes icon.png (1024, full bleed), android-icon-foreground.png / -monochrome.png / -background.png (1024, the mark
// scaled down to sit inside the 66/108 adaptive safe zone), splash-icon.png (512, rounded calendar tile) and
// favicon.png (48). Needs Playwright with Chromium installed globally (not an app dependency).
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { calendarBackground, checklistMark } from './checklist.mjs';

const out = join(dirname(fileURLToPath(import.meta.url)), '../../assets/images');
const { chromium } = createRequire(execSync('npm root -g', { encoding: 'utf8' }).trim() + '/x.js')('playwright');

const background = `<rect width="560" height="560" fill="${calendarBackground}"/>`;
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 560 560">${body}</svg>`;
const adaptiveScale = 0.60;

const files = [
  ['icon.png', 1024, svg(background + checklistMark())],
  ['android-icon-foreground.png', 1024, svg(checklistMark({ scale: adaptiveScale }))],
  ['android-icon-monochrome.png', 1024, svg(checklistMark({ scale: adaptiveScale, monochrome: true }))],
  ['android-icon-background.png', 1024, svg(background)],
  ['splash-icon.png', 512, svg(`<rect width="560" height="560" rx="109" fill="${calendarBackground}"/>` + checklistMark())],
  ['favicon.png', 48, svg(background + checklistMark())],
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
