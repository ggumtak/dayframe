import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { matchScore } from '../../lib/search.ts';
import { screenKeywords, searchSettings, SETTINGS_SCREENS } from '../settings/settingsIndex.ts';
import { DEFAULT_TAB_BAR } from '../settings/tabBar.ts';
import { appGuide, guideMatches, screensForSearch } from './appGuide.ts';
import { needsInstalledApps, needsScheduleFeedback, pickAskEffort } from './prompts.ts';
import { RENAMED_NAMES } from './renamedNames.testdata.ts';

const guide = appGuide(DEFAULT_TAB_BAR, true);
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

/** The examples 에일리 offers, as they are now, and the one whose wording was replaced as it was. */
const examples = [...source('../../app/assistant/ask.tsx').matchAll(/\{ label: '([^']+)', prompt: '([^']+)' \}/g)].map(match => [match[1], match[2]]);
const FORMER_EXAMPLES: Readonly<Record<string, readonly [string, string]>> = {
  '번갈아 집중 만들기': ['교차 뽀모도로 만들기', '일본어 공부 25분, 독서 25분 번갈아 하는 교차 뽀모도로 그룹 만들어줘'],
  '내일 3시 치과 · 30분 전 알림': ['내일 3시 치과 · 30분 전 알람', '내일 오후 3시에 치과 예약 추가하고 30분 전 알람 맞춰줘'],
};
const formerOf = (label: string, prompt: string) => FORMER_EXAMPLES[label] ?? [label, prompt];

// 타임라인 had become 시간표 long before.
const guidePairs = guide.flatMap(entry => (entry.formerly ?? []).filter(name => name !== '타임라인').map(name => [name, entry.title] as const));
const pairs: readonly (readonly [string, string])[] = [...RENAMED_NAMES, ...guidePairs,
  ...examples.flatMap(([label, prompt]) => { const was = formerOf(label, prompt); return [[was[0], label], [was[1], prompt]] as const; })];
/** Said as it is, inside a request, and only by the assistant in the turn before. */
const asked = (check: (text: string) => boolean, name: string) => [check(name), check(name + ' 알려 줘'), check('  ' + name.replace(/ /g, '  '))];

// The old name sent something, the new one does not. Nothing may be added the other way round.
const APPS_LESS = new Set(['완료 취소', '화면 위 타이머', '추천 습관', '습관과 과목을 번갈아 집중']);

test('no new name sends the list of installed apps where its old name did not', () => {
  assert.ok(examples.length >= 7 && pairs.length > 400);
  for (const [was, now] of pairs) {
    const before = asked(text => needsInstalledApps(text), was), after = asked(text => needsInstalledApps(text), now);
    if (APPS_LESS.has(now)) assert.ok(after.every((sent, i) => !sent || before[i]), now);
    else assert.deepEqual(after, before, was + ' → ' + now);
    const answered = (text: string) => needsInstalledApps('응', [{ role: 'assistant', text }]);
    if (!APPS_LESS.has(now)) assert.equal(answered(now), answered(was), was + ' → ' + now);
  }
  for (const text of ['일본어 공부 25분, 독서 25분 번갈아 집중 만들어줘', 'AI 연결 키', 'AI 연결 키를 저장했어요.', '연결 키 필요', '벤치프레스 루틴 메모 고쳐 줘', '루틴 메모']) {
    assert.equal(needsInstalledApps(text), false, text);
  }
  // The rest of the request still counts.
  for (const text of ['안키랑 유튜브 번갈아 집중 만들어줘', '번갈아 집중 시작할 때 앱 열어 줘', '습관에 독서 앱 연결해 줘', '집중할 때 차단 설정']) {
    assert.equal(needsInstalledApps(text), true, text);
  }
});

/** What a request sends, and what a bare 응 to the same words sends. */
const sent = (text: string) => {
  const apps = needsInstalledApps(text), feedback = needsScheduleFeedback(text, []);
  assert.equal(needsInstalledApps('응', [{ role: 'assistant', text }]), apps, text);
  assert.equal(needsScheduleFeedback('응, 그렇게 해 줘', [{ text }]), feedback, text);
  assert.equal(needsScheduleFeedback('응, 그렇게 해 줘', [{ text, localOnly: true }]), false, text);
  return [apps, feedback];
};

