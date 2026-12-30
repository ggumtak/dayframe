// 새 할 일 and 검색: how much stands there at rest, equal halves, nothing cut, and every function that moved.
//   node scripts/preview/run.mjs --shots scripts/preview/add-calm-shots.mjs --out <dir> [--dark]
import assert from 'node:assert/strict';

import { quickAddCopy as copy } from '../../src/features/quick-add/copy.ts';
import { createFixtures, USER_ID } from './fixtures.mjs';
import { largeText, releases, rpc } from './record-preview.mjs';

const viewport = { width: 360, height: 780 };
const base = { path: '/', viewport, initScript: rpc + releases };
const FIELD = '할 일 입력', TYPED = '내일 오후 3시 치과', MORE = '더 많은 설정';
const click = label => ({ click: { label } }), type = (value, label = FIELD) => ({ fill: { label, value } });
const open = click('할 일 빠른 추가'), more = click(MORE), ways = click(`${copy.ways}, ${copy.waysInside}`);
const run = (...steps) => steps.map(measure => ({ measure }));
const seen = (page, label) => page.getByLabel(label, { exact: true }).filter({ visible: true });
const there = async (page, ...labels) => { for (const label of labels) assert.ok(await seen(page, label).count(), label + ' is missing'); };
const gone = async (page, ...labels) => { for (const label of labels) assert.equal(await seen(page, label).count(), 0, label + ' is still there'); };
const holds = value => page => page.getByLabel(FIELD).inputValue().then(text => assert.equal(text.trim(), value, text));

/** What can be pressed in the sheet, scrim aside; and whether a word is cut or a target is low. */
const sheet = (most, large, known) => async page => {
  const found = await page.evaluate(() => {
    const field = document.querySelector('[aria-label="할 일 입력"]');
    let root = field;
    while (!root.querySelector('[aria-label="할 일 추가"]')) root = root.parentElement;
    const box = e => e.getBoundingClientRect();
    const all = [...root.querySelectorAll('[role="button"], [role="switch"], [role="radio"], textarea, input:not([type="checkbox"])')].filter(e => box(e).width && !e.closest('[aria-hidden="true"]'));
    return all.map(e => ({ name: e.getAttribute('aria-label') ?? e.textContent, w: box(e).width, h: box(e).height, l: box(e).left, r: box(e).right,
      cut: [...e.querySelectorAll('[dir]')].some(x => !x.matches('textarea, input') && (x.scrollWidth > x.clientWidth + 1 || x.scrollHeight > x.clientHeight + 2)) }));
  });
  console.log('\n  pressables', found.length, found.map(e => `${e.name} ${Math.round(e.w)}x${Math.round(e.h)}`).join(', '));
  assert.ok(found.length <= most, `${found.length} things to press, at most ${most}`);
  for (const e of found) {
    if (!known?.test(e.name)) assert.equal(e.cut, false, e.name + ' is cut');
    assert.ok(e.l >= -1 && e.r <= page.viewportSize().width + 1, e.name + ' leaves the screen');
  }
  const halves = found.filter(e => e.name === '할 일 추가' || e.name === '더 많은 설정').map(e => Math.round(e.w));
  if (!large) assert.ok(Math.abs(halves[0] - halves[1]) <= 2, 'the halves differ: ' + halves);
};
const kept = title => ({ measure: page => page.getByText(title, { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 4000 }) });
/** A phone at 200%: the letters are drawn twice as large, and the app is told so (react-native-web always says 1). */
const twice = { measure: async page => {
  await page.route(/\/_expo\/static\/js\/.*\.js/, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replaceAll('fontScale:1', 'fontScale:2') });
  });
  await page.reload();
  await page.waitForTimeout(1500);
} };
const plain = [more, click('입력 자동 인식, 켜짐'), { click: { text: '입력 자동 인식 끄기' } }];
const asWritten = { expectText: '입력 자동 인식 꺼짐' };
/** Targets a finger can hit: 44 by 44 at least. */
const roomy = selector => ({ measure: async page => {
  const boxes = await page.locator(selector).filter({ visible: true }).evaluateAll(nodes => nodes.map(node => {
    const { width, height } = node.getBoundingClientRect();
    return [node.getAttribute('aria-label') ?? node.textContent, width, height];
  }));
  assert.ok(boxes.length > 1, selector);
  for (const [name, width, height] of boxes) assert.ok(width >= 43.5 && height >= 43.5, `${name} is ${width} by ${height}`);
} });
const small = { viewport: { width: 320, height: 640 }, deviceScaleFactor: 2, initScript: rpc + releases + largeText };

