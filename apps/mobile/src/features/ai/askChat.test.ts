import assert from 'node:assert/strict';
import { test } from 'node:test';

import { askChatKey, type Json, mergeRecord } from '../sync/records.ts';
import {
  type AskChatState,
  askChatStateEquals,
  AUTO_RESET_OPTIONS,
  type ChatMessage,
  type ChatRoom,
  createInitialAskChatState,
  DAY_MS,
  DEFAULT_ROOM_ID,
  DEFAULT_ROOM_TITLE,
  deriveRoomTitle,
  getActiveRoomFromState,
  LEGACY_ROOM_TITLE,
  MAX_MESSAGES_PER_ROOM,
  MAX_ROOMS,
  mergeAskChatState,
  outcomeMessage,
  parseAskChatState,
  shouldAutoResetRoom,
  withAppendedMessages,
  withAutoResetApplied,
  withAutoResetDays,
  withClearedRoom,
  withDeletedRoom,
  withNewRoom,
  withSwitchedRoom,
} from './askChatModel.ts';
import { AI_ERROR_TEXT } from './errors.ts';

function msg(id: string, at: number, role: 'user' | 'assistant', text: string, status?: ChatMessage['status']): ChatMessage {
  return status ? { id, at, role, text, status } : { id, at, role, text };
}

test('a reply with one-time record context stays marked after persistence and merge', () => {
  const state = createInitialAskChatState(100);
  const original = createInitialAskChatState(100);
  const message: ChatMessage = { id: 'private', role: 'assistant', at: 120, text: '기록 분석', localOnly: true };
  state.rooms[0].messages.push(message);
  original.rooms[0].messages.push({ ...message, localOnly: undefined });
  assert.equal(askChatStateEquals(original, state), false);
  const stored = parseAskChatState(JSON.stringify(state));
  assert.equal(stored.rooms[0].messages[0].localOnly, true);
  const merged = mergeAskChatState(createInitialAskChatState(0), stored);
  assert.equal(merged.rooms[0].messages[0].localOnly, true);
});

test('what became of a private proposal stays private as well', () => {
  // By the action, so that an answer in between changes nothing. A skipped undo has no status.
  for (const status of ['applied', 'undone', undefined] as const) {
    assert.equal(outcomeMessage([{}, { localOnly: true }], '글', status).localOnly, true);
    assert.deepEqual(outcomeMessage([{}], '글', status), { role: 'assistant', text: '글', ...(status && { status }) });
  }
});

function room(id: string, updatedAt: number, messages: ChatMessage[], title = DEFAULT_ROOM_TITLE, createdAt = updatedAt): ChatRoom {
  return { id, title, createdAt, updatedAt, messages };
}

test('deriveRoomTitle picks the first non-empty user message and truncates cleanly around 26 chars', () => {
  assert.equal(deriveRoomTitle([]), DEFAULT_ROOM_TITLE);
  assert.equal(deriveRoomTitle([msg('a1', 1, 'assistant', '안녕하세요')]), DEFAULT_ROOM_TITLE);
  assert.equal(deriveRoomTitle([msg('a1', 1, 'assistant', '안녕하세요')], LEGACY_ROOM_TITLE), LEGACY_ROOM_TITLE);
  assert.equal(
    deriveRoomTitle([
      msg('u0', 1, 'user', '   \n  '),
      msg('u1', 2, 'user', '내일   오후 3시\n치과 예약'),
      msg('u2', 3, 'user', '두 번째 메시지'),
    ]),
    '내일 오후 3시 치과 예약',
  );

  const long = '내일 오후 3시에 치과 예약 추가하고 30분 전 알람도 꼭 맞춰줘';
  const derived = deriveRoomTitle([msg('u1', 1, 'user', long)]);
  assert.ok(Array.from(derived).length <= 26, `expected <= 26 chars, got ${derived}`);
  assert.ok(derived.endsWith('…'));

  const emojiLong = '🦷'.repeat(30);
  const derivedEmoji = deriveRoomTitle([msg('u1', 1, 'user', emojiLong)]);
  assert.equal(Array.from(derivedEmoji).length, 26);
  assert.ok(derivedEmoji.endsWith('…'));
  assert.ok(!derivedEmoji.includes('\uFFFD'));
});