test('a new name never hides what stands beside it', () => {
  for (const [text, apps, feedback] of [
    // Two topics in one request.
    ['관찰일기와 일정 돌아보기를 함께 요약해 줘', false, true],
    ['일기와 일정 돌아보기를 함께 요약해 줘', false, true],
    ['실수노트랑 어제 돌아보기 비교해 줘', false, true],
    ['루틴 메모 고치고 일정 돌아보기도 보여 줘', false, true],
    ['번갈아 집중 만들고 내일 계획 짜 줘', false, true],
    ['내일 루틴 순서 짜 줘', false, false],
    ['일정 돌아보기 보고 집중할 때 차단할 앱 골라 줘', true, true],
    ['번갈아 집중 추가하고 독서 앱도 연결해 줘', true, false],
    ['AI 연결 키 바꾸고 유튜브 막아 줘', true, false],
    ['추천 습관 넣고 안키 열어 줘', true, false],
    // An app's name, or an everyday word, that a new name is only a part of.
    ['출근 루틴 메모장부터 시작해 줘', true, false],
    ['루틴 메모장에 적어 줘', true, false],
    ['번갈아 집중할 수 있게 해 줘', true, false],
    ['영어랑 수학 번갈아 집중하고 싶어', true, false],
    ['아침 루틴 순서 바꿔 줘', true, false],
    ['출근 루틴 메모 보여 줘', true, false],
    ['운동 루틴 순서대로 시작해 줘', true, false],
    ['연결 키보드 확인해 줘', true, false],
    // Only the name, with what Korean puts after it.
    ['번갈아 집중을 수정해 줘', false, false],
    ['번갈아 집중으로도 묶어 줘', false, false],
    ['번갈아 집중이란 뭐야?', false, false],
    ['번갈아 집중 말고 뭐가 있어?', false, false],
    ['AI 연결 키란 뭐야?', false, false],
    ['AI 연결 키말고 다른 방법 알려 줘', false, false],
    ['연결 키라는 게 뭐야?', false, false],
    ['루틴 메모란 뭐야?', false, false],
    ['보관 루틴들 보여 줘', false, false],
    ['AI 연결 키는 어디 있어?', false, false],
    ['벤치프레스 루틴 메모에 천천히라고 적어 줘', false, false],
    ['가슴 루틴 순서를 바꿔 줘', false, false],
    // The switch by its own name says nothing about a plan, and does not hide one either.
    ['이번 요청에만 일기와 일정 돌아보기 포함', false, false],
    ['이번 요청에만 일기와 일정 돌아보기 포함하고 내일 일정 짜 줘', false, true],
    ['이번 요청에만 일기와 일정 돌아보기 포함해서 요약해 줘', false, false],
    ['이번 요청에만 일기와 일정 돌아보기 포함시켜서 일정 돌아보기 요약해 줘', false, true],
    ['이번 요청에만 일기와 일정 돌아보기 포함 해제하는 법만 알려 줘', false, false],
    ["일기에서 '내일 루틴 메모'라는 문장만 찾아 줘", false, false],
    ["일기에서 '내일 루틴 순서'라는 문장만 찾아 줘", false, false],
    ['내일 루틴 짜 줘', true, true],
    ['이번 요청에만 일정 돌아보기 포함 해제하는 법만 알려 줘', false, false],
    // What stands after a name, and an app whose name begins like one.
    ['운동에서 루틴 메모라는 게 뭐야?', false, false],
    ['루틴 메모마다 다르게 적어 줘', false, false],
    ['루틴 순서인데 바꿔 줘', false, false],
    ['일기와 일정 돌아보기 포함 스위치는 어떻게 꺼?', false, false],
    ['이번 요청에만 일기 및 일정 돌아보기 포함 옵션은 어떻게 꺼?', false, false],
    ["이번 요청에만 일정 돌아보기에서 어제 쓴 내용을 '일찍 자기'로 수정해 줘", false, true],
    ['일기와 일정 돌아보기 포함해서 요약해 줘', false, true],
    // Something to open: the phone may have an app of that name.
    ['일기 쓰기 습관 루틴 메모켜 줘', true, false],
    ['일기 쓰기 습관 루틴 메모 켜 줘', true, false],
    ['영어랑 뉴스 25분씩 번갈아 집중하고 뉴스 볼 땐 X 켜 줘', true, false],
    ['번갈아 집중에 com.twitter.android 붙여 줘', true, false],
    ['이게 루틴 메모네요. 어디서 바꿔요?', false, false],
    ['이게 루틴 순서군요. 어떻게 바꿔요?', false, false],
    ['이번 요청에만 일기와 일정 돌아보기를 포함하는 기능은 어떻게 꺼?', false, false],
    ['이게 AI 연결 키인가요?', false, false],
    ['AI 연결 키는요?', false, false],
    ['연결 키인가요?', false, false],
    ['AI 연결 키였어?', false, false],
    ['연결 키마다 이름이 있어?', false, false],
    ['이번 요청에만 일기와 일정 돌아보기 포함이 뭐야?', false, false],
  ] as const) assert.deepEqual(sent(text), [apps, feedback], text);
});

