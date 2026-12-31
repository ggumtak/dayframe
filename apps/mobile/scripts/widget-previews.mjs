// Draws the pictures Android shows in its widget picker (assets/widgets/*.webp), one per widget in
// app.config.ts. They mirror src/features/widget/widgets.tsx with sample data and the calm DESIGN.md budget,
// so redraw them when a widget's layout changes:
//
//   node scripts/widget-previews.mjs [name]
//
// Needs Playwright with Chromium and sharp (`npx playwright install chromium`, `npm i --no-save sharp`).
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { accentPalette, DEFAULT_ACCENT } from '../src/features/settings/palettes.ts';
import { BASES } from '../src/theme/tokens.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'assets/widgets');
const font = (weight, file) => `@font-face { font-family: Pretendard; font-weight: ${weight}; src: url("${pathToFileURL(join(root, 'assets/fonts', file))}"); }`;

// The light palette widgets.tsx draws with, read from the app's own tokens: a card, neutral rows, the accent only for
// the add button and progress, the priority colours on the checkboxes, red only overdue (DESIGN.md).
const base = BASES.light;
const accent = accentPalette(DEFAULT_ACCENT).light;
const c = {
  background: base.surface, text: base.text, muted: base.textMuted, faint: base.textFaint, control: base.control,
  accent: accent.accent, onAccent: base.onAccent, danger: base.danger, border: base.border, track: base.surfaceMuted,
  priority: {
    1: { mark: base.priorityHigh, soft: base.priorityHighSoft },
    2: { mark: base.priorityMedium, soft: base.priorityMediumSoft },
    3: { mark: base.priorityLow, soft: base.priorityLowSoft },
  },
};

const css = `
${font(400, 'Pretendard-Regular.otf')} ${font(600, 'Pretendard-SemiBold.otf')} ${font(700, 'Pretendard-Bold.otf')} ${font(800, 'Pretendard-ExtraBold.otf')}
@font-face { font-family: Myeongjo; src: url("${pathToFileURL(join(root, 'assets/fonts/DayframeMyeongjo.ttf'))}"); }
* { box-sizing: border-box; margin: 0; }
html, body { background: transparent; font-family: Pretendard, sans-serif; color: ${c.text}; }
.frame { background: ${c.background}; border-radius: 20px; padding: 12px 0 6px; overflow: hidden; display: flex; flex-direction: column;
  border: 1px solid ${c.border}; }
.header-wrap { padding: 0 16px 6px; }
.header { display: flex; align-items: center; }
.header .title { font-size: 17px; font-weight: 800; line-height: 22px; }
.header .sub { font-size: 12px; color: ${c.muted}; margin-top: 1px; line-height: 16px; }
.bar-track { height: 4px; background: ${c.track}; border-radius: 2px; margin-top: 6px; overflow: hidden; }
.bar-fill { height: 4px; background: ${c.accent}; border-radius: 2px; }
.plus { width: 32px; height: 32px; border-radius: 16px; background: ${c.accent}; margin-left: 6px; position: relative; flex: none; }
.plus::before, .plus::after { content: ''; position: absolute; background: ${c.onAccent}; border-radius: 2px; left: 9px; top: 14.8px; width: 14px; height: 2.4px; }
.plus::after { transform: rotate(90deg); }
.refresh { width: 22px; height: 22px; margin-left: auto; flex: none; display: flex; align-items: center; justify-content: center; }
.row { display: flex; align-items: center; min-height: 44px; padding: 0 16px 0 8px; }
.row .mark { width: 40px; display: flex; justify-content: center; flex: none; }
.row .body { flex: 1; min-height: 44px; padding: 6px 0; display: flex; align-items: center; border-bottom: 1px solid ${c.border}; min-width: 0; }
.row .name { font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.row .meta { font-size: 11px; color: ${c.faint}; margin-top: 1px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.row .when { font-size: 12px; color: ${c.muted}; margin-left: 8px; white-space: nowrap; }
.day { font-size: 11px; font-weight: 700; color: ${c.muted}; padding: 8px 16px 2px; }
`;