test('parseAskChatState seamlessly migrates legacy v1 ChatMessage[] arrays without data loss', () => {
  const legacy = [
    msg('m2', 2000, 'assistant', '치과 일정을 추가했어요.'),
    msg('m1', 1000, 'user', '내일 3시 치과 추가해줘'),
    { id: 'bad', at: 'nope', role: 'user', text: 'corrupt' },
  ];
  const parsed = parseAskChatState(JSON.stringify(legacy));
  assert.equal(parsed.version, 2);
  assert.equal(parsed.activeRoomId, DEFAULT_ROOM_ID);
  assert.equal(parsed.autoResetDays, 0);
  assert.equal(parsed.rooms.length, 1);
  assert.equal(parsed.rooms[0].id, DEFAULT_ROOM_ID);
  assert.equal(parsed.rooms[0].title, '내일 3시 치과 추가해줘');
  assert.equal(parsed.rooms[0].createdAt, 1000);
  assert.equal(parsed.rooms[0].updatedAt, 2000);
  assert.deepEqual(parsed.rooms[0].messages.map((m) => m.id), ['m1', 'm2']);

  // Assistant-only legacy history falls back to '이전 대화'.
  const assistantOnly = parseAskChatState(JSON.stringify([msg('a1', 500, 'assistant', '반영했어요.')]));
  assert.equal(assistantOnly.rooms[0].title, LEGACY_ROOM_TITLE);

  // Empty legacy array initializes a clean default room.
  const emptyLegacy = parseAskChatState('[]');
  assert.equal(emptyLegacy.rooms.length, 1);
  assert.equal(emptyLegacy.rooms[0].title, DEFAULT_ROOM_TITLE);
  assert.deepEqual(emptyLegacy.rooms[0].messages, []);
});

test('parseAskChatState parses v2 state, preserves message status, normalizes invalid fields, and handles corrupt input', () => {
  const v2: AskChatState = {
    version: 2,
    activeRoomId: 'r2',
    autoResetDays: 7,
    lastAutoResetAt: 9_000,
    rooms: [
      room('r1', 1000, [msg('m1', 1000, 'user', '첫 방'), msg('m2', 1100, 'assistant', '완료', 'applied')], '첫 방'),
      room('r2', 2000, [msg('m3', 2000, 'assistant', '제안', 'pending')], '둘째 방'),
    ],
  };
  const parsed = parseAskChatState(JSON.stringify(v2));
  assert.equal(parsed.activeRoomId, 'r2');
  assert.equal(parsed.autoResetDays, 7);
  assert.equal(parsed.lastAutoResetAt, 9_000);
  assert.deepEqual(parsed.rooms.map((r) => r.id), ['r2', 'r1']);
  assert.equal(parsed.rooms[1].messages[1].status, 'applied');
  assert.equal(parsed.rooms[0].messages[0].status, 'pending');

  // Unknown activeRoomId & invalid autoResetDays fall back cleanly.
  const repaired = parseAskChatState(JSON.stringify({
    version: 2,
    activeRoomId: 'missing',
    autoResetDays: 99,
    rooms: [room('r1', 500, [msg('m1', 500, 'user', '안녕')], '안녕')],
  }));
  assert.equal(repaired.activeRoomId, 'r1');
  assert.equal(repaired.autoResetDays, 0);

  // Corrupt inputs never throw.
  for (const bad of ['{broken', 'null', '42', '"hello"', '{"version":1,"rooms":[]}', '{"version":2,"rooms":"bad"}']) {
    const fallback = parseAskChatState(bad);
    assert.equal(fallback.version, 2);
    assert.equal(fallback.rooms.length, 1);
    assert.equal(fallback.activeRoomId, DEFAULT_ROOM_ID);
  }
});

