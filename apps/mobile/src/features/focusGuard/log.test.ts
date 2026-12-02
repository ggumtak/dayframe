import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatGuardLog } from './log.ts';

test('guard log reads the run, the allow list and the newest decision first', () => {
  const raw = JSON.stringify({
    now: 2000, service: true, listener: { enabled: true, connected: false },
    run: {
      active: true, armed: true, armedUntil: 9000, stepApp: 'com.workout', allowed: ['com.anthropic.claude', 'com.ggumtak.dayframe'],
      launchable: 80, stepApps: ['com.workout', 'com.reading'],
    },
    quiet: { mode: 'hide', until: 9000, focusUntil: 0, dnd: false, hidden: 1, common: ['com.anthropic.claude'] },
    block: { apps: ['com.instagram.android'], scopes: ['pomodoro'], focusUntil: 0, routine: '', routineUntil: 0 },
    events: [
      { t: 1000, m: 'USER_PRESENT' },
      { t: 1500, p: 'com.anthropic.claude', d: 'ALLOW', r: 'run-allowed', a: 2, c: 'MainActivity' },
      { t: 1700, p: 'com.kakao.talk', n: 'not-mirrored', r: 'silenced', i: true, v: 511 },
    ],
  });
  const lines = formatGuardLog(raw);
  assert.equal(lines[0], '앱 차단 기록');
  assert.ok(lines.includes('알림 접근 허용됨 · 연결 안 됨'));
  assert.ok(lines.includes('허용 2개: com.anthropic.claude, com.ggumtak.dayframe'));
  assert.ok(lines.includes('지금 루틴 앱 com.workout · 루틴 앱 전체 com.workout, com.reading'));
  assert.ok(lines.includes('집중 · 루틴 중 알림 hide · 1970-01-01T00:00:09.000Z까지 · 집중 - · 방해금지 안 켬 · 숨긴 알림 1개'));
  assert.ok(lines.includes('허용 앱 목록 com.anthropic.claude'));
  const recent = lines.indexOf('최근 3건 (새것부터)');
  assert.equal(lines[recent + 1], '1970-01-01T00:00:01.700Z 알림 not-mirrored com.kakao.talk silenced 방해금지가잡음 fx511');
  assert.equal(lines[recent + 2], '1970-01-01T00:00:01.500Z ALLOW com.anthropic.claude run-allowed MainActivity 허용2');
  assert.equal(lines[recent + 3], '1970-01-01T00:00:01.000Z · USER_PRESENT');
});

test('guard log is left out without a log and says so when it cannot be read', () => {
  assert.deepEqual(formatGuardLog(undefined), []);
  assert.deepEqual(formatGuardLog('{'), ['앱 차단 기록: 읽지 못함']);
  const idle = formatGuardLog(JSON.stringify({ now: 1, service: false, run: { active: false }, block: { apps: [], scopes: [] }, events: [] }));
  assert.ok(idle.includes('루틴 실행 없음'));
  assert.ok(idle.includes('접근성 서비스 연결 안 됨'));
});