const when = { measure: page => page.locator('[aria-label^="일정 "][aria-label$=" 바꾸기"]').click() };

const add = [
  { name: 'ac-rest', steps: [open, { wait: 300 }, { measure: sheet(6) }] },
  { name: 'ac-typed', steps: [open, type(TYPED), { wait: 300 }, { measure: sheet(11) }] },
  { name: 'ac-full', steps: [open, type('내일 오후 3시 치과 30분간 매주 #개인 @전화 p1'), { wait: 300 },
    ...run(page => there(page, '소요 시간 지우기', '반복 지우기', '목록 지우기', '태그 전화 지우기', '우선순위 지우기', '일정 지우기')), roomy('[aria-label$=" 지우기"], [aria-label$=" 바꾸기"]')] },
  { name: 'ac-date', steps: [open, type(TYPED), click('일정 내일 오후 3:00 바꾸기'), { wait: 400 }] },
  { name: 'ac-time', steps: [open, type('치과'), click('오늘 일정 바꾸기'), click('시간, 없음'), { wait: 300 }, { snap: 'open' }, click('오후 2시'),
    ...run(holds('치과 오후 2시'), page => there(page, '시간, 오후 2:00')), type('17:30', '시간 직접 입력'), click('적용'),
    ...run(page => there(page, '시간, 오후 5:30')), click('시간 없음'), ...run(holds('치과')),
    click('소요 시간, 없음'), { wait: 200 }, { snap: 'duration' }, click('30분'), click('반복, 없음'), { wait: 200 }, { snap: 'repeat' }, click('매주'),
    ...run(page => there(page, '소요 시간, 30분')), { press: 'Escape' }, ...run(page => there(page, '소요 시간 지우기', '반복 지우기'))] },
  // A typed time goes along to the next setting; one that cannot be read stays where it was typed. Closing 일정 drops it.
  { name: 'ac-time-carry', steps: [open, type('치과'), click('오늘 일정 바꾸기'), click('시간, 없음'), type('17:30', '시간 직접 입력'), click('소요 시간, 없음'),
    ...run(page => there(page, '시간, 오후 5:30', '소요 시간 없음')), click('30분'), click('시간, 오후 5:30'), type('엉뚱', '시간 직접 입력'), click('반복, 없음'),
    ...run(page => there(page, '시간 직접 입력'), page => gone(page, '반복 없음')), type('18:20', '시간 직접 입력'), when,
    // Today or tomorrow, by the clock of the machine.
    ...run(page => page.locator('[aria-label^="일정 "][aria-label$=" 오후 5:30 바꾸기"]').waitFor({ timeout: 3000 }), page => gone(page, '시간 직접 입력'))] },
  // A range is one word in the title: closing leaves it alone, and moving it keeps its length.
  { name: 'ac-time-range', steps: [open, type('내일 회의 14:00-15:00'), when, click('시간, 오후 2:00'), type('17:30', '시간 직접 입력'), when, ...run(holds('내일 회의 14:00-15:00')),
    when, click('시간, 오후 2:00'), type('17:30', '시간 직접 입력'), click('시간, 오후 2:00'), ...run(holds('내일 회의 14:00-15:00')),
    click('시간, 오후 2:00'), type('17:30', '시간 직접 입력'), click('소요 시간, 1시간'), ...run(page => there(page, '시간, 오후 5:30', '소요 시간, 1시간')), { snap: 'moved' },
    when, ...run(page => there(page, '일정 내일 오후 5:30 바꾸기', '소요 시간 지우기'))] },
  { name: 'ac-time-range-apply', steps: [open, type('내일 회의 14:00-15:00'), when, click('시간, 오후 2:00'), type('17:30', '시간 직접 입력'), click('적용'), ...run(page => there(page, '시간, 오후 5:30', '소요 시간, 1시간')),
    click('오후 2시'), ...run(page => there(page, '시간, 오후 2:00', '소요 시간, 1시간'))] },
  // With recognition off a typed time never turns it on by itself.
  { name: 'ac-plain-time', steps: [open, type('내일 회의'), ...plain, click('오늘 일정 바꾸기'), click('시간, 없음'), type('17:30', '시간 직접 입력'), click('오늘 일정 바꾸기'), asWritten, ...run(holds('내일 회의')),
    ...['소요 시간, 없음', '반복, 없음'].flatMap(part => [click('오늘 일정 바꾸기'), click('시간, 없음'), type('17:30', '시간 직접 입력'), click(part), asWritten, ...run(holds('내일 회의')), click('오늘 일정 바꾸기')])] },
  // With recognition off, clearing a default never reads the title again.
  { name: 'ac-plain-undated', steps: [open, type('내일 회의'), ...plain, asWritten, click('오늘 일정 바꾸기'), { wait: 200 }, click('시간, 없음'), click('시간 없음'), asWritten,
    click('소요 시간, 없음'), click('소요 시간 없음'), click('반복, 없음'), click('반복 없음'), asWritten, click('반복, 없음'), click('날짜 없음'), asWritten,
    ...run(holds('내일 회의'), page => there(page, '날짜 선택')), { snap: 'open' }, { press: 'Control+Enter' }, { expectText: '내일 회의 추가했어요.' }] },
  { name: 'ac-plain-unlisted', storage: { 'dayframe-personal-prefs-v1': JSON.stringify({ quickAddDefaultProjectId: createFixtures().projects.find(p => p.name === '개인').id }) },
    steps: [open, type('회의 #업무'), ...plain, asWritten, click('기본 목록 개인 바꾸기'), click('미분류'), asWritten, ...run(holds('회의 #업무'), page => there(page, '목록 선택')),
      click('오늘 일정 바꾸기'), click('날짜 없음'), asWritten, { press: 'Control+Enter' }, { expectText: '회의 #업무 추가했어요.' }] },
  { name: 'ac-list', steps: [open, type(TYPED), click('목록 선택'), { wait: 300 }, { snap: 'open' }, click('개인'), ...run(page => there(page, '목록 개인 바꾸기')), click('목록 지우기'), ...run(page => there(page, '목록 선택'))] },
  { name: 'ac-more', steps: [open, more, { wait: 400 }, { measure: sheet(17) }] },
  { name: 'ac-more-typed', steps: [open, type(TYPED), more, { wait: 400 }] },
  // The words a date was read from, kept in the title.
  { name: 'ac-words', steps: [open, type(TYPED), more, click('입력 자동 인식, 켜짐'), { wait: 300 }, { snap: 'open' },
    { click: { text: '‘내일’ 제목에 남기기' } }, more, click('입력 자동 인식, 켜짐'), { click: { text: '다시 인식' } }, { click: { text: '입력 자동 인식 끄기' } },
    { expectText: '입력 자동 인식 꺼짐' }] },
  { name: 'ac-ways', steps: [open, type(TYPED), more, ways, { wait: 300 }, { snap: 'open' }, ...run(page => there(page, '체크리스트', '템플릿', 'AI로 정리', '깨달음으로 남기기')),
    click('체크리스트'), { expectText: '+ 항목' }] },
  { name: 'ac-template', steps: [open, more, ways, click('템플릿'), { wait: 600 }, { expectText: '체크리스트 템플릿' }] },
  { name: 'ac-insight', steps: [open, type('천천히 해도 된다'), more, ways, click('깨달음으로 남기기'), { wait: 400 }, { expectText: '깨달음으로 남겼어요. 기록 → 노트함 → 깨달음에서 볼 수 있어요.' }] },
  { name: 'ac-set', steps: [open, type('보고서'), more, { measure: page => page.getByRole('radio', { name: '간단 체크' }).click() }, click('메모 입력'),
    { wait: 200 }, type('첫 장만', '메모'), more, click('메모 입력'), more, click('태그'), { wait: 200 }, { snap: 'tags' }, click('전화'), more, click('먼저 끝낼 일'), { wait: 300 }, { snap: 'after' }, more,
    { measure: page => page.getByRole('switch', { name: '연속 추가' }).click() }, more, { wait: 300 },
    ...run(page => there(page, '진행 방식 간단 체크 바꾸기', '연속 추가 끄기', '태그 전화 지우기', '메모 입력')), { snap: 'chips' },
    // Adding keeps the sheet, the tag and the switch; what belonged to that one task goes.
    { press: 'Control+Enter' }, { wait: 500 }, ...run(page => there(page, '연속 추가 끄기', '방금 추가한 할 일 실행 취소'), page => gone(page, '진행 방식 간단 체크 바꾸기')), kept('추가됨 · 보고서')] },
  { name: 'ac-priority', steps: [open, type('보고서'), more, { measure: page => page.getByRole('radio', { name: /높음/ }).click() }, ...run(page => there(page, '우선순위 지우기'))] },
  { name: 'ac-many', steps: [open, type('우유\n계란\n내일 빵'), { wait: 300 }, { snap: 'open' }, click('오늘 일정 바꾸기'), { expectText: '날짜 없는 할 일 2개에 적용' }] },
  { name: 'ac-parent', path: '/', steps: [{ press: 'ArrowDown' }, { press: 'Shift+S' }, { wait: 600 }, ...run(page => gone(page, '목록 선택')), { snap: 'open' },
    type('색 고르기'), more, { wait: 300 }, ...run(page => gone(page, '먼저 끝낼 일', `${copy.ways}, ${copy.waysInside}`))] },
  // A subtask has no 목록 half, so a list read from its words is cleared by its own chip.
  { name: 'ac-parent-list', steps: [{ press: 'ArrowDown' }, { press: 'Shift+S' }, { wait: 600 }, type('회의 #업무'), { wait: 300 }, { snap: 'open' }, click('목록 지우기'),
    ...run(holds('회의'), page => gone(page, '목록 지우기'))] },
  // The keyboard takes the lower part: the sheet shrinks into what is left, with the button in sight.
  { name: 'ac-keyboard', steps: [open, type(TYPED), { viewport: { width: 360, height: 430 } }, { wait: 300 }, { measure: async page => {
    const { y, height } = await seen(page, '할 일 추가').boundingBox();
    assert.ok(y + height <= 430);
    assert.ok((await seen(page, FIELD).boundingBox()).y >= 0);
  } }] },
  { name: 'ac-320', ...small, steps: [twice, open, type(TYPED), { wait: 500 }, { snap: 'open' }, { measure: sheet(12, true) }] },
  { name: 'ac-320-date', ...small, steps: [twice, open, type(TYPED), click('일정 내일 오후 3:00 바꾸기'), { wait: 500 }] },
  { name: 'ac-320-more', ...small, steps: [twice, open, more, { wait: 500 }, { snap: 'open' }, { measure: sheet(17, true, /^우선순위|^간단 체크/) }] },
].map(shot => ({ ...base, ...shot }));

