import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import * as planning from '../planning/copy.ts';
import * as labels from './labels.ts';
import { searchSettings, SETTINGS_SCREENS, type SettingsScreenId } from './settingsIndex.ts';

const read = (path: string) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');

/** Where the words of a page stand: its own file and the parts it is made of. */
const PAGES: Readonly<Record<SettingsScreenId, readonly string[]>> = {
  planning: ['app/settings/planning.tsx', 'features/planning/PlanningHabits.tsx'],
  account: ['app/settings/account.tsx', 'features/sync/SyncGroup.tsx'],
  appearance: ['app/appearance.tsx'],
  tabBar: ['app/tab-bar.tsx'],
  lockScreen: ['app/resolution/lock-screen.tsx'],
  today: ['app/settings/today.tsx'],
  gestures: ['app/settings/gestures.tsx'],
  focus: ['app/settings/focus.tsx', 'features/focusGuard/QuietSetting.tsx'],
  focusBlock: ['app/focus-block.tsx', 'features/focusGuard/QuietSetting.tsx'],
  reminders: ['app/settings/reminders.tsx'],
  aiKey: ['app/ai-key.tsx'],
  mcp: ['app/ai.tsx'],
  data: ['app/settings/data.tsx', 'features/sync/SyncGroup.tsx'],
  keyboard: ['app/settings/keyboard.tsx'],
  appUpdate: ['app/app-update.tsx', 'features/update/UpdateCard.tsx'],
};

// Words that stand on many pages and name none of them, and what is only an example or a state.
const COMMON = new Set(['뒤로', '더 보기', '취소', '저장', '삭제', '추가', '공유', '해제', '다시 시도', '붙여넣기', '되돌리기', '없음', '꺼짐', '숨김', '기본', '오늘', '예정', '고정',
  '선택 안 함', '선택 해제', '습관 고르기', '집안일', '미리보기 할 일 완료', '두 번째 미리보기 할 일 완료', '집중 시작', '휴대폰 설정', '권한 허용', '모두 선택', '모두 해제',
  '연결 확인 중', '업데이트 확인 중…', '업데이트를 확인하지 못했어요.', '업데이트가 필요해요.', '최신 버전이에요.', '30분', '1시간', '2시간', '3시간', '1시간 30분', '하루',
  // Only after a backup was brought in; 없는 would answer to any word that is nowhere.
  '계정에 없는 항목 추가',
  // Only while no 다짐 is chosen, and the name of a picture.
  '다짐 고르러 가기', '다짐이 적힌 잠금화면 미리보기']);
const isQuestion = (text: string) => /(?:할|될|릴)까요\?$/.test(text);

/** Every name a page shows: of its groups, rows, buttons and headings, and the choices of its settings. */
function shown(source: string): string[] {
  const found = new Set<string>();
  const strings = (code: string) => {
    for (const [, one, two] of code.matchAll(/'([^'\n]*[가-힣][^'\n]*)'|"([^"\n]*[가-힣][^"\n]*)"/g)) found.add((one ?? two).trim());
    for (const [, name] of code.matchAll(/copy\.(\w+)/g)) {
      const words = (planning as Record<string, unknown>)[name];
      if (typeof words === 'string') found.add(words);
    }
  };
  for (const [, value] of source.matchAll(/\b(?:label|title|action|accessibilityLabel)=("[^"\n]*"|\{[^}\n]*\})/g)) strings(value);
  for (const [, value] of source.matchAll(/\blabel: ('[^'\n]*')/g)) strings(value);
  for (const [, value] of source.matchAll(/<Txt variant="(?:bodyStrong|section|smallStrong|heading|body)"[^>\n]*>([^<{\n]*[가-힣][^<{\n]*)</g)) found.add(value.trim());
  for (const [, value] of source.matchAll(/<Txt variant="(?:bodyStrong|section|smallStrong|heading|body)"[^>\n]*>\{([^}\n]*)\}</g)) strings(value);
  for (const [name] of source.matchAll(/\b[A-Z_\d]+_OPTIONS\b/g)) {
    const options = (labels as Record<string, unknown>)[name];
    if (Array.isArray(options)) for (const option of options as { label: string }[]) found.add(option.label);
  }
  return [...found].filter(text => !COMMON.has(text) && !isQuestion(text));
}

test('every name shown on a settings page finds that page on the first screen of results', () => {
  const pages = new Map<string, Set<string>>();
  const put = (name: string, route: string) => pages.set(name, (pages.get(name) ?? new Set()).add(route));
  for (const { id, title, route } of SETTINGS_SCREENS) {
    put(title, route);
    for (const name of PAGES[id].flatMap(path => shown(read(path)))) put(name, route);
  }
  assert.ok(pages.size > 150, 'only ' + pages.size + ' names were read');
  const lost: string[] = [];
  for (const [name, routes] of pages) {
    const hits = searchSettings(name, { android: true });
    if (!hits.slice(0, 5).some(hit => routes.has(hit.route))) lost.push(name + ' (' + [...routes].join(', ') + '): ' + hits.slice(0, 5).map(hit => hit.label).join(' / '));
  }
  assert.deepEqual(lost, []);
});

test('a name that belongs to one setting brings it up first', () => {
  for (const [query, route] of [['지난 할 일', '/settings/today'], ['지난 할 일 있을 때', '/settings/today'], ['끝나는 시간', '/ai-key'], ['시작 시간', '/ai-key'],
    ['키 바꾸기', '/ai-key'], ['연결 확인', '/ai-key'], ['개인 기록 공유 설정', '/ai'], ['지난 할 일 옮기기', '/ai'], ['오늘 루틴 완료까지 유지', '/settings/focus'],
    ['오늘 루틴 완료까지 계속 차단', '/focus-block'], ['접근성 설정 열기', '/focus-block'], ['아침 계획 습관', '/settings/planning'], ['백업과 복원', '/settings/data']]) {
    assert.equal(searchSettings(query, { android: true })[0]?.route, route, query);
  }
});