test('mergeAskChatState merges rooms and messages by id and preserves newest activeRoomId and autoResetDays', () => {
  const saved: AskChatState = {
    version: 2,
    activeRoomId: 'r1',
    autoResetDays: 7,
    lastAutoResetAt: 500,
    rooms: [
      room('r1', 1000, [msg('m1', 1000, 'user', '이전 질문')], '이전 질문', 1000),
      room('r2', 800, [msg('m2', 800, 'user', '둘째 방')], '둘째 방', 800),
    ],
  };

  // Case 1: Early append to same room before hydration keeps saved autoResetDays (7) and merges messages.
  const currentAppend: AskChatState = {
    version: 2,
    activeRoomId: 'r1',
    autoResetDays: 0,
    rooms: [
      room('r1', 2000, [msg('m3', 2000, 'user', '새 질문')], '새 질문', 2000),
    ],
  };
  const merged1 = mergeAskChatState(saved, currentAppend);
  assert.equal(merged1.autoResetDays, 7);
  assert.equal(merged1.activeRoomId, 'r1');
  assert.equal(merged1.rooms.length, 2);
  assert.deepEqual(merged1.rooms.find((r) => r.id === 'r1')?.messages.map((m) => m.id), ['m1', 'm3']);

  // Case 2: Early autoResetDays change before hydration does not resurrect untouched placeholder default room.
  const currentPrefOnly: AskChatState = {
    ...createInitialAskChatState(0),
    autoResetDays: 30,
  };
  const merged2 = mergeAskChatState(saved, currentPrefOnly);
  assert.equal(merged2.autoResetDays, 30);
  assert.equal(merged2.activeRoomId, 'r1');
  assert.deepEqual(merged2.rooms.map((r) => r.id), ['r1', 'r2']);

  // Case 3: Early new room before hydration wins activeRoomId because it is newer.
  const currentNewRoom: AskChatState = {
    version: 2,
    activeRoomId: 'r3',
    autoResetDays: 0,
    lastAutoResetAt: 3000,
    rooms: [room('r3', 3000, [msg('m4', 3000, 'user', '최신 방')], '최신 방', 3000)],
  };
  const merged3 = mergeAskChatState(saved, currentNewRoom);
  assert.equal(merged3.activeRoomId, 'r3');
  assert.equal(merged3.autoResetDays, 7);
  assert.equal(merged3.lastAutoResetAt, 3000);
  assert.deepEqual(merged3.rooms.map((r) => r.id), ['r3', 'r1', 'r2']);
});

test('shouldAutoResetRoom and withAutoResetApplied respect autoResetDays boundaries', () => {
  const baseTime = 1_700_000_000_000;
  const active = room('r1', baseTime, [msg('m1', baseTime, 'user', '안녕')], '안녕');
  const empty = room('r2', baseTime, []);

  assert.equal(shouldAutoResetRoom(active, 0, baseTime + 100 * DAY_MS), false);
  assert.equal(shouldAutoResetRoom(empty, 1, baseTime + 10 * DAY_MS), false);
  assert.equal(shouldAutoResetRoom(active, 1, baseTime + DAY_MS - 1), false);
  assert.equal(shouldAutoResetRoom(active, 1, baseTime + DAY_MS), true);
  assert.equal(shouldAutoResetRoom(active, 7, baseTime + 7 * DAY_MS - 1), false);
  assert.equal(shouldAutoResetRoom(active, 7, baseTime + 7 * DAY_MS), true);
  assert.equal(shouldAutoResetRoom(active, 30, baseTime + 30 * DAY_MS), true);

  const state: AskChatState = {
    version: 2,
    activeRoomId: 'r1',
    rooms: [active],
    autoResetDays: 7,
  };
  const notYet = withAutoResetApplied(state, 'r-new', baseTime + 6 * DAY_MS);
  assert.equal(notYet.didReset, false);
  assert.equal(notYet.state, state);

  const dueAt = baseTime + 7 * DAY_MS;
  const reset = withAutoResetApplied(state, 'r-new', dueAt);
  assert.equal(reset.didReset, true);
  assert.equal(reset.state.activeRoomId, 'r-new');
  assert.equal(reset.state.lastAutoResetAt, dueAt);
  assert.equal(reset.state.rooms.length, 2);
  assert.equal(reset.state.rooms[0].id, 'r-new');
  assert.equal(reset.state.rooms[1].id, 'r1');
});