test('an app of the phone that is named is found, also when its name begins inside a new name', () => {
  const phone = ['키즈노트', '키라키라', '메모잇', '메모지', '교보문고', '메모', '집중', '시계'].map(label => ({ label, package: 'app.' + label }));
  for (const text of ['등원 확인 습관 연결 키즈노트로 바꿔 줘', '사진 찍기 습관 연결 키라키라로 바꿔 줘', '일기 쓰기 습관 루틴 메모잇으로 바꿔 줘',
    '일기 쓰기 습관 루틴 메모지로 바꿔 줘', '영어랑 독서 25분씩 번갈아 집중하고 독서할 땐 교보문고로 해 줘']) {
    assert.equal(needsInstalledApps(text, [], () => phone), true, text);
    assert.equal(needsInstalledApps('응', [{ role: 'user', text }], () => phone), true, text);
    assert.equal(needsInstalledApps(text, [], () => []), false, text);
  }
  // 메모 and 집중 are apps too, but here they are only the name. Without a word about apps, the phone is not even asked.
  for (const text of ['루틴 메모네요', '벤치프레스 루틴 메모 고쳐 줘', '번갈아 집중이 뭐야?', 'AI 연결 키는요?']) assert.equal(needsInstalledApps(text, [], () => phone), false, text);
  assert.equal(needsInstalledApps('시계 맞춰 줘', [], () => assert.fail()), false);
});

test('whatever is said around a new name, it sends nothing that the old name did not', () => {
  const ends = `|은|는|이|가|을|를|에|에서|에는|에도|의|도|만|로|으로|과|와|랑|이랑|란|이란|라는 게|이라는 게|라고|이라고|라도|라면|라서|말고|마다|부터|까지|처럼|같은|보다|하고|조차|밖에|들|들은|예요?|이에요?|인가요?|는요?|였어?|인데|인지|입니다|이나|나|든지|커녕|지?|네|죠?|야|'|”|?|.|)|·| 좀|용|쯤|뿐|네요|군요|거든|잖아|던데|였던`.split('|');
  const around = ['%', '% 뭐야?', "일기에서 '%", '내일 % 알려 줘', '오늘 %', '이게 AI %', '벤치프레스 %', '% 해제하는 법'];
  const more: string[] = [];
  for (const [was, now] of pairs) for (const end of ends) for (const text of around) {
    const [before, after] = [was, now].map(name => text.replace('%', name + end));
    if (needsInstalledApps(after) && !needsInstalledApps(before)) more.push('apps: ' + after);
    if (needsScheduleFeedback(after, []) && !needsScheduleFeedback(before, [])) more.push('feedback: ' + after);
  }
  assert.deepEqual(more, []);
});

