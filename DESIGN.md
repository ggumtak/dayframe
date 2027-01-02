# Dayframe Core UX/UI Design System

Look: **neutral and clear** — pale grey canvas with near-white cards (light) or cool charcoal with lifted cards (dark),
near-black / off-white ink, one accent (블루 by default), and a fixed set of semantic colours: the four priority colours
and red for what is late or destructive. Calm first: structure (position, spacing, size, weight, ink level) carries
hierarchy; colour is a signal, not decoration. One user, the owner: nothing on screen exists to explain the app to a
stranger. Tokens: `apps/mobile/src/theme/tokens.ts`.

## Palette (팔레트)

| Role | Token | Light | Dark |
|---|---|---|---|
| Canvas | `background` | `#F3F4F6` | `#121316` |
| Section / list card, tab bar, task toolbar | `surface` | `#FDFDFE` | `#1C1D22` |
| Drawer, sheet, modal | `surfaceElevated` | `#FEFEFF` | `#25272E` |
| Toast | `toast`, line `toastBorder` | `#DDE1E9`, `#C3C9D5` | `#363A45` |
| Inputs, search bar, secondary buttons, pressed | `surfaceMuted` | `#EBEDF2` | `#2C2F38` |
| Hairline | `border` | `#E2E5EC` | `#323540` |
| No-priority checkbox outline, switch off | `control` | `#707786` | `#858B99` |
| Titles, task titles | `text` | `#181A20` | `#F2F4F8` |
| Meta, icons, group headings | `textMuted` | `#464C5C` | `#A6ADBC` |
| Completed, counts, placeholders | `textFaint` | `#616879` | `#7E8594` |
| On an accent / danger fill | `onAccent` / `onDanger` | `#FEFEFF` | `#121316` |
| Overdue, destructive | `danger` | `#CB292C` | `#F67472` |
| Faint red wash | `dangerSoft` | `#FDECEC` | `#351E22` |

Theme mode defaults to **시스템** (follows the phone, like the splash screen, so the first paint never flashes the other
mode); a stored 라이트 or 다크 choice is kept. Task titles use Pretendard Medium 16 / 22 in both modes (`type.taskTitle`).

Accent (테마 및 화면 → 강조색, `palettes.ts`): **블루** (`blue`, default: `#3B66F0` / `#638CFF`), 인디고, 민트 (`teal`),
앰버, 모노. Each gives `accent` (the one filled button, FAB, focus ring, progress, a checked no-priority box), `accentText`
(links, selected, eyebrows), `accentSoft` (selected chip or row only) and `accentRamp` (22 / 50 / 100 %). Earlier accent
ids (`gold`, `sage`, `steel`, `ivory`, `royal` and older) are in `RETIRED_ACCENTS` and read back as 블루.

## Priority (우선순위 4색)

Every place that shows a priority uses the same four colours (`priorityTone` / `quadrantTone` in `tokens.ts`):

| Priority | Mark | Outline · flag (`priorityX`) | Mark · label (`priorityXText`) | Wash (`priorityXSoft`) |
|---|---|---|---|---|
| 1 높음 | `!!!` | red `#D62828` / `#FF5C63` | `#C92424` / `#FF757B` | `#FDECEE` / `#381E22` |
| 2 중간 | `!!` | amber `#C07302` / `#FFB830` | `#9B5903` / `#FFC554` | `#FEF5E4` / `#362A16` |
| 3 낮음 | `!` | blue `#3B66F0` / `#5C85FF` | `#2B53D6` / `#7DA0FF` | `#EBF0FF` / `#1D2947` |
| 4 없음 | — | `control` | `textMuted` | none |
| Matrix 나중에 | — | green `#1F8A56` / `#48C78E` (`priorityQ4`) | `#097747` / `#5DD39E` | `#E6F5ED` / `#183329` |

- **Task checkbox** (`Checkbox`): a rounded square (20 dp, radius 5, 1.8 outline) in the task's priority colour with its
  wash inside; 없음 is the neutral `control` outline, empty. Checking fills it with that colour (없음: the accent) and a
  check; a settled completed item is a quiet grey (`textFaint`) square. Tasks and subtasks only — habit rings stay round.
- **Habit priority** uses the same picker, marks and colours. The round check-in ring keeps its progress arc and the
  habit keeps its own emoji and colour. Missing or unknown priority means 없음. The 할 일 habit card shows every 높음
  habit before the fold, extending the visible rows when manual order or a chain puts one further down.