test('withAppendedMessages appends to active or background rooms and derives title once', () => {
  let state = createInitialAskChatState(0);
  state = withAppendedMessages(state, DEFAULT_ROOM_ID, [
    msg('m1', 1000, 'user', '치과 예약 넣어줘'),
    msg('m2', 1001, 'assistant', '반영했어요.', 'applied'),
  ]);
  assert.equal(state.rooms[0].title, '치과 예약 넣어줘');
  assert.equal(state.rooms[0].createdAt, 1000);
  assert.equal(state.rooms[0].updatedAt, 1001);

  // Subsequent messages keep the initial derived title.
  state = withAppendedMessages(state, DEFAULT_ROOM_ID, [msg('m3', 2000, 'user', '다른 할 일도 추가')]);
  assert.equal(state.rooms[0].title, '치과 예약 넣어줘');

  // Switch to a new room, then append to the old room in the background without switching activeRoomId.
  state = withNewRoom(state, 'room-2', 3000);
  assert.equal(state.activeRoomId, 'room-2');
  state = withAppendedMessages(state, DEFAULT_ROOM_ID, [msg('m4', 4000, 'assistant', '백그라운드 완료', 'applied')]);
  assert.equal(state.activeRoomId, 'room-2');
  assert.equal(state.rooms.find((r) => r.id === DEFAULT_ROOM_ID)?.messages.length, 4);
});

test('a room with an unanswered request is neither reused, nor reset, nor the one that goes at the limit', () => {
  const held = new Set<string>([DEFAULT_ROOM_ID]), occupied = (id: string) => held.has(id);
  let state = withNewRoom(createInitialAskChatState(0), 'room-1', 1000, occupied);
  assert.equal(state.activeRoomId, 'room-1');
  for (let i = 2; i <= MAX_ROOMS + 5; i += 1) {
    state = withAppendedMessages(state, state.activeRoomId, [msg(`m${i}`, i * 1000, 'user', `요청 ${i}`)], occupied);
    state = withNewRoom(state, `room-${i}`, i * 1000 + 1, occupied);
  }
  // The oldest one stays. The oldest that waits for nothing goes instead of it.
  assert.equal(state.rooms.length, MAX_ROOMS);
  assert.ok(state.rooms.some((r) => r.id === DEFAULT_ROOM_ID));
  assert.ok(parseAskChatState(JSON.stringify(state), occupied).rooms.some((r) => r.id === DEFAULT_ROOM_ID));
  // Every room waits: there is one more for now, and none is lost.
  state.rooms.forEach((r) => held.add(r.id));
  state = withAppendedMessages(state, state.activeRoomId, [msg('last', 90_000, 'user', '요청')], occupied);
  const over = withNewRoom(state, 'one-more', 91_000, occupied);
  assert.deepEqual([over.rooms.length, over.activeRoomId], [MAX_ROOMS + 1, 'one-more']);
  held.clear();
  assert.equal(withAppendedMessages(over, 'one-more', [msg('next', 92_000, 'user', '요청')], occupied).rooms.length, MAX_ROOMS);
});

test('withNewRoom reuses an already empty active room and trims oldest rooms past MAX_ROOMS', () => {
  const initial = createInitialAskChatState(0);
  const reused = withNewRoom(initial, 'room-unused', 1000);
  assert.equal(reused.activeRoomId, DEFAULT_ROOM_ID);
  assert.equal(reused.rooms.length, 1);

  let state = initial;
  for (let i = 1; i <= MAX_ROOMS + 5; i += 1) {
    state = withNewRoom(state, `room-${i}`, i * 1000);
    state = withAppendedMessages(state, state.activeRoomId, [msg(`m-${i}`, i * 1000 + 1, 'user', `대화 ${i}`)]);
  }
  assert.equal(state.rooms.length, MAX_ROOMS);
  assert.ok(state.rooms.some((r) => r.id === state.activeRoomId));
  // Oldest rooms should have been trimmed while the newest room survives.
  assert.ok(state.rooms.some((r) => r.id === `room-${MAX_ROOMS + 5}`));
  assert.ok(!state.rooms.some((r) => r.id === DEFAULT_ROOM_ID));
});