test('no new name sends the schedule feedback where its old name did not', () => {
  // 일정 분산 did, 여러 날에 나누어 배정하기 did not, and both are 여러 날로 나누기 now.
  const less = new Set(['여러 날로 나누기', '지난 할 일 여러 날로 나누기', '이번 요청에만 일정 돌아보기 포함']);
  for (const [was, now] of pairs) {
    const before = asked(text => needsScheduleFeedback(text, []), was), after = asked(text => needsScheduleFeedback(text, []), now);
    if (less.has(now)) assert.deepEqual(after, [false, false, false], now);
    else assert.deepEqual(after, before, was + ' → ' + now);
    const answered = (text: string) => needsScheduleFeedback('응', [{ text }]);
    if (!less.has(now)) assert.equal(answered(now), answered(was), was + ' → ' + now);
  }
});

test('a request is thought about as long by the new name as by the old one', () => {
  // Two old names that differed among themselves, or a plain word (모두, 번갈아, 이어서) that already counted when somebody typed it.
  const differs = new Set(['이어하기', '모두 해제', '하위 작업 체크 모두 해제', '선택한 습관을 순서대로 번갈아 실행', '과목·습관을 번갈아 집중',
    '번갈아 집중 해제', '습관과 과목을 번갈아 집중', '터치 진동', '추천 습관', '이어서 실행하기']);
  for (const [was, now] of pairs) if (!differs.has(now)) assert.equal(pickAskEffort(now), pickAskEffort(was), was + ' → ' + now);
  for (const text of ['스케줄 피드백', '일정 돌아보기', '오늘 피드백', '오늘 돌아보기', '교차 뽀모도로 추가', '번갈아 집중 추가', '습관 갤러리', '추천 습관']) {
    assert.equal(pickAskEffort(text), 'medium', text);
  }
});

test('every old screen name leads to its screen, first and also beside found tasks', () => {
  for (const entry of guide) for (const name of [entry.title, ...(entry.formerly ?? [])]) {
    assert.equal(guideMatches(guide, name)[0]?.id, entry.id, name);
    if (!['search', 'recordsSearch'].includes(entry.id)) {
      assert.ok(screensForSearch(guide, name, true).some(found => found.id === entry.id), name + ' with tasks');
      assert.ok(screensForSearch(guide, name, false).some(found => found.id === entry.id), name);
    }
  }
  const former = new Map(guide.map(entry => [entry.id, entry.formerly ?? []]));
  // The titles on origin/main before the rewording that are not the title any more.
  for (const [id, name] of [['planning', '계획 검토하기 및 계획 짜기'], ['routines', '루틴'], ['timeline', '타임라인'], ['matrix', '매트릭스'],
    ['settings.appearance', '테마 및 화면'], ['settings.tabBar', '탭 바 및 시작 화면'], ['settings.gestures', '빠른 추가 · 제스처'],
    ['settings.aiKey', 'AI 비서 설정'], ['settings.mcp', '외부 AI 연동 (MCP)'], ['settings.appUpdate', '앱 업데이트 및 정보']]) {
    assert.ok(former.get(id)?.includes(name), name);
  }
  for (const [name, id] of [['슈퍼세트', 'workout'], ['비고', 'workout'], ['종목', 'workout'], ['1RM', 'workout'], ['서랍', 'settings'], ['서랍', 'search'],
    ['서랍', 'completed'], ['소망', 'bucket'], ['해보고 싶은 일', 'bucket'], ['매트릭스', 'index'], ['위에서부터 시작', 'index'],
    ['AI 비서', 'organize'], ['AI 비서', 'plan'], ['AI 비서', 'breakdown'], ['AI 비서', 'review'], ['지난 일', 'upcoming'], ['지난 일', 'planning']]) {
    assert.ok(guideMatches(guide, name).some(entry => entry.id === id), name + ' → ' + id);
  }
});

test('words of the guide before the rewording still find the same screen, on a narrow phone too', () => {
  for (const [name, id] of [['루틴 순서', 'workout'], ['루틴 순서', 'routines'], ['분할 순서', 'workout'], ['미완료 습관', 'remaining'], ['현재 시각', 'thought'],
    ['빈 시간 배치', 'plan'], ['빈 시간에 넣기', 'plan'], ['자동으로 넣기', 'plan'], ['번갈아 집중', 'focus'], ['교차 뽀모도로', 'focus'], ['보관 루틴', 'workout'], ['보관 루틴', 'skin']]) {
    assert.ok(screensForSearch(guide, name, false).some(entry => entry.id === id), name + ' → ' + id);
  }
  const narrow = appGuide(DEFAULT_TAB_BAR, true, 320);
  for (const words of ['하단 더', '아래 탭 더', '아래 탭 → 더 보기']) {
    const ids = guideMatches(narrow, words).map(entry => entry.id);
    assert.ok(ids.length > 0, words);
    assert.deepEqual(ids, narrow.filter(entry => entry.location === '아래 탭 → 더 보기').map(entry => entry.id), words);
  }
  assert.equal(guideMatches(guide, '하단 1번째')[0]?.id, 'index');
});