- **Multi-select mark** (`SelectBox`): a circle — a thin `control` ring, or a filled accent disc with a check — so it is
  never confused with the square checkbox beside it.
- **Mark**: `!!!` / `!!` / `!` before the title in `priorityXText` (`PriorityMark`); its length is still the signal, so it
  survives greyscale and colour-blindness. Screen readers hear `우선순위 높음`.
- **Pickers**: one component (`PriorityPicker`): flag in the priority colour + `높음 · 중간 · 낮음 · 없음`, always in that
  order — task detail, quick add, BatchBar, task menu, triage, the timeline sheet, AI 정리.
- **Eisenhower matrix**: a 2×2 grid of cards whose header wears the quadrant colour (먼저 = 높음, 계획 = 중간, 오늘 = 낮음,
  나중에 = green); the header opens the quadrant on its own, with a back button (Android back and Esc too).
- **Timeline blocks**: a 3 px left edge and a faint wash in the priority colour (없음: the grey `control` edge on
  `surfaceMuted`, so it never reads as 낮음 under the blue accent).
- Priority colours are semantic marks, not buttons: they never count as a filled button.

## Layout: app bars, cards, drawer (화면 구조)

- **App bar** (`Header` in `components/ui.tsx`) uses one 52 dp line with a 20 dp bold title and optional date and
  day type. The right side holds screen actions and ends with 설정 when space allows (on 할 일, 목록 and 예정 it is in the drawer). 할 일 · 목록 · 예정 start with
  ☰ to open the drawer. Pushed screens start with a back arrow. On 할 일 the date opens the picker and `오늘`
  shows only on another day. The day type opens its picker and a long press opens the calendar of days.
  A sideways swipe on the bar moves one day and a swipe on 예정's week strip moves one week. ← / → moves a day and T returns to today.
  예정's week strip is a card with the month calendar's top line (`‹` range, `오늘` when away, `›`). The selected date has a filled circle, today has an outline when unselected, and
  solid, hollow and red dots indicate open tasks, repeat previews and overdue tasks. The month picker uses the same dots.
  Below 할 일's bar one line says how much of the whole day is done, habits shown as list rows included (`3/10 완료`, over `하루 한눈에 ›`, which it opens),
  `지난 일 2` while there is any, and has one named button for the other view (`시간표`, there `목록`). On wide tablets the
  timeline already sits beside the list and the button is gone. 습관 has
  `할 날 보기` in ⋯, one tile that unfolds 전체 · 출근하는 날 · 쉬는 날, a view filter that says so in one line above the list while it is on.
- **Navigation and capture**: the selected bottom tab has a tinted icon background and bold label. Segmented controls
  give the current option a distinct surface. Quick add rests on four equal
  places: 일정, 목록, 더 보기 and 추가. A tile shows its value and opens its choices above it; anything else that is set shows as a pill with ✕.
  The add button carries the number of tasks for multi-line entry. 연속 추가 applies only to the current sheet. 검색 rests on recent searches
  and three rows; all filters are in one sheet, one kind at a time. 예정
  uses a header + button to keep controls clear on short screens. The default bar shows 할 일 · 목록 · 예정 · 습관 · 집중 · 성장 · 운동 · 기록.
  At normal scale all eight fit at 360 and 412 dp. At 320 dp 목록 and 기록 move to 더. If labels or 44 dp wide targets
  no longer fit, 더 lists the overflow in the saved order. Hidden tabs stay hidden.
- **Canvas and cards**: content sits on `background` in cards (`SectionCard`: `surface`, 16 dp radius (`radius.card`),
  hairline border, 12 dp from the screen edges (`CARD_INSET`), 10 dp apart (`CARD_GAP`)). A card's optional header line
  is inside it (section title, count, an action on the right); rows run edge to edge inside and keep their own inset
  hairlines, none under the last row. Padded blocks (settings groups, search filters, the habit week) use `Card`.
  Cards never clip (`overflow` visible): a row lifted for dragging keeps its shadow, and swipe actions stay inside the
  row. 10 dp of padding above the first row and below the last keeps square rows clear of the corners. Inside a card,
  rows paint `surface` at rest (`useRowBackground` / `useOnCard`).