const refreshSvg = `<svg width="16" height="16" viewBox="0 0 24 24"><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v3.8h-3.8" fill="none" stroke="${c.faint}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const header = (title, sub, add, ratio = null) =>
  `<div class="header-wrap"><div class="header"><div style="flex:1"><div class="title">${title}</div><div class="sub">${sub}</div></div>`
  + `<div class="refresh">${refreshSvg}</div>${add ? '<div class="plus"></div>' : ''}</div>`
  + (ratio !== null ? `<div class="bar-track"><div class="bar-fill" style="width:${Math.round(ratio * 100)}%"></div></div>` : '') + `</div>`;
// widgets.tsx's taskBox: the app's rounded square, outlined in the priority colour with its wash inside.
const box = (priority) => {
  const tone = c.priority[priority];
  return `<svg width="24" height="24" viewBox="0 0 24 24"><rect x="3.5" y="3.5" width="17" height="17" rx="4.5" fill="${tone ? tone.soft : 'none'}" stroke="${tone ? tone.mark : c.control}" stroke-width="2"/></svg>`;
};
const marks = { 1: '!!! ', 2: '!! ', 3: '! ' };
const task = (name, when, meta = '', late = false, priority = 4) =>
  `<div class="row"><div class="mark">${box(priority)}</div><div class="body"><div style="flex:1;min-width:0"><div class="name" style="${priority <= 2 ? 'font-weight:600' : ''}">${marks[priority] ?? ''}${name}</div>`
  + (meta ? `<div class="meta">${meta}</div>` : '') + `</div>`
  + (when ? `<div class="when" style="${late ? 'color:' + c.danger + ';font-weight:600' : ''}">${when}</div>` : '') + '</div></div>';
const progress = (ratio) => {
  if (ratio >= 1) {
    return `<svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="${c.accent}"/><path d="M7.5 12.3l3 3 6-6.3" fill="none" stroke="${c.onAccent}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }
  const length = 2 * Math.PI * 9;
  return `<svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="${c.control}" stroke-width="1.5"/>`
    + (ratio ? `<circle cx="12" cy="12" r="9" fill="none" stroke="${c.accent}" stroke-width="2.6" stroke-linecap="round" stroke-dasharray="${length * ratio} ${length}" transform="rotate(-90 12 12)"/>` : '') + '</svg>';
};
const habit = (name, label, ratio) =>
  `<div class="row" style="height:46px"><div class="mark">${progress(ratio)}</div><div class="body" style="height:46px"><div class="name" style="${ratio >= 1 ? 'color:' + c.muted : ''}">${name}</div>`
  + `<div class="when" style="${ratio >= 1 ? 'color:' + c.faint : ''}">${label}</div></div></div>`;

