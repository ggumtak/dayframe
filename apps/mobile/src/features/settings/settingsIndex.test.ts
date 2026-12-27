import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  availableScreens, screenKeywords, searchSettings, SETTINGS_DOMAINS, SETTINGS_ENTRIES, SETTINGS_HUB_ROUTE, SETTINGS_SCREENS,
} from './settingsIndex.ts';

const appDir = join(dirname(fileURLToPath(import.meta.url)), '../../app');

/** The file expo-router serves a path from: `/a/b` is `app/a/b.tsx` or `app/a/b/index.tsx`. */
function routeFile(route: string): string | null {
  const base = join(appDir, route.replace(/^\//, ''));
  for (const candidate of [base + '.tsx', join(base, 'index.tsx')]) if (existsSync(candidate)) return candidate;
  return null;
}

/** The name `<Stack.Screen name=…>` uses for a route: `settings/focus`, `settings/index`, `ai`. */
function stackName(route: string): string {
  const file = routeFile(route)!;
  return file.slice(appDir.length + 1).replace(/\\/g, '/').replace(/\.tsx$/, '');
}

test('every indexed route is a real screen under src/app', () => {
  for (const route of [SETTINGS_HUB_ROUTE, ...SETTINGS_SCREENS.map((screen) => screen.route)]) {
    assert.ok(routeFile(route), `${route} has no file under src/app`);
  }
});

test('every settings screen is registered in the root stack', () => {
  const layout = readFileSync(join(appDir, '_layout.tsx'), 'utf8');
  for (const route of [SETTINGS_HUB_ROUTE, ...SETTINGS_SCREENS.map((screen) => screen.route)]) {
    assert.ok(layout.includes(`name="${stackName(route)}"`), `${stackName(route)} is not a Stack.Screen in app/_layout.tsx`);
  }
});

test('screens and entries are consistent: unique ids and routes, known screens, every hub screen has settings', () => {
  assert.equal(new Set(SETTINGS_SCREENS.map((screen) => screen.id)).size, SETTINGS_SCREENS.length);
  assert.equal(new Set(SETTINGS_SCREENS.map((screen) => screen.route)).size, SETTINGS_SCREENS.length);
  const ids = new Set(SETTINGS_SCREENS.map((screen) => screen.id));
  const labels = new Set<string>();
  for (const entry of SETTINGS_ENTRIES) {
    assert.ok(ids.has(entry.screen), `${entry.label} points at unknown screen ${entry.screen}`);
    const key = entry.screen + ':' + entry.label;
    assert.ok(!labels.has(key), `duplicate entry ${key}`);
    labels.add(key);
  }
  for (const screen of SETTINGS_SCREENS) {
    assert.ok(SETTINGS_ENTRIES.some((entry) => entry.screen === screen.id), `${screen.title} has no searchable settings`);
    assert.ok(screen.domain === null || SETTINGS_DOMAINS.some((domain) => domain.id === screen.domain), screen.title);
  }
  // Six domain cards, each with at least one screen.
  assert.equal(SETTINGS_DOMAINS.length, 6);
  for (const domain of SETTINGS_DOMAINS) assert.ok(SETTINGS_SCREENS.some((screen) => screen.domain === domain.id), domain.title);
});

test('search finds a setting by its name, a keyword or its 초성, and leads to its screen', () => {
  const first = (query: string, android = true) => searchSettings(query, { android })[0];
  assert.equal(first('뽀모도로')?.route, '/settings/focus');
  assert.equal(first('빨간 점')?.route, '/settings/today');
  assert.equal(first('배지')?.route, '/settings/today');
  assert.equal(first('MCP')?.route, '/ai');
  assert.equal(first('api 키')?.route, '/ai-key');
  assert.equal(first('다크')?.route, '/appearance');
  assert.equal(first('스와이프')?.route, '/settings/gestures');
  assert.equal(first('습관 알림')?.route, '/settings/reminders');
  // The former name of the card 화면 · 이동.
  for (const words of ['탐색', '화면 · 탐색']) assert.deepEqual(searchSettings(words, { android: true }).map(hit => hit.route), ['/appearance', '/tab-bar'], words);
  assert.equal(first('로그아웃')?.route, '/settings/account');
  assert.equal(first('백업')?.route, '/settings/data');
  assert.equal(first('ㄱㅈㅅ')?.route, '/appearance');
  assert.equal(first('방해금지')?.route, '/settings/focus');
  assert.deepEqual(searchSettings('   ', { android: true }), []);
  assert.deepEqual(searchSettings('없는설정이름', { android: true }), []);
});

test('Android-only settings are hidden elsewhere', () => {
  assert.ok(searchSettings('앱 차단', { android: true }).some((hit) => hit.route === '/focus-block'));
  assert.ok(!searchSettings('앱 차단', { android: false }).some((hit) => hit.route === '/focus-block'));
  assert.ok(!searchSettings('상태바', { android: false }).length);
  assert.ok(availableScreens(true).some((screen) => screen.id === 'focusBlock'));
  assert.ok(!availableScreens(false).some((screen) => screen.id === 'focusBlock'));
});

test('a screen answers to its own settings in the command palette', () => {
  const words = screenKeywords('focus');
  assert.ok(words.includes('뽀모도로 시간'));
  assert.ok(words.includes('DND'));
});

test('everyday words find the setting they mean, first', () => {
  // [typed, the setting that has to come first]; '' = there is no such setting, and nothing may be offered.
  const typed: [string, string][] = [
    ['알림 시간', '기본 알림 시점'], ['알람', '할 일 알림'], ['습관 알림 시간', '습관 알림'], ['지금 동기화', '지금 동기화'],
    ['어두운 화면', '화면 테마'], ['하루 시작 시간', '하루 시작 시간'], ['탭 순서 변경', '탭 순서'], ['백업 복원', '백업 가져오기'],
    ['진동 끄기', '터치 진동'], ['스와이프 삭제', '왼쪽으로 밀기 버튼'], ['휴식 시간', '뽀모도로 시간'],
    ['키 입력', 'AI 연결 키'], ['저녁 알림', '오늘 요약'], ['알림 끄기', '할 일 알림'], ['다크 모드', '화면 테마'],
    ['하루 시작', '하루 시작 시간'], ['탭 순서', '탭 순서'], ['업데이트 확인', '업데이트 확인'], ['앱 차단', '앱 차단 · 루틴 허용 앱'],
    ['복원', '백업 가져오기'], ['출근', '출근하는 요일'], ['아침 요약', '오늘 요약'], ['소리', '끝날 때 소리'],
    ['되돌리기', '외부 AI 연결'],
    // The names before the plain-words pass still lead to the same place.
    ['테마 및 화면', '화면 테마 · 표시'], ['화면 모드', '화면 테마'], ['목록 밀도', '화면 간격'], ['컴팩트', '화면 간격'], ['인디고', '강조색'],
    ['탭 바 및 시작 화면', '아래 탭 · 시작 화면'], ['시간대', '표준 시간대'], ['하루 시작 시각', '하루 시작 시간'], ['할 일 탭 빨간 점', '할 일 탭 알림 표시'],
    ['기본 마감일', '빠른 추가 기본 날짜'], ['빠른 입력 버튼', '빠른 추가 버튼'], ['제스처', '빠른 추가 · 밀기 동작'],
    ['오른쪽 스와이프', '오른쪽으로 밀기'], ['왼쪽 스와이프 버튼', '왼쪽으로 밀기 버튼'], ['진동 피드백', '터치 진동'],
    ['다른 앱 위에 타이머', '화면 위 타이머'], ['종일 할 일 알림 시각', '종일 할 일 알림 시간'], ['오늘 요약 브리핑', '오늘 요약'],
    ['알림 팝업 및 소리', '알림 팝업과 소리'], ['AI 비서 설정', '에일리 설정'], ['Anthropic API 키', 'AI 연결 키'],
    ['외부 AI 연동', '외부 AI 연결'], ['앱 업데이트 및 정보', '앱 업데이트 · 정보'], ['단일 키 단축키', '한 글자 단축키'], ['업데이트 기록', '업데이트 내역'],
    ['글씨 크기', ''], ['언어', ''], ['위젯', ''], ['비밀번호', ''], ['목록 순서', ''],
  ];
  for (const [query, label] of typed) assert.equal(searchSettings(query, { android: true })[0]?.label ?? '', label, query);
});

test('a word that fits nothing finds nothing, also next to one that does', () => {
  for (const query of ['없는 설정', '글씨 끄기', '동기화 언어', '알림 비밀번호', '스와이프 위젯 삭제']) {
    assert.deepEqual(searchSettings(query, { android: true }), [], query);
  }
});

test('a word in the title of a page brings up the page, not every setting on it', () => {
  const labels = searchSettings('소리', { android: true }).map((hit) => hit.label);
  assert.ok(labels.includes('집중 타이머 · 소리 · 알림'));
  assert.ok(!labels.includes('하루 집중 목표'));
  assert.ok(labels.length <= 4, labels.join(' / '));
});

test('every setting is brought into view by a name its page really has', () => {
  const read = (path: string) => readFileSync(join(appDir, '..', path), 'utf8');
  const shared: Partial<Record<string, string[]>> = {
    account: ['features/sync/SyncGroup.tsx'], data: ['features/sync/SyncGroup.tsx'], focus: ['features/focusGuard/QuietSetting.tsx'],
    focusBlock: ['features/focusGuard/QuietSetting.tsx'], keyboard: ['features/keyboard/catalog.ts'],
    planning: ['features/planning/copy.ts'],
  };
  // At the top of a page that is about nothing else.
  const pageTop = new Set(['Claude · ChatGPT 연결', '업데이트 확인']);
  for (const entry of SETTINGS_ENTRIES) {
    if (pageTop.has(entry.label)) continue;
    const { id, route } = SETTINGS_SCREENS.find((screen) => screen.id === entry.screen)!;
    const source = readFileSync(routeFile(route)!, 'utf8') + (shared[id] ?? []).map(read).join('');
    const name = entry.at ?? entry.label;
    assert.ok([`'${name}'`, `="${name}"`].some((text) => source.includes(text)), `${entry.label}: no '${name}' on ${route}`);
  }
});