- **지난 일** (할 일 and 예정, unfolded): two lines, and only three things that look like buttons. The title's line carries
  `여러 날로` and `선택 삭제` as plain words (44 dp targets; each opens a sheet). Below, 8 dp clear of them, three equal
  thirds of one line act on everything at once: `모두 오늘로`, `모두 완료` and, under the right thumb, `모두 삭제` (danger ink), all
  52 dp, `surfaceMuted`, no outline, 12 dp apart. The first names its number only where it takes more than the title counts.
  Completing and deleting act at one tap with a 10 s undo. `모두 완료` counts as done yesterday, so today's 완료한 일 stays what was
  done today, and a repeating task goes on to today's own occurrence; deleting only passes over the missed one. Where three do
  not fit (large text) `모두 삭제` takes a whole line under the other two; nothing is cut or shrunk. Nothing here runs by itself when the day changes. Multi-select has `모두 오늘로` and `여러 날로` as the halves. The
  timetable keeps the title's line alone, `모두 오늘로` and `여러 날로` as its words.
- **할 일** (route `index`, one day at a time, today on every start and after the day rolls over): one job, finishing the
  next thing. Under the summary line: `차례로 시작` (a run through the whole list) · 지난 일 when unfolded · one sortable
  list from edge to edge (habit rows share the same drag order) · then one quiet 48 dp line each, only while true:
  `습관 5개 남음` (above or below, by setting; opens 습관), `읽을 책 153쪽까지` (`오늘 분량 완료` once read), `오늘 돌아보기` (in the evening, once written, on past
  days, or asked for in 하루 한눈에; it unfolds the same autosaving field), `완료한 일 3개`. Text is 20, 16 and 13 only, rows are at least
  56 dp, and the + at the bottom right is the one filled button. Every open row has its check, its title and one grey line, and
  its own start button in one column at the right: ▶, or the word 시작 on the one row the day recommends
  (지금 · 다음 · 추천). A task marked for the evening shows a moon. `루틴 시작` ends the line of
  `차례로 시작` while there is a routine to start. Two more quiet lines come and go with the day: `하루의 다짐 정하기` until noon while
  none is chosen, and from 18:00 `남은 일 6개 내일로`, which acts at one tap with an undo.
  **⋯ asks one thing, how the list looks**: three equal tiles for the views, three for 시간대 · 정렬 · 그룹 with what each is set to
  (one unfolds at a time), then 여러 개 선택 and 공유. **하루 한눈에 is the day as a whole**: how much is left, the next task with
  집중 시작, up to three equal counts that open their lists, then two to a line what fits the day: 오늘 정리 · 남은 일 내일로 (asks which part
  when the chosen 시간대 has tasks) · 오늘 돌아보기 · 일기에 남기기 · 하루의 다짐 정하기 while none is chosen and its
  morning line is not on the list.
  검색 and 설정 are in the drawer, where habits stand is in 설정 → 할 일. A day ahead shows its habits faint and not checkable; a
  past day checks them in for that date. 출근 / 쉬는 날 of any date = what was set for it, else the usual week (설정 → 할 일 ·
  시간 기준 → 출근하는 요일), else 월–금 출근 (`dayKindOn`). Grouped views get one card per group, plus 핵심 and 저녁 cards. Selection hides the habits and 완료 cards.
  목록, 예정 (one card per day with tasks; empty days are one quiet line between cards), 검색, 완료한 일 and 설정 follow
  the same canvas and cards. The habit circles wrap into more rows with a count of hidden habits and an explicit
  expand or collapse button. 기록 한눈에 보기 shows achieved counts above the daily bars.
- **집중** does one thing: one session. Before a start it holds the four named modes, the clock (its one sheet has
  the length, and two boxes, 반복 횟수 and 휴식, that open in place), a grey line that says what the next press runs, the last three lengths used, one line for
  what it is for, 집중 시작, and today's time. While it runs there is ⋯, what it is for, 일시정지, `+5분` and 완료; 취소 takes the
  place of `+5분` while paused. At most 16 pressable things before a start and 5 while it runs, the box and subtasks of a
  linked task aside, in 20, 16 and 13 only beside the clock (`calm-focus-shots.mjs` counts both). Suggestions wait in
  the sheet of `무엇에 집중할까요?` and never link themselves. The daily goal, the week and the records are on 집중 기록.
  While it runs ⋯ holds what changes this session and four places; the rest is in 집중 설정. 명상 has the same shape: clock, three lengths,
  할 일·습관, 소리, start.