// Where a name on a screen's own menu leads instead, and what names no screen: choices, states and plain actions.
const ELSEWHERE: Readonly<Record<string, string>> = {
  '추천 습관': 'routines', '순서 바꾸기': 'habitOrder', '집중 중 앱 차단': 'settings.focusBlock', '하루 집중 목표': 'settings.focus', '쉬는 시간에 할 것': 'settings.focus',
  '집중 설정': 'settings.focus', '뽀모도로 설정': 'settings.focus', '타이머 설정': 'settings.focus', '설정': 'settings', '에일리': 'settings.aiKey',
  'AI 주제 받기': 'thought', '본문 복사': 'thought', '이 날짜 일기 삭제': 'thought', '깨달음 전체 복사': 'insight', 'AI로 다시 정리': 'mistake',
  '이번 주로 이동': 'mistake', '복습 내용 복사': 'mistake', '여러 개 선택': 'inbox', '지난 일': 'upcoming',
};
const NOT_A_PLACE = new Set(['지금', '선택 취소', '위로 옮기기', '아래로 옮기기', '할 일 추가', '이름 바꾸기', '전체', '전체 보기', '주', '연', '자세히 보기', '연결 해제',
  '오늘', '이번 주', '할 일 수정', '메모 수정', '시간 설정으로 돌아가기']);