test('withDeletedRoom, withClearedRoom, withSwitchedRoom, and withAutoResetDays maintain valid invariants', () => {
  let state = createInitialAskChatState(0);
  state = withAppendedMessages(state, DEFAULT_ROOM_ID, [msg('m1', 1000, 'user', '방 1')]);
  state = withNewRoom(state, 'r2', 2000);
  state = withAppendedMessages(state, 'r2', [msg('m2', 2001, 'user', '방 2')]);
  state = withAutoResetDays(state, 7);
  assert.equal(state.autoResetDays, 7);

  // Switch to an existing room vs missing room.
  state = withSwitchedRoom(state, DEFAULT_ROOM_ID);
  assert.equal(state.activeRoomId, DEFAULT_ROOM_ID);
  assert.equal(withSwitchedRoom(state, 'non-existent'), state);

  // Clear active room resets messages and title while preserving sibling room.
  state = withClearedRoom(state, DEFAULT_ROOM_ID, 3000);
  const cleared = getActiveRoomFromState(state);
  assert.equal(cleared.id, DEFAULT_ROOM_ID);
  assert.equal(cleared.title, DEFAULT_ROOM_TITLE);
  assert.deepEqual(cleared.messages, []);
  assert.equal(state.rooms.length, 2);

  // Delete active room switches to remaining room.
  state = withDeletedRoom(state, DEFAULT_ROOM_ID, 'fallback-1', 4000);
  assert.equal(state.activeRoomId, 'r2');
  assert.equal(state.rooms.length, 1);

  // Delete last remaining room creates fresh fallback room.
  state = withDeletedRoom(state, 'r2', 'fallback-2', 5000);
  assert.equal(state.activeRoomId, 'fallback-2');
  assert.equal(state.rooms.length, 1);
  assert.equal(state.rooms[0].title, DEFAULT_ROOM_TITLE);

  assert.deepEqual(AUTO_RESET_OPTIONS.map((o) => o.days), [0, 1, 7, 30]);
});

test('AskChatState merges cleanly through sync records.ts 3-way merge by room and message id', () => {
  const base: AskChatState = {
    version: 2,
    activeRoomId: 'r1',
    autoResetDays: 0,
    rooms: [room('r1', 1000, [msg('m1', 1000, 'user', '공통 질문')], '공통 질문', 1000)],
  };
  const local = withAppendedMessages(base, 'r1', [msg('m2', 2000, 'assistant', '기기 A 답장', 'applied')]);
  const remote = withNewRoom(base, 'r2', 3000);
  const remoteWithMsg = withAppendedMessages(remote, 'r2', [msg('m3', 3001, 'user', '기기 B 새 방')]);

  const mergedJson = mergeRecord(
    askChatKey,
    base as unknown as Json,
    local as unknown as Json,
    remoteWithMsg as unknown as Json,
  );
  const reparsed = parseAskChatState(JSON.stringify(mergedJson));
  assert.equal(reparsed.rooms.length, 2);
  assert.deepEqual(reparsed.rooms.find((r) => r.id === 'r1')?.messages.map((m) => m.id), ['m1', 'm2']);
  assert.deepEqual(reparsed.rooms.find((r) => r.id === 'r2')?.messages.map((m) => m.id), ['m3']);
});

test('bad_request error copy gives actionable guidance instead of asking to update the app', () => {
  assert.equal(AI_ERROR_TEXT.bad_request.title, '요청을 처리할 수 없어요.');
  assert.equal(
    AI_ERROR_TEXT.bad_request.message,
    '요청 형식에 문제가 있었어요. 내용을 조금 바꾸거나 다시 시도해 주세요.',
  );
  assert.ok(!AI_ERROR_TEXT.bad_request.message.includes('업데이트'));
});