- **성장** starts with a seed and one name. The branch uses the chosen accent and a fixed leaf layout. Rest days
  leave it intact. Resume from the last written cue, see one weekly commitment and compare dated records under
  처음과 지금. Keep measurements neutral. Linked practice details stay local to the app's views. The calendar
  uses the title 이번 주 연습. Wishes stay in 기록 with a link in each direction.
  Its first card is the book being read: its page moves right there, and the title opens 독서 계획.
- **독서 계획** is one book at a time. Its card has the pages left today, the bar, `−10` `−1` the page `+1` `+10` (the page is a
  number box, every tap is saved) and one button that changes with the day: `오늘 145쪽까지 기록하기`, then `이 책 다 읽었어요`.
  Everything else about the book is behind its one ⋯, the other ways to record and the order of the books too. Under
  `다음에 읽을 책` a tap brings a book up to the card. The goal and the records are two quiet lines at the bottom.
- **습관** is for recording today. Under the header and the 습관 · 피부 strip: `기록 보기` with this week's %, `어제 빠진
  습관 n개` only when a daily habit was due yesterday and has nothing recorded, then today's habits by time of day. A row
  is the name (opens the habit), one grey line (streak, week count, sets or steps) and one ring that records a unit; a
  habit with steps adds `n단계 시작`. Settled rows stay in place in quiet ink. Habits that are off today fold into one line
  at the bottom. The week squares, timer, amount and steps live on the habit's page, the day bars in 기록 한눈에 보기, and
  the view filter, 오늘 남은 습관, 순서 바꾸기, 보관한 습관 and routine runs under ⋯. Text here is 20, 16 and 13 only. Keep the list mounted
  during a switch so the scroll position, filter, selection and active routine survive. 추천 습관 uses one card per category, frequency below each name and a separate 48 dp add button. Load skincare only on demand.
  The 피부 section opens on today's logical weekday and shows morning and evening products together. The current
  period uses the accent. Whole rows toggle today's checks. Other weekdays and the week overview are read-only.
  자세히 shows the original steps, notes, references and saved versions. Narrow tables repeat each column heading.
- **운동** answers three things between sets: which set, what to lift, and where to press. Nothing on the live screen is
  said twice. The top bar holds the name, one count (`12/36세트`), the clock and 종료, with the rest timer under it.
  The action bar is one filled 72 dp key that names the set it finishes, with its target and exercise under it (`2세트 완료하기` ·
  `32.5 kg × 9회`, on two lines when the name is long), and a small 되돌리기 beside it (dim until there is something to take back). Nothing else goes in that bar: the key keeps
  the width. A second press within 400 ms counts as the same press. 되돌리기 takes back a set, 모두 완료 or numbers filled in from 지난번.
  A running workout has the screen to itself: no tab bar. ← and Android's Back both leave to the tab it was opened from, and a dot on
  운동 (on 더 when it is in there) says it is still running.
  A rest is the time left at 52 dp over three equal keys, −5 · +5 · 건너뛰기, then the sets. RPE, 오늘 컨디션 and long text are not on it, and each has
  a place with a name: press a finished set for its kind and RPE, 오늘 컨디션 is in 운동 마치기, and a long text is one line named after what
  it holds (`비고 · 지난번 메모`) that opens with a press and folds again with the next rest.
  Home shows the next routine once, in its own card with all its exercises and 시작. The list below skips it and keeps
  the saved numbers. `자유 운동 시작` is a text key under 시작. 프로그램, 최고 무게, 순서 바꾸기 and 전체 루틴 are named rows with their value in one card
  after the list. A routine is copied or deleted at the end of its page, a record deleted there too. Rows carry a name and one line of counts, not exercise names.
  Only a past 자유 운동 also shows its first exercises, because they all have the same name.
  A folded exercise is one name (up to two lines) and one line: sets done and the next target, or the result when finished.
  한 줄 메모 shows on it once a set is done or a line is written. The whole title folds and opens the card, so a stray press never swaps an exercise.
  ⋮ opens beside the button and holds at most seven rows: 운동 바꾸기, 휴식 타이머, 모두 완료, then 흐름 · 메모 · 팁, 세트 정리 and 묶음 운동 as pages of
  the same menu, 운동 삭제 last. In a running workout only an open exercise has it.
  An open exercise reads note → sets → `세트 추가 · 최근 기록` → 한 줄 메모. 모두 완료 is in ⋮ of the current exercise only and asks first. The 비고 shows whole, each week on its own
  line (`notes.ts`), because the app does not know which week it is and must not guess. Weeks that share a plan (`1·4주`) stay together, and a line that can
  be read in two ways stays whole. Past six lines, or with a 팁 or 지난번 메모 over two, the text folds behind a press. Text is never cut without that press. The routine editor puts 비고, 팁 and 대체 운동 below the sets.
  Sets are a grid: 세트 · 지난번 · kg · 회 · 완료. 지난번 stays put while typing, and has an accent outline when a press fills in different numbers.
  When large text leaves no room for that column it goes under the row, only when it differs.
  Open fields are boxes, finished ones are plain. The current row has the accent edge, the wash and a 완료 box; the 완료 target is 62 × 48 dp.
  Number sizes come from the width and text size (`grid` in `Editor.tsx`), never from shrinking to fit while typing.
  Empty fields use small regular `textMuted`, suggestions use medium `textMuted`, and entries use bold `text`.
  All meet 4.5:1 on both row backgrounds. Controls have 48 dp targets.
  운동 추가 is one place for name, sets and rest, in a routine and in a running workout. It stays open for the next exercise, names the last one
  added with 되돌리기 in its title row, so nothing below moves down under a second press, and closes only on ✕ or Back. A new exercise has 3 sets and the 기본 휴식, a known one the sets and rest of last time (shown at
  the right of its row). The 기본 휴식 stands under the label of the rest, and changes only on `n초를 기본으로 저장`, which shows when the rest differs. It never touches exercises already there.
  A half-typed exercise stays, and the 운동 추가 key shows its name. A folded exercise in the routine editor shows its sets and rest.
  Starting asks nothing: 오늘 컨디션 is a line above the first card until it is written, then only in 운동 마치기. Edit a session line in 운동 기록.
  최근 기록 opens up to three dates, kg×회, gaps and memos.
  A swap leaves checked sets and their memo under the performed name. The picker previews the replacement
  and offers 지난 값 사용. While typing, the rest is one row with the same three controls.
  종료 lists checked sets missing reps and unchecked sets per exercise. Tap a row to correct it or use
  이대로 저장 to keep the log as entered. An empty weight is saved as 맨몸, so the same sheet asks once about finished sets that have none, by exercise:
  one key answers for all, one goes to the first of them. It never asks about warm-ups, sets in seconds, or an exercise that was 맨몸 last time
  (`bodyweight.ts`), and saving works without an answer. The keys under the list never move and take every press; only what the
  answer moves inside the list ignores a press within 400 ms of it.
  The number pad takes the action bar's place
  while editing. 다음 changes fields. On the last field of an open set the same key says 세트 완료 and does what its box does;
  it stays dim until a count is typed. Rest keeps counting after the alert.
  The sheet marks the current exercise and
  routine default separately. Routine edits show removable chips below the note, hiding the 대체: line.
  Reorder views have drag and labelled arrows.
- **AI 비서** opens from all eight tabs, 피부, task and habit detail, and settings. Its first card shows the source,
  local 화면 찾기 and one connection prompt without a key. With a key, show the prompt and recent chats. Four tagged tools follow in two columns. The composer
  shows the source and a one-request writing attachment. Edits have selectable previews and deletes have a separate confirmation.
- **기록** keeps the same title and magnifier above six tabs in reading order, `관찰일기 · 우정잉 일기 · 실수노트` then
  `깨달음 · 버킷리스트 · 자유노트`. The `surfaceMuted` grid has a 3 dp inset and 2 dp gaps. Equal cells are at least 48 dp high.
  Use three columns when every label fits at both weights, otherwise two. Long labels wrap. The grid hides while the
  software keyboard is open. The bracket keys cycle through the six tabs. Tapping 기록 again opens 관찰일기, then today.
  관찰일기 at rest has one filled button, `10:00 기록 남기기`. The writing keys (the time and `내리기`, nothing else) come with the cursor, in a bar that
  keeps its height and shows the live count. 일기 검색, topics and AI랑 읽기 are in ⋯. Two empty days or more are one line that opens. Every date on the records screens is written `12월 18일 (금)`, with the year only from another year and the weekday left out where it is tight. An empty page offers `AI 주제 받기` under its grey words until the first letter. 깨달음 can show one 다짐 at the start of the scrollable 할 일 list across time filters.
  버킷리스트 keeps wishes in the chosen order. New and edited titles stay in memory across notebook changes until saved or cancelled.
  우정잉 일기 replaces the original editor with a black
  cover (`redaction`) and light writing (`onRedaction`). Only saved rewrites appear in search and count in the last
  seven days. 우정잉 일기는 하루에 여러 편을 쓴 순서대로 보여 주며, 원문은 글마다 그 자리에서 열고 날짜나 화면을 벗어나면 다시 가린다.
  고마웠던 건은 짧은 질문을 곁들이고, 오늘의 행복 기준은 글 수와 별개로 날짜마다 한 줄을 자동 저장한다.
  실수노트 links to the most recent unfinished review from the previous eight weeks.
  이번 주 메모 belongs to the selected Sun–Sat week, 지난 메모 folds earlier notes, and AI summaries expand beyond two lines independently of 원문.
- Empty 깨달음, 버킷리스트 and 자유노트 show a 24 dp icon in a 56 dp circle above a centered muted message, 24 dp below the
  preceding content. The first two keep their composers. An empty 자유노트 puts its only 새 글 쓰기 button below the message.
  The 깨달음 and 실수노트 edit sheets and the 깨달음 composer give paired buttons equal space with an 8 dp gap. They stack when needed.
- **모든 기록 검색** (`features/records`) opens from the magnifier beside 기록 or the row in 검색 that carries the search words over.
  Results are grouped by kind, four rows first. A result opens the exact entry. Android Back and the notebook magnifier
  return to the same results and query. 우정잉 일기 shows saved rewrites only, never originals. Nothing is written or fetched.
- **Task detail** (`app/task/[id].tsx`): app bar (← · list/section, or ↑ parent for a subtask · 에일리 · ⋯) → meta line (checkbox ·
  one `날짜 · 시간 · 반복` button that opens the date sheet · the priority flag on the right; `이번만 건너뛰기` under it for a repeat) →
  title (20 px bold), note and link chips, then chips only for what is set → `추가 설정`, a closed fold that names what it holds (태그, 소요
  시간, 먼저 끝낼 일, 진행 방식, 뽀모도로) → 하위 작업 card (`하위 작업 2/5`, a 3 dp progress line, rows with a small checkbox, inline rename, ≡ grip
  and ⋯; add field; 완료한 하위 작업 fold) → `집중 시작`, the one filled button, hidden while the keyboard is up. ⋯: 오늘의 핵심 and 오늘 저녁
  tiles, AI로 쪼개기, 복사 · 복제, 삭제.
- **Selection bar**: the same six buttons for one task and for many (완료 · 일정 · 우선순위 · 옮기기 · 더 보기 · 삭제). **일정 바꾸기**: days, calendar, then
  tiles with the value of 시간 and 반복; a value is cleared inside its own page.
- **목록** has one tool line: `필터 전체 ⌄` at the left, progress and 하나씩 정리 / 날짜 정리 at the right. A list's switches are in 목록 수정.
- **예정** lists seven days, later ones behind one line; the month lists one day until 전체 보기. **여러 날로 나누기**: one line per task with its
  proposed day, and that day opens the others. The four actions for all tasks stay below the list.
- **A habit's page** is its record: today, the week, two equal keys, one line `습관 설정` with the goal and time, then the past. **새 습관** asks for
  the name (five ideas behind `이름 예시`) and the goal; the rest is `추가 설정`, one line each with its value (`HabitForm.tsx`, shared by both). 습관's ⋯: the tile 할 날 보기, 오늘 남은 습관, 루틴 시작, 순서
  바꾸기, 여러 개 선택, 번갈아 집중 만들기, and 보관한 습관 while there are any.
- **Drawer** (`components/AppDrawer.tsx`): ☰ on 할 일 · 목록 · 예정 (and the command palette) slides it in from the
  left over the scrim, 84 % of the width up to 320 dp, on `surfaceElevated` with a lift. Top: account (→ 계정) and
  설정 by name, then 검색 as a full-width button. Then 목록 (전체, 미분류, each list with its own icon in its colour and its open count; `새 목록`
  in the heading), 우선순위표, 완료한 일, and 태그 and 저장된 필터 folded with their counts. Tabs are not repeated; `앞으로 7일` appears only while 예정
  is hidden. 태그 관리 (`TagManageSheet`, delete asks first) is the last row of 태그, or its own row without tags. The row
  for the screen in front is marked with `accentSoft`. Counts come from the cached queries the screens use. It closes on
  the scrim, a swipe left on the panel, Android back, Esc and after every tap; there is no edge swipe to open it (the
  left edge belongs to row swipes and the system back gesture). Lists open through 목록's own route params, so they work
  even when the 목록 tab is hidden.

## Five UX laws (5대 불변 법칙)

1. **Long press never deletes.** Long press = select, drag to reorder, or a context sheet. Nothing else.
2. **Sortable lists** (할 일, 목록 in 직접 정렬, 습관, 버킷리스트): hold and drag to reorder; on task rows, release in place enters
   multi-select with that row selected and the BatchBar shown. On 할 일 the habit rows (습관 표시 = 할 일 목록) share the
   same rounded-square checkbox and swipe gestures as tasks, open `/habit/[id]` on body tap, and drag-reorder only on
   long press (no adjust sheet or multi-select on release). On 습관, long-pressing a habit row drags across
   `아침 · 오후 · 저녁 · 언제든` groups that hold a habit (automatically updating its `timeOfDay`; 순서 바꾸기 also shows the empty ones). On the habit's
   page, a tap on a week square ticks that
   day (today or before) with undo, or opens that day's amount for a habit with a number to reach; a hold on the square
   ticks it too. The name and the rest of a 습관 row open `/habit/[id]`. A drop switches 할 일 to 직접 정렬 (one order for every day: rows not on the day shown are
   skipped). Unsortable lists (예정, matrix, search, 완료한 일): long press = select.
3. **A subtask is never deleted or given the parent's `TaskMenu` by a long press.** It opens `SubtaskMenu`: 이름 수정,
   상위 할 일로 분리, 세부 설정 열기, divider, 삭제 (danger, with undo).
4. **Swipe**: left→right = the positive action at once (complete by default, with undo); right→left only reveals buttons
   and a second tap runs one — a swipe alone never deletes. A subtask's right→left shows `[삭제]` only.
5. **Every delete has a safety net.** Soft-deletable items vanish at once with a `실행 취소` toast; permanent or
   container deletes (목록, 섹션, 태그, 저장 필터, 습관, 집중 기록, 일기, 실수노트) ask in a confirm sheet (or offer undo).
6. **A toast tells only what the screen does not.** It stays for an error, an undo, a refusal and a result out of sight
   (`why` in `showToast`); a change in plain view gets `say` or `sayDone`, which only a screen reader hears.

## Rules (규칙)

- **Colour budget per screen**: neutral surfaces + one accent + semantic colours only (the four priority colours and the
  danger red). No other hue, and no colour used as decoration.
- **One filled button per screen** — the FAB or one primary button; everything else secondary, ghost or outlined.
- **Status colour only as small marks** (icon, short text, dot, thin line, outline), never a band; the `*Soft` washes are
  the only tinted backgrounds (a selected option, a checkbox inside, a matrix header, a timeline block).
- A row's 3 px left bar appears only for keyboard focus (`accent`).
- **Contrast**: text ≥ 4.5:1, icons and controls ≥ 3:1 on their real background, WCAG AA (`tokens.test.ts`, which covers
  every priority token on every page tone, its own wash and a selected row).
- **Shared parts**: completion = rounded-square `Checkbox` (with `priority`); multi-select = round `SelectBox`; priority =
  `PriorityPicker` / `PriorityMark`; switches = `AppSwitch`; back = `safeBack()`; app bar = `Header`; cards =
  `SectionCard` / `Card`; tag rename and delete = `TagManageSheet`; a delete that cannot be undone = `ConfirmSheet`;
  finished tasks (오늘's 완료, 완료한 일, 목록's 완료, 검색's 완료한 일) = `CompletedTaskRow` + `CompletedInspectSheet`
  (`CompletedEntriesCard` for a list card), so they behave the same in all four places.

## One question at a time (고를 게 많은 화면 금지)

The owner's standing rule: no screen, sheet or menu may show too much or ask for too many choices. It applies to every change.

1. **One question.** Every screen, sheet and ⋯ answers one question that can be said in a few words. What answers another question
   goes to the screen that asks it.
2. **Count before you build.** At rest a menu has at most 8 things to press in at most 3 groups; a ninth may stand there only while something is
   going on (`루틴 시작` during a run). A screen, or a sheet that is one of its own (하루 한눈에), has at most 11 controls beside its rows
   and tabs, before anything is unfolded. More means something has to leave, not that the text gets smaller.
3. **A new row replaces one.** Nothing is added to a full menu. Never list what already has a door in the drawer, the tab bar,
   the header or the row itself. A set of views is the exception: it is shown whole, with the current one marked.
4. **At its moment.** What is true only for a while (evening, a copy waiting, nothing chosen yet) is one line while it is true.
5. **Show the value, hide the options.** A choice shows what it is set to and unfolds its options on a tap, one choice at a time.
   What is set once lives in 설정.
6. **Equal things look equal.** Two buttons side by side have one width, height and shape; three or more may take the
   width their words need, at one height. At most one filled button. The action used
   most, or asked for by the owner, gets the easiest place (모두 삭제: the right end, one tap, with undo).
7. **One fact once.** No number, name or explanation twice on a screen. Help text only where a first use fails without it.
8. **Nothing gets lost.** When something leaves a screen, the pull request says where it lives now, and a screen check taps it there.

Look at how apps on the market solve it first. Lock the count of a changed screen in its check (`today-menu-shots.mjs`,
`calm-today-shots.mjs`, `calm-focus-shots.mjs`).

## Vocabulary (용어)

`할 일` (the first tab; 오늘 is a day, not the tab) · `출근하는 날` / `쉬는 날` · `완료한 일` · `직접 정렬` · `우선순위순` · `오늘 정리` (local plan) · `AI 하루 계획` · `AI 비서` (hub) · `AI 비서 설정`
(key, model) · `외부 AI 연동 (MCP)` · `연속 추가` · `AI로 다시 정리` · `성장` (tab) · `기록` (tab) · `관찰일기` · `우정잉 일기` · `버킷리스트` · `#목록` · `@태그` · brand `Dayframe`.

