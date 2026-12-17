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