test('every name in the menus of a screen finds that screen, or the one it opens, on the first screen of results', () => {
  const files: Readonly<Record<string, string>> = {
    index: '(tabs)/index', inbox: '(tabs)/inbox', upcoming: '(tabs)/upcoming', habits: '(tabs)/habits', focus: '(tabs)/focus', workout: '(tabs)/workout',
    growth: '(tabs)/growth', diary: '(tabs)/diary', planning: 'morning-plan', completed: 'completed', routines: 'routines', newHabit: 'habit/new',
    habitOrder: 'habit-order', habitOverview: 'habit/overview', search: 'search', organize: 'assistant/organize', plan: 'assistant/plan',
    breakdown: 'assistant/breakdown', review: 'assistant/review',
  };
  const lost: string[] = [];
  let read = 0;
  for (const [id, file] of Object.entries(files)) {
    const text = source('../../app/' + file + '.tsx'), names = new Set<string>();
    for (const [, props] of text.matchAll(/<(?:Row|LinkRow|Header|SectionCard|Sheet|AiScreen)\b([^<]*?)>/g)) {
      for (const [, value] of props.matchAll(/\b(?:label|title)=("[^"\n]*"|\{[^}\n]*\})/g)) {
        for (const [, name] of value.matchAll(/['"]([^'"\n]*[가-힣][^'"\n]*)['"]/g)) names.add(name);
      }
    }
    for (const [, name] of text.matchAll(/\blabel: '([^'\n]*[가-힣][^'\n]*)'/g)) names.add(name);
    for (const name of names) {
      if (NOT_A_PLACE.has(name) || /없어요\.$/.test(name)) continue;
      read += 1;
      const found = guideMatches(guide, name).slice(0, 5).map(entry => entry.id);
      if (!found.includes(id) && !(ELSEWHERE[name] && found.includes(ELSEWHERE[name]))) lost.push(id + ': ' + name + ' → ' + found.join(' '));
    }
  }
  assert.ok(read > 60, 'only ' + read + ' names were read');
  assert.deepEqual(lost, []);
});

// Each setting as it was called on origin/main, with the page it is on.
const FORMER_SETTINGS: Readonly<Record<string, readonly string[]>> = {
  planning: [
    '하루 계획 · 자동 열기', '계획 검토하기 및 계획 짜기', '하루 계획', '재시작 후 자동 열기', '자동 해제 시각', '계획 완료까지 방해 금지', '계획', '재시작', '첫 잠금 해제', '방해 금지',
  ],
  account: [
    '계정', '프로필', '이메일', '로그인', '시간대', '타임존', '지역', '로그아웃', '계정 전환',
  ],
  appearance: [
    '테마 및 화면', '외관', '테마', '화면 모드', '다크 모드', '라이트 모드', '시스템', '밤', '어둡게', '어두운 화면', '밝은 화면', '강조색', '색상', '포인트 색', '블루', '인디고', '민트',
    '앰버', '모노', '완료 효과', '에일리', '체크', '반짝임', '축하', '애니메이션', '목록 밀도', '표시 밀도', '컴팩트', '여유롭게', '간격',
  ],
  tabBar: [
    '탭 바 및 시작 화면', '탭 바', '하단 탭', '탭 표시 · 숨김', '숨긴 탭', '탭 숨기기', '하단 메뉴', '탭 순서', '순서 바꾸기', '탭 이동', '시작 화면', '앱 시작', '첫 화면', '마지막 탭',
  ],
  today: [
    '할 일 · 시간 기준', '오늘', '할 일', '시간', '날짜', '출근', '쉬는 날', '하루 시작 시각', '자정', '새벽', '야행성', '날짜 바뀜', '하루 시작 시간', '주 시작 요일', '월요일',
    '일요일', '달력', '시간 표시 형식', '12시간', '24시간', '오전 오후', '하루 유형 관리', '카테고리', '근무', '교대', '비번', '주간', '야간', '유형 추가', '유형 삭제', '출근하는 요일',
    '휴일', '주말', '요일', '날짜별 출근 · 쉬는 날', '날짜별', '휴가', '연차', '근무표', '미리', '하루 유형', '할 일 화면 습관 표시', '습관 표시', '습관 위치', '한 줄', '동그라미',
    '습관 숨기기', '할 일 탭 빨간 점', '배지', '뱃지', '지난 일', '기한 지남',
  ],
  gestures: [
    '빠른 추가 · 제스처', '빠른 추가', '스와이프', '제스처', '빠른 추가 기본 마감일', '기본 마감일', '새 할 일', '기본 날짜', '오늘로 추가', '빠른 추가 기본 목록', '기본 목록', '미분류',
    '기본 프로젝트', '#목록', '연속 추가', '계속 추가', '여러 개 추가', '빠른 입력 버튼', '프리셋', '자주 쓰는 입력', '버튼', '오른쪽 스와이프', '완료', '왼쪽 스와이프 버튼', '삭제 버튼',
    '일정 버튼', '진동 피드백', '햅틱', '진동',
  ],
  focus: [
    '집중 타이머 · 소리 · 알림', '집중', '타이머', '뽀모도로 시간', '뽀모도로', '집중 시간', '짧은 휴식', '긴 휴식', '긴 휴식 주기', '세트', '25분', '휴식 시간', '쉬는 시간',
    '타이머 기본 시간', '일반 타이머', '하루 집중 목표', '목표 시간', '쉬는 시간에 할 것', '휴식', '스트레칭', '화면 켜짐 유지', '화면 꺼짐', '잠금', '집중 · 루틴 중 알림', '방해금지',
    '방해 금지', '무음', '알림 숨기기', '허용 앱 알림만 받기', '전부 조용히', '휴대폰 방해금지 설정', '방해 금지 예외', '예외 앱', '휴식 · 일시정지 중에도 숨기기', '휴식 중 알림', '일시정지 알림',
    '상태바 타이머', '실시간 알림', '상태 표시줄', '다른 앱 위에 타이머', '오버레이', '떠 있는 타이머', '끝날 때 소리', '알림음', '이어폰', '미리 듣기', '소리', '종료음',
  ],
  focusBlock: [
    '앱 차단 · 루틴 허용 앱', '집중 앱 차단', '앱 차단', '집중 중 차단할 앱', '차단', '유튜브', '인스타그램', '접근성', '허용 앱', '허용 앱 · 집중 · 루틴 중 알림', '루틴 실행',
    '루틴 허용 앱', '집중 · 루틴 중 알림', '알림 접근', '알림 숨기기', '방해 금지', '휴식 · 일시정지 중에도 숨기기', '휴식 중 알림', '일시정지 알림',
  ],
  reminders: [
    '할 일 · 습관 알림', '알림', '리마인더', '할 일 알림', '알림 켜기', '알림 끄기', '알람', '기본 알림 시점', '기본 알림', '미리 알림', '5분 전', '10분 전', '정시', '알림 시간',
    '알람 시간', '종일 할 일 알림 시각', '종일 할 일', '종일', '하루 종일', '오늘 요약 브리핑', '오늘 요약', '아침 요약', '브리핑', '저녁 알림', '아침 알림', '습관 알림', '습관',
    '습관별 알림', '습관 시간', '습관 알림 시간', '습관 알람', '알림 팝업 및 소리', '알림 채널', '시스템 알림 설정', '진동', '알림 소리', '알람 소리',
  ],
  aiKey: [
    'AI 비서 설정', 'AI 비서', 'API 키', 'Anthropic API 키', '키 변경', '연결 확인', '키 입력', 'AI 모델', '모델', 'AI 하루 계획 활동 시간', '하루 계획', '시작 시간',
    '종료 시간', '활동 시간',
  ],
  mcp: [
    '외부 AI 연동 (MCP)', 'AI 연결', '커넥터', '외부 AI 변경 되돌리기', '지난 일 이동', '습관 기록 복원', 'Claude · ChatGPT 연결', '연결 주소',
  ],
  data: [
    '데이터 · 백업 · 동기화', '데이터', '백업', '동기화', '백업 내보내기', '내보내기', '백업 가져오기', '복원', '가져오기', '백업 복원', '지금 동기화', '바로 동기화', '동기화하기',
    '마지막 동기화', '서버', '일기 · 개인 기록 동기화', '일기 · 개인 기록', '일기 동기화', '개인 기록', '관찰일기', '완료한 일', '완료 기록', '끝낸 일', '오류 기록 복사', '오류', '버그',
    '로그',
  ],
  keyboard: [
    '키보드 단축키', '키보드', '단축키', '단일 키 단축키', '한 글자 단축키', '단축키 끄기', '단축키 안내', '단축키 목록',
  ],
  appUpdate: [
    '앱 업데이트 및 정보', '업데이트', '버전', '앱 정보', '앱 버전', '빌드', '업데이트 확인', '새 버전', '업데이트 기록', '릴리스',
  ],
};

test('every old and new setting name finds its page in the settings search and in 빠른 검색', () => {
  const routes = new Map(SETTINGS_SCREENS.map(screen => [screen.id as string, screen.route]));
  for (const [id, names] of Object.entries(FORMER_SETTINGS)) for (const name of names) {
    const route = routes.get(id)!;
    assert.ok(searchSettings(name, { android: true }).some(hit => hit.route === route), id + ': ' + name);
    const screen = SETTINGS_SCREENS.find(item => item.id === id)!;
    const words = [screen.title, ...screenKeywords(screen.id)], hit = (text: string) => words.some(word => matchScore(word, text) > 0);
    assert.ok(hit(name) || name.split(/\s+/).every(hit), 'palette ' + id + ': ' + name);
  }
  assert.ok(searchSettings('알림 읽기 권한', { android: true }).some(hit => hit.route === '/focus-block'));
});

test('every old command name still finds its command', () => {
  const palette = source('../keyboard/CommandPalette.tsx');
  for (const [id, name] of [['quick:cycle-density', '표시 밀도 변경'], ['quick:toggle-haptics', '진동 피드백 전환'], ['nav:routines', '습관 갤러리'],
    ['nav:assistant', 'AI 비서'], ['quick:ai-review', '회고'], ['nav:bucket', '소망'], ['nav:drawer', '서랍']]) {
    const block = palette.slice(palette.indexOf("id: '" + id + "'"));
    const words = [...block.slice(0, block.indexOf('run:')).matchAll(/'([^']+)'/g)].map(match => match[1]);
    assert.ok(words.some(word => matchScore(word, name) >= 60), name);
  }
});