const WORDS = '검색어', FILTERS = '필터로 찾기';
const recents = ['메일', '치과', '운동', '영수증', '보고서'];
/** What the server holds. */
let db;
const MAIL = '메일함 정리하고 답장하기';
const mail = () => db.tasks.find(task => task.title === MAIL);
const until = (check, what) => async page => {
  for (const end = Date.now() + 20000; !check(); await page.waitForTimeout(100)) if (Date.now() > end) assert.fail(what);
};
/** Made while offline for a task found here; the bar is gone and another task is picked when it lands. The task still gets it. */
const late = (name, way, field, button, followed) => ({ name, prepare: next => { db = next; }, steps: [type('메일함', WORDS), click('할 일 여러 개 선택'), { click: { text: '모두 선택' } }, { expectText: '1개 선택됨' }, ...way, { wait: 400 },
  { measure: async page => {
    await page.context().setOffline(true);
    await seen(page, field).fill('새벽');
    await page.getByRole('button', { name: button, exact: true }).filter({ visible: true }).last().click();
    await page.waitForTimeout(600);
    assert.equal(followed(), false);
    for (let i = 0; i < 4 && await page.getByRole('dialog').filter({ visible: true }).count(); i += 1) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
    }
  } }, type('', WORDS), { wait: 500 }, type('우유', WORDS), click('할 일 여러 개 선택'), { click: { text: '모두 선택' } }, { expectText: '1개 선택됨' }, { snap: 'other' },
  ...run(page => page.context().setOffline(false), until(followed, 'nothing followed ' + field)), { expectText: '1개 선택됨' },
  { click: { text: '실행 취소' } }, ...run(until(() => !followed(), 'the undo did nothing'))] });