test('chat rooms cap history at MAX_MESSAGES_PER_ROOM keeping the newest messages on append, parse, and merge', () => {
  assert.equal(MAX_MESSAGES_PER_ROOM, 200);

  let state = createInitialAskChatState(0);
  const initialBatch = Array.from({ length: 180 }, (_, idx) => msg(`m-${idx + 1}`, 1_000 + idx, 'user', `메시지 ${idx + 1}`));
  state = withAppendedMessages(state, DEFAULT_ROOM_ID, initialBatch);
  assert.equal(state.rooms[0].messages.length, 180);

  // Monotonic fast-path append pushing past MAX_MESSAGES_PER_ROOM trims oldest messages.
  const overflowBatch = Array.from({ length: 45 }, (_, idx) => msg(`m-${181 + idx}`, 2_000 + idx, 'assistant', `답장 ${181 + idx}`));
  state = withAppendedMessages(state, DEFAULT_ROOM_ID, overflowBatch);
  assert.equal(state.rooms[0].messages.length, MAX_MESSAGES_PER_ROOM);
  assert.equal(state.rooms[0].messages[0].id, 'm-26');
  assert.equal(state.rooms[0].messages.at(-1)?.id, 'm-225');

  // Out-of-order and duplicate-ID appends fall back to full dedupe+sort and still cap at MAX_MESSAGES_PER_ROOM.
  const updated = withAppendedMessages(state, DEFAULT_ROOM_ID, [
    msg('m-225', 2_044, 'assistant', '수정된 마지막 답장', 'applied'),
    msg('m-mid', 2_010, 'user', '중간 삽입'),
  ]);
  assert.equal(updated.rooms[0].messages.length, MAX_MESSAGES_PER_ROOM);
  assert.equal(updated.rooms[0].messages.at(-1)?.text, '수정된 마지막 답장');
  assert.equal(updated.rooms[0].messages.at(-1)?.status, 'applied');
  assert.ok(updated.rooms[0].messages.some((item) => item.id === 'm-mid'));

  // parseAskChatState also enforces MAX_MESSAGES_PER_ROOM on legacy & v2 payloads.
  const oversized = Array.from({ length: 240 }, (_, idx) => msg(`p-${idx + 1}`, 10_000 + idx, 'user', `기록 ${idx + 1}`));
  const parsed = parseAskChatState(JSON.stringify({
    version: 2,
    activeRoomId: 'r1',
    autoResetDays: 0,
    rooms: [room('r1', 20_000, oversized, '긴 대화', 10_000)],
  }));
  assert.equal(parsed.rooms[0].messages.length, MAX_MESSAGES_PER_ROOM);
  assert.equal(parsed.rooms[0].messages[0].id, 'p-41');
  assert.equal(parsed.rooms[0].messages.at(-1)?.id, 'p-240');

  // mergeAskChatState caps merged room messages to MAX_MESSAGES_PER_ROOM.
  const merged = mergeAskChatState(
    {
      version: 2,
      activeRoomId: 'r1',
      autoResetDays: 0,
      rooms: [room('r1', 20_000, oversized.slice(0, 150), '긴 대화', 10_000)],
    },
    {
      version: 2,
      activeRoomId: 'r1',
      autoResetDays: 0,
      rooms: [room('r1', 25_000, oversized.slice(120), '긴 대화', 10_000)],
    },
  );
  assert.equal(merged.rooms[0].messages.length, MAX_MESSAGES_PER_ROOM);
  assert.equal(merged.rooms[0].messages[0].id, 'p-41');
  assert.equal(merged.rooms[0].messages.at(-1)?.id, 'p-240');
});

test('askChatStateEquals performs fast structural equality checks without false positives or negatives', () => {
  const base: AskChatState = {
    version: 2,
    activeRoomId: 'r1',
    autoResetDays: 7,
    lastAutoResetAt: 1000,
    rooms: [
      room('r1', 2000, [msg('m1', 1500, 'user', '안녕'), msg('m2', 2000, 'assistant', '반가워요', 'applied')], '안녕', 1500),
    ],
  };
  const clone: AskChatState = JSON.parse(JSON.stringify(base)) as AskChatState;
  assert.equal(askChatStateEquals(base, base), true);
  assert.equal(askChatStateEquals(base, clone), true);
  assert.equal(askChatStateEquals(base, { ...clone, autoResetDays: 30 }), false);
  assert.equal(askChatStateEquals(base, { ...clone, activeRoomId: 'r2' }), false);
  assert.equal(askChatStateEquals(base, { ...clone, lastAutoResetAt: 2000 }), false);

  const alteredStatus: AskChatState = {
    ...clone,
    rooms: [
      {
        ...clone.rooms[0],
        messages: [clone.rooms[0].messages[0], { ...clone.rooms[0].messages[1], status: 'undone' }],
      },
    ],
  };
  assert.equal(askChatStateEquals(base, alteredStatus), false);
});

