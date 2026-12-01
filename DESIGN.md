# Dayframe Core UX/UI Design System

Look: **숲 밤 / 종이** — a paper diary at night. Deep forest-green page with ivory ink (밤, dark, the default) or ivory
paper with deep-green ink (종이, light), one thin gold accent, and red only for what is late or destructive. Calm first:
structure (position, spacing, size, weight, ink level) carries hierarchy; colour is a signal, not decoration. One user,
the owner: nothing on screen exists to explain the app to a stranger. Tokens: `apps/mobile/src/theme/tokens.ts`.

## Palette (팔레트)

| Role | Token | 종이 (light) | 밤 (dark, default) |
|---|---|---|---|
| Page | `background` | `#F5F0E4` | `#0E201C` |
| Card / sheet, toast | `surface` / `surfaceElevated` | `#FAF6EC` / `#FFFCF4` | `#132823` / `#18302A` |
| Neutral fill (inputs, secondary buttons, empty cells) | `surfaceMuted` | `#EAE3D3` | `#1D3730` |
| Hairline | `border` | `#DDD5C3` | `#26413A` |
| Titles, task titles, `!!!` | `text` | `#14251F` | `#F4EEDF` |
| Meta, group headings | `textMuted` | `#3B4B43` | `#A8BAB2` |
| Counts, completed, placeholders | `textFaint` | `#56655C` | `#7D958D` |
| Overdue, destructive | `danger` | `#B1402E` | `#EBA08C` |
| Faint red wash (a repeated mistake) | `dangerSoft` | `#F6E2DD` | `#351F1C` |

Accent (외관 → 강조색, `palettes.ts`): **골드** (`gold`, default: `#8A6A1E` / `#D2B676`), 세이지, 블루 (`steel`), 모노
(`ivory`), 바이올렛 (`royal`, kept so an earlier choice reads back as itself). Each gives `accent` (fills, checked, progress),
`accentText` (links, selected, eyebrows), `accentSoft` (selected chip or row only) and `accentRamp` (22 / 50 / 100 %).
Theme mode defaults to 다크. Task titles use Pretendard Medium in both modes.

## Five UX laws (5대 불변 법칙)

1. **Long press never deletes.** Long press = select, drag to reorder, or a context sheet. Nothing else.
2. **Sortable task lists** (오늘, 목록 in 직접 정렬): hold and drag to reorder; release in place to enter multi-select
   with that row selected and the BatchBar shown. Unsortable lists (예정, matrix, search, 완료한 일): long press = select.
3. **A subtask is never deleted or given the parent's `TaskMenu` by a long press.** It opens `SubtaskMenu`: 이름 수정,
   상위 할 일로 분리, 세부 설정 열기, divider, 삭제 (danger, with undo).
4. **Swipe**: left→right = the positive action at once (complete by default, with undo); right→left only reveals buttons
   and a second tap runs one — a swipe alone never deletes. A subtask's right→left shows `[삭제]` only.
5. **Every delete has a safety net.** Soft-deletable items vanish at once with a `실행 취소` toast; permanent or
   container deletes (목록, 섹션, 태그, 저장 필터, 습관, 집중 기록, 일기, 실수노트) ask in a confirm sheet (or offer undo).

## Rules (규칙)

- **At most two hues per screen**: the accent, plus red only when something is overdue or destructive.
- **One filled button per screen** — the FAB or one primary button; everything else secondary, ghost or outlined.
- **Status colour only as small marks** (icon, short text, dot, thin line), never a band; `dangerSoft` is the one wash.
- **Priority is `!!!` / `!!` / `!`** before the title (bold, text colour), never a colour: the checkbox ring stays the
  neutral `control`, and a row's 3 px left bar appears only for keyboard focus (`accent`).
- **Contrast**: text ≥ 4.5:1, icons and controls ≥ 3:1 on their real background, WCAG AA (`tokens.test.ts`).
- **Shared parts**: completion = round `Checkbox`; multi-select = rounded-square `SelectBox`; switches = `AppSwitch`;
  back = `safeBack()`.

## Vocabulary (용어)

`완료한 일` · `직접 정렬` · `우선순위순` · `오늘 정리` (local plan) · `AI 하루 계획` · `AI 비서` (hub) · `AI 비서 설정`
(key, model) · `외부 AI 연동 (MCP)` · `연속 추가` · `AI로 다시 정리` · `#목록` · `@태그` · brand `Dayframe`.

## Locked in code (코드로 잠금)

- **Token discipline**: colours come only from `useTheme().colors`. Hex, `rgb()`, `hsl()`, alpha suffixes or named
  colours anywhere else in `apps/mobile/src` fail `npm test` (`colorBudget.test.ts`, allow-list in `colorBudget.ts`).
  A new role gets a token for both modes in `tokens.ts` and a contrast assertion in `tokens.test.ts` first.
- **Clean copy**: no gesture hints on screen (`길게 눌러`, `눌러서`, `밀어 `, `끌어서`) — `copyBudget.test.ts`. No sentence
  explaining how a screen works; one-line empty states, errors, confirmations and setting descriptions only.
- Before reporting UI work: run the preview harness (`apps/mobile/scripts/preview/README.md`) light and `--dark` and
  look at the shots.