const named = list => list.find(item => item.name === '새벽')?.id;
const group = [click('옮기기'), { wait: 400 }, { click: { text: '새 목록으로 묶기' } }, { wait: 600 }];
const search = [
  late('ac-late-tag', [click('더 많은 기능'), { wait: 400 }, { click: { text: '할 일 수정' } }, { wait: 400 }, { click: { text: '태그 수정' } }], '새 태그 이름', '추가',
    () => !!named(db.tags) && db.taskTags.some(link => link.task_id === mail().id && link.tag_id === named(db.tags))),
  late('ac-late-list', group, '새 목록 이름', '묶기', () => !!named(db.projects) && mail().project_id === named(db.projects)),
  late('ac-late-section', [...group, { click: { text: '새 섹션' } }], '새 섹션 이름', '묶기', () => !!named(db.sections) && mail().section_id === named(db.sections)),
  { name: 'ac-search', steps: [{ wait: 300 }, { measure: async page => {
    const rows = await page.getByRole('button').filter({ visible: true }).count();
    assert.ok(rows <= 4, rows + ' things to press');
  } }] },
  { name: 'ac-search-recent', steps: [...recents.flatMap(word => [type(word, WORDS), { press: 'Enter' }]), type('', WORDS), { wait: 300 }, { snap: 'rest' }, click('최근 검색 더 보기'), click('메일 최근 검색 삭제'),
    ...run(page => gone(page, '최근 검색 메일')), click('최근 검색 치과'), ...run(page => page.getByRole('textbox', { name: WORDS }).inputValue().then(text => assert.equal(text, '치과')))] },
  { name: 'ac-search-filter', steps: [{ click: { text: FILTERS } }, { wait: 500 }, { snap: 'open' }, roomy('[role="tab"]'), click('지난 일 2'), { wait: 500 }, ...run(page => there(page, '지난 일 필터 해제')),
    click(FILTERS), { wait: 500 }, { click: { text: '저장됨' } }, { wait: 300 }, { snap: 'saved' }, { click: { text: '가장 중요한 일' } }, { wait: 500 }] },
  { name: 'ac-search-token', steps: [type('보고서', WORDS), click(FILTERS), { wait: 500 }, { click: { label: '목록' } }, { wait: 300 }, { snap: 'lists' }, click('업무 5'), { wait: 500 },
    ...run(page => page.getByRole('textbox', { name: WORDS }).inputValue().then(text => assert.equal(text, '보고서 #업무 '))), { snap: 'found' },
    // The found words are drawn on their own, so the title is not one text.
    ...run(page => page.locator('body').innerText().then(text => assert.ok(text.replace(/\s/g, '').includes('분기보고서초안제출'))))] },
  { name: 'ac-search-save', steps: [type('보고서', WORDS), click(FILTERS), { wait: 500 }, { click: { text: '필터 저장' } }, { wait: 700 }, { expectText: '목록 탭에 고정' }] },
  // Nothing picked is left in sight: picking is over.
  { name: 'ac-search-picked', steps: [type('우유', WORDS), click('할 일 여러 개 선택'), { click: { text: '모두 선택' } }, click(FILTERS), { wait: 500 }, { click: { text: '저장됨' } },
    { click: { text: '가장 중요한 일' } }, { wait: 600 }, ...run(page => there(page, '할 일 여러 개 선택'))] },
  // Selected is what is selected and shown: a list, a word or a ready filter takes the rest out for good.
  { name: 'ac-search-shown', steps: [type('초안', WORDS), click('할 일 여러 개 선택'), { click: { text: '모두 선택' } }, { expectText: '2개 선택됨' }, click(FILTERS), { wait: 500 }, { click: { label: '목록' } }, click('업무 5'),
    { wait: 600 }, { expectText: '1개 선택됨' }, { snap: 'list' }, type('초안', WORDS), { wait: 500 }, { expectText: '1개 선택됨' }, { click: { text: '모두 선택' } }, { expectText: '2개 선택됨' }, type('블로그', WORDS), { wait: 500 }, { expectText: '1개 선택됨' },
    click(FILTERS), { wait: 500 }, click('조건'), click('지난 일 2'), { wait: 600 }, click('지난 일 필터 해제'), { wait: 500 }, ...run(page => there(page, '할 일 여러 개 선택'))] },
  // A saved filter changes the ready filters at once and the words a moment later. What both searches show stays picked.
  { name: 'ac-search-settled', storage: { 'dayframe-account': USER_ID, 'account-sync/mirror-owner': USER_ID, 'dayframe-saved-filters-v1': JSON.stringify([{ id: 'mail', name: '메일 찾기', icon: 'filter', query: '메일함', quickFilters: [], includeCompleted: false, pinned: false }]) },
    steps: [{ click: { text: FILTERS } }, { wait: 500 }, { measure: page => page.getByRole('button', { name: /^오늘 \d/ }).filter({ visible: true }).click() }, { wait: 500 }, click('할 일 여러 개 선택'), { click: { text: '모두 선택' } },
      click(FILTERS), { wait: 500 }, { click: { text: '저장됨' } }, { click: { text: '메일 찾기' } }, { wait: 600 }, { expectText: '1개 선택됨' }] },
  { name: 'ac-search-shown-done', steps: [type('택배', WORDS), { click: { text: '완료 포함' } }, { wait: 300 }, click('완료 기록 여러 개 선택'), click('모두 선택'), ...run(page => there(page, '선택한 완료 기록 1개 삭제')),
    type('회의실', WORDS), { wait: 500 }, ...run(page => there(page, '완료 기록 여러 개 선택')), type('택배', WORDS), { wait: 500 }, ...run(page => there(page, '완료 기록 여러 개 선택'))] },
  { name: 'ac-search-tag', steps: [{ click: { text: FILTERS } }, { wait: 500 }, { click: { label: '태그' } }, { wait: 300 }, { hold: { label: '@전화 태그 검색' } }, { wait: 800 }] },
  { name: 'ac-search-q', path: '/search?q=' + encodeURIComponent('@전화'), steps: [{ wait: 400 }, ...run(page => page.getByRole('textbox', { name: WORDS }).inputValue().then(text => assert.equal(text, '@전화')))] },
  { name: 'ac-search-320', ...small, steps: [twice, { wait: 500 }] },
  { name: 'ac-search-320-filter', ...small, steps: [twice, { click: { text: FILTERS } }, { wait: 700 }] },
].map(shot => ({ ...base, path: '/search', ...shot }));

export default [...add, ...search];
