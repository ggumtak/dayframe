# Dayframe design (디자인 규칙)

Look: **타임페이지** — a paper diary at night. Deep green page, ivory ink, one thin gold line, thin large type. Calm first: the eye
lands on **지금 할 일 → 기한 지난 일 (if any) → task titles → everything else**. Structure (position, spacing, size,
weight, ink level) carries hierarchy; colour is a signal, not decoration. Tokens: `apps/mobile/src/theme/tokens.ts`.

The app has one user, the owner. Nothing on screen exists to explain the app to a stranger.

## Rules (규칙)

1. **한 화면에 색은 두 가지까지** — the accent (gold), plus red only when something is overdue or destructive.
2. **One meaning per colour.** Accent = tap me / selected / progress / 지금. Red = overdue / destructive. Nothing else.
3. **One filled (solid accent) button per screen** — the FAB or one primary button. Everything else is `secondary`
   (neutral fill), `ghost` (no fill) or an outlined circle/pill. `Button kind="danger"` is red text on a neutral fill.
4. **Status colour only as small marks** — icon, short text, dot, thin line. Never a card background, strip or band.
5. **No colour in reading text** except an overdue date (red) and an inline action link (accent).
6. **Priority is `!!!` / `!!` / `!`** before the title (bold, text colour), never a colour. Screen readers hear
   "우선순위 가장 높음/높음/보통" (`taskA11yLabel`).
7. **Structure before colour.** Fewer boxes: headings + spacing + hairlines; no card inside a card; no badges that do
   not change a decision.
8. **Icons next to text are one step lighter** than the text (`textMuted` / `textFaint`), unless selected.
9. **One neutral temperature**: every neutral is a faint green tint (OKLCH hue ≈ 165°, 125–185°) or the ivory of
   paper and ink (hue ≈ 88°), chroma < 0.04: 종이 = ivory pages, green ink; 밤 = green pages, ivory ink. No #000 / #FFF.
10. **Two modes, tuned separately.** Dark (밤, the default) is the reference look; light (종이) is ivory paper with
    deep-green ink and a darker ochre accent. Neither is an inverted copy of the other.
11. **Contrast floor**: text ≥ 4.5:1, icons/controls ≥ 3:1, on the real background (tested in `tokens.test.ts`).
12. **Grayscale check**: the order 지금 → overdue → titles → meta must still read in a black-and-white screenshot.
13. **User colours live in one small mark.** List colours only on the list icon in the 목록 tab and list pickers.
    Habit colours are stored but not drawn. Weekends are not coloured.
14. **No instructions on screen (화면에 설명 금지).** No gesture hints ("길게 눌러…", "눌러서…", "밀어…"), no sentence
    explaining how a screen sorts, groups or works, no caption restating its heading, no subtitle under a screen
    title. Allowed: one-line empty states, errors, destructive confirmations, settings descriptions of one line.
15. **One name per thing (이름은 하나).** A section, tab or filter label is one word or one short phrase. Matrix
    quadrants are 먼저 / 계획 / 오늘 / 나중에 with `QuadrantIcon`.
16. **Nothing boxed above the first row.** Above the first content row a screen has its header, at most one segmented
    control, and box-less one-line rows (지금, 지난 일, filters). No bordered cards or filled bands there.
17. **One number per fact (숫자는 한 번).** A count or a percentage appears once per screen. No "3/10" next to a
    progress line that already shows it, no "N개 남음" subtitle above the list that holds them.
18. **Header: at most one icon on the right** (usually `more-horizontal`, opening a sheet with every secondary action:
    검색, 보기, 정렬, 선택, 공유, 설정 …). Back arrow on the left of pushed screens.
19. **Rows show title + one meta.** A task row in 오늘 shows priority mark, title and its time (or overdue date) only.
    Notes, tags, list, duration and repeat live in the task screen. Other lists may add one more faint meta item.
20. **Type has two weights, one family.** Pretendard ExtraLight (`display`, `titleLight`; tight negative tracking) for
    dates and screen titles and Pretendard Light (`bodyLight`) for the 지금 title, bundled and loaded at start;
    regular-to-bold Pretendard for everything you read in lists and controls. No serif: it read as old, not refined. Small gold eyebrows
    (`eyebrow`: 12 px, letter-spacing 1 — wider spacing breaks Hangul apart) name a block once ("지금", "토요일").
21. **Tab bar: icons only**, no labels, no pill. Selected = accent icon; others `textFaint`. Overdue shows a 6 px red
    dot on 오늘, never a number.

## Tokens by role (역할별 토큰)

| Role | Token | 종이 (light) | 밤 (dark, default) |
|---|---|---|---|
| Page | `background` | `#F5F0E4` | `#0E201C` |
| Card, sheet | `surface` / `surfaceElevated` | `#FAF6EC` / `#FFFCF4` | `#132823` / `#18302A` |
| Neutral fill (inputs, secondary buttons, empty cells) | `surfaceMuted` | `#EAE3D3` | `#1D3730` |
| Hairline | `border` | `#DDD5C3` | `#26413A` |
| Unchecked ring, input outline | `control` | `#7C8575` | `#6E8C83` |
| Titles, task titles, `!!!` | `text` | `#1A2D27` | `#F4EEDF` |
| Meta, group headings | `textMuted` | `#56655E` | `#A8BAB2` |
| Counts, completed, placeholders | `textFaint` | `#7C877F` | `#7D958D` |
| Filled button, FAB, checked, progress | `accent` | `#8A6A1E` | `#D2B676` |
| Accent text / links / selected / eyebrow | `accentText` | `#7D5F17` | `#D9C089` |
| Selected chip background (only) | `accentSoft` | `#F0E7D0` | `#203A31` |
| Text on accent | `onAccent` | `#FFFCF4` | `#0E201C` |
| Progress ramp | `accentRamp` | 22 % / 50 % / 100 % accent over surface | same |
| Overdue, destructive | `danger` | `#B1402E` | `#EBA08C` |

Values are targets: if a contrast test in `tokens.test.ts` fails, move lightness only (keep hue and chroma).
Accent options (외관): 금색 (default), 세이지, 강철, 아이보리 (`palettes.ts`). Every earlier accent id
(파랑, 청록, 보라, 슬레이트, 주황, 분홍, 초록) reads back as 금색. Theme mode default is 다크 when nothing is stored.

## Locked in code (코드로 잠금)

- Colours come **only** from `useTheme().colors`. Hex / `rgb()` / `hsl()` / alpha suffixes (`+ '2E'`) / named colours
  anywhere else in `apps/mobile/src` fail `npm test` (`src/theme/colorBudget.test.ts`, allow-list in `colorBudget.ts`).
- Gesture hints on screen (`길게 눌러`, `눌러서`, `밀어 `, `끌어서`) fail `npm test` (`src/theme/copyBudget.test.ts`);
  accessibility labels and hints, toasts, comments, widgets and notifications are exempt.
- New role? Add a token in `tokens.ts` for both modes and a contrast assertion in `tokens.test.ts` first.
- Before reporting UI work: run the preview harness, light and `--dark`
  (`EXPO_OFFLINE=1 node scripts/preview/run.mjs --shots scripts/preview/calm-shots.mjs --out <dir> [--dark]` in
  `apps/mobile`), look at the shots, and count hues per screen (≤ 2).