## 완료 효과와 하루 동선

- 체크 시 반짝임은 225ms, 실행 취소 안내 안의 에일리는 24프레임을 1초 동안 한 번 표시한다. 안내의 문구와 취소 버튼을 우선하며, 효과가 끝나기 전에도 다음 동작을 받는다. 동작 줄이기와 완료 효과 설정을 따른다. 완료 후 다른 시트를 열면 실행 취소를 시트 위에 표시하고 응원을 다시 재생하지 않는다.
- 할 일의 완료 수(`3/10 완료 · 하루 한눈에`)를 눌러 하루 한눈에를 연다. 작은 화면과 큰 글자에서는 다음 할 일 아래에 집중 시작을 배치한다. 지난 날과 앞날에는 오늘의 타이머나 남은 습관을 제안하지 않는다.
- 목록과 예정은 날짜별 막대와 예상 시간 표기를 공유한다. 빈 날, 시간 미입력, 반복 예정을 구분한다. 관찰일기의 하루 돌아보기에서는 선택 전까지 본문을 유지한다.

## Locked in code (코드로 잠금)

- **Token discipline**: colours come only from `useTheme().colors`. Hex, `rgb()`, `hsl()`, alpha suffixes or named
  colours anywhere else in `apps/mobile/src` fail `npm test` (`colorBudget.test.ts`, allow-list in `colorBudget.ts`).
  A new role gets a token for both modes in `tokens.ts` and a contrast assertion in `tokens.test.ts` first.
- **Native copies**: what Android draws outside React copies the tokens and must change with them: the splash and
  notification colour (`app.config.ts`), the focus notification and the timer pill over other apps
  (`modules/focus-live-notification/.../res/values(-night)/colors.xml`), the widgets' own windows
  (`OverlayActivity.buildPalette`), the app-block screen (`BlockOverlay`), and the widget picker previews
  (`scripts/widget-previews.mjs` reads `tokens.ts`; re-run it). The launcher icon keeps its own artwork colours.
- **Clean copy**: no gesture hints on screen (`길게 눌러`, `눌러서`, `밀어 `, `끌어서`) — `copyBudget.test.ts`. No sentence
  explaining how a screen works; one-line empty states, errors, confirmations and setting descriptions only.
- Before reporting UI work: run the preview harness (`apps/mobile/scripts/preview/README.md`) light and `--dark` and
  look at the shots.