function calendar() {
  const dots = new Set([3, 9, 12, 17, 23, 24, 25, 27, 30]);
  const cells = [...Array(6).fill(0), ...Array.from({ length: 30 }, (_, index) => index + 1)];
  while (cells.length % 7) cells.push(0);
  const names = ['월', '화', '수', '목', '금', '토', '일'];
  const head = names.map((name) => `<div style="flex:1;text-align:center;font-size:11px;padding:2px 0;color:${c.faint}">${name}</div>`).join('');
  const rows = [];
  for (let at = 0; at < cells.length; at += 7) {
    rows.push('<div style="display:flex;flex:1">' + cells.slice(at, at + 7).map((day) => {
      if (!day) return '<div style="flex:1"></div>';
      const today = day === 23;
      return `<div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center">`
        + `<div style="width:26px;height:26px;border-radius:13px;display:flex;align-items:center;justify-content:center;font-size:13px;`
        + `font-weight:${today || dots.has(day) ? 700 : 400};background:${today ? c.accent : 'transparent'};color:${today ? c.onAccent : c.text}">${day}</div>`
        + `<div style="width:4px;height:4px;border-radius:2px;margin-top:1px;background:${dots.has(day) ? c.muted : 'transparent'}"></div></div>`;
    }).join('') + '</div>');
  }
  const arrow = (path, color) => `<svg width="24" height="24" viewBox="0 0 24 24" style="margin:0 4px"><path d="${path}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return `<div class="header" style="padding:0 8px 4px 16px"><div class="title" style="flex:1">11월</div>${arrow('M14 6l-6 6 6 6', c.text)}`
    + `<div style="width:7px;height:7px;border-radius:4px;background:${c.muted};margin:0 6px"></div>${arrow('M10 6l6 6-6 6', c.text)}</div>`
    + `<div style="flex:1;display:flex;flex-direction:column;padding:0 8px"><div style="display:flex">${head}</div>${rows.join('')}</div>`;
}

const button = (label, primary) =>
  `<div style="flex:1;height:38px;border-radius:11px;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:700;`
  + `background:${primary ? c.accent : c.track};color:${primary ? c.onAccent : c.text}">${label}</div>`;

const quickIcon = (body) =>
  `<div style="width:36px;height:36px;border-radius:18px;background:${c.track};display:flex;align-items:center;justify-content:center;margin-left:6px;flex:none">`
  + `<svg width="18" height="18" viewBox="0 0 24 24">${body}</svg></div>`;

const widgets = [
  { name: 'today', width: 340, height: 214, body: header('오늘', '11월 23일 (월) · 오늘 2/4 완료', true, 0.5)
    + task('분기 보고서 제출', '어제', '#업무 · 2/3', true, 1)
    + task('팀 회의 준비', '오후 2:00', '#업무', false, 2)
    + task('장보기', '오후 7:00', '#개인', false, 3) },
  { name: 'upcoming', width: 340, height: 204, body: header('예정', '앞으로 7일 · 2개', true)
    + '<div class="day" style="padding-top:2px">내일 · 11월 24일 · 1</div>' + task('치과 예약', '오전 10:00', '#개인')
    + '<div class="day">수요일 · 11월 25일 · 1</div>' + task('분기 계획 초안', '', '#업무', false, 2) },
  { name: 'habits', width: 340, height: 214, body: header('습관', '오늘 1/3 달성', true, 1 / 3)
    + habit('물 2L 마시기', '2/4', 0.5) + habit('책 20분 읽기', '0/1', 0) + habit('30분 걷기', '달성 · 1/1', 1) },
  { name: 'calendar', width: 340, height: 340, body: calendar() },
  { name: 'focus', width: 190, height: 170, body: `<div class="header-wrap"><div class="header"><div><div class="title">집중</div><div class="sub">오늘 2회 · 50분</div></div></div></div>`
    + `<div style="flex:1;display:flex;flex-direction:column;justify-content:space-between;padding:0 14px 8px"><div style="flex:1;display:flex;align-items:center;font-size:19px;font-weight:700">뽀모도로</div>`
    + `<div style="display:flex;gap:6px">${button('15분', false)}${button('25분', true)}${button('50분', false)}</div></div>` },
  { name: 'quickadd', width: 340, height: 60, plain: true, body: `<div style="display:flex;align-items:center;height:100%;padding:0 10px"><div class="plus" style="margin:0"></div>`
    + `<div style="margin-left:10px;flex:1;min-width:0"><div style="font-size:14px;font-weight:700;line-height:19px">할 일 빠른 추가</div><div style="font-size:11px;color:${c.faint};line-height:15px">예: 금요일 3시 회의 #업무 !!!</div></div>`
    + quickIcon(`<circle cx="11" cy="11" r="6.5" fill="none" stroke="${c.muted}" stroke-width="2"/><path d="M16 16l4 4" stroke="${c.muted}" stroke-width="2" stroke-linecap="round"/>`)
    + quickIcon(`<circle cx="12" cy="12" r="8" fill="none" stroke="${c.muted}" stroke-width="2"/><path d="M12 8v4l2.8 1.8" fill="none" stroke="${c.muted}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`)
    + `</div>` },
  { name: 'diary', width: 170, height: 60, plain: true, body: `<div style="display:flex;align-items:center;justify-content:center;height:100%;padding:0 10px">`
    + `<svg width="20" height="20" viewBox="0 0 24 24"><path d="M4.5 19.5l1-4L16 5a2.1 2.1 0 0 1 3 3L8.5 18.5z" fill="none" stroke="${c.accent}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`
    + `<div style="font-size:14px;font-weight:700;margin-left:8px">관찰일기 쓰기</div></div>` },
  // widgets.tsx's WALLS.day and windowLight.
  { name: 'resolution', width: 340, height: 180, plain: true, body: `<div style="position:relative;height:100%;background:linear-gradient(125deg,#DCD8D1,#CCC4BA);display:flex;flex-direction:column;justify-content:center;padding:12px 20px;color:#2B2A28">`
    + `<svg style="position:absolute;inset:0" width="340" height="180" viewBox="0 0 320 170"><g transform="translate(166 6) rotate(5) skewX(-10)">${[0, 1.5, 3].flatMap((inset) => [0, 1].flatMap((column) => [0, 1, 2, 3].map((row) =>
      `<rect x="${column * 66 + inset}" y="${row * 37 + inset}" width="${62 - inset * 2}" height="${33 - inset * 2}" rx="2" fill="#FBF4E6" fill-opacity="${(0.5 / 3) * (1 - row * 0.17)}"/>`))).join('')}</g></svg>`
    + `<div style="position:relative"><div style="font-family:Myeongjo;font-size:20px;line-height:29px">천천히, 끝까지.</div><div style="width:28px;height:1px;background:#B3AAA0;margin:10px 0 8px"></div>`
    + `<div style="font-size:11px;color:#5F5A53">어제 적은 한 줄</div><div style="font-size:13px;margin-top:2px">급한 마음에 한 번 쉬고 다시 시작했다.</div></div></div>` },
].filter((widget) => !process.argv[2] || widget.name === process.argv[2]);

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const sharp = require('sharp');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.PREVIEW_CHROMIUM });
const page = await browser.newPage({ deviceScaleFactor: 3 });
const sheet = join(out, '.preview.html');
for (const widget of widgets) {
  await page.setViewportSize({ width: widget.width, height: widget.height });
  writeFileSync(sheet, `<meta charset="utf-8"><style>${css}</style><div class="frame" style="width:${widget.width}px;height:${widget.height}px;${widget.plain ? 'padding:0' : ''}">${widget.body}</div>`);
  await page.goto(pathToFileURL(sheet).href);
  // The regular weight is what is checked, also for a widget that has no text in it.
  await page.evaluate(() => document.fonts.load('15px Pretendard').then(() => document.fonts.ready));
  if (!(await page.evaluate(() => document.fonts.check('15px Pretendard')))) throw new Error('Pretendard did not load');
  const png = await page.screenshot({ omitBackground: true });
  await sharp(png).webp({ lossless: true, effort: 6 }).toFile(join(out, widget.name + '.webp'));
  console.log('drew', widget.name);
}
rmSync(sheet);
await browser.close();
