// Pure multi-room state model, legacy migration, merge, and auto-reset rules for 자유 부탁.
// Zero React Native or Expo imports so `node --test` executes directly.

export type ChatMessageStatus = 'applied' | 'pending' | 'undone';

export interface ChatMessage {
  id: string;
  at: number;
  role: 'user' | 'assistant';
  text: string;
  /** Optional status tag for assistant outcome summaries (e.g. 'applied' | 'pending' | 'undone'). */
  status?: ChatMessageStatus;
  /** Whether it is kept out of later model requests, for the private words it may hold. Up to 3.12.0 only a true one was stored, and not every one. */
  localOnly?: boolean;
}

export interface ChatRoom {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
}

export type AutoResetDays = 0 | 1 | 7 | 30;

export interface AskChatState {
  version: 2;
  activeRoomId: string;
  rooms: ChatRoom[];
  autoResetDays: AutoResetDays;
  lastAutoResetAt?: number;
}

export const DEFAULT_ROOM_ID = 'default';
export const DEFAULT_ROOM_TITLE = '새 대화';
export const LEGACY_ROOM_TITLE = '이전 대화';
export const MAX_ROOMS = 20;
export const MAX_MESSAGES_PER_ROOM = 200;
export const DAY_MS = 86_400_000;
const MAX_ROOM_TITLE_LENGTH = 26;

export const AUTO_RESET_OPTIONS: readonly { days: AutoResetDays; label: string }[] = [
  { days: 0, label: '사용 안 함' },
  { days: 1, label: '1일' },
  { days: 7, label: '7일' },
  { days: 30, label: '30일' },
];

export function isAutoResetDays(value: unknown): value is AutoResetDays {
  return value === 0 || value === 1 || value === 7 || value === 30;
}

function isMessageStatus(value: unknown): value is ChatMessageStatus {
  return value === 'applied' || value === 'pending' || value === 'undone';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function createEmptyRoom(id: string, nowMs: number, title = DEFAULT_ROOM_TITLE): ChatRoom {
  return { id, title, createdAt: nowMs, updatedAt: nowMs, messages: [] };
}

export function createInitialAskChatState(nowMs = 0): AskChatState {
  return {
    version: 2,
    activeRoomId: DEFAULT_ROOM_ID,
    rooms: [createEmptyRoom(DEFAULT_ROOM_ID, nowMs)],
    autoResetDays: 0,
  };
}

/** Fast structural equality for AskChatState (avoids serializing large chat histories twice during hydration/sync). */
export function askChatStateEquals(a: AskChatState, b: AskChatState): boolean {
  if (a === b) return true;
  if (
    a.activeRoomId !== b.activeRoomId
    || a.autoResetDays !== b.autoResetDays
    || a.lastAutoResetAt !== b.lastAutoResetAt
    || a.rooms.length !== b.rooms.length
  ) {
    return false;
  }
  for (let i = 0; i < a.rooms.length; i += 1) {
    const ra = a.rooms[i];
    const rb = b.rooms[i];
    if (ra === rb) continue;
    if (
      ra.id !== rb.id
      || ra.title !== rb.title
      || ra.createdAt !== rb.createdAt
      || ra.updatedAt !== rb.updatedAt
      || ra.messages.length !== rb.messages.length
    ) {
      return false;
    }
    for (let j = 0; j < ra.messages.length; j += 1) {
      const ma = ra.messages[j];
      const mb = rb.messages[j];
      if (ma === mb) continue;
      if (
        ma.id !== mb.id
        || ma.at !== mb.at
        || ma.role !== mb.role
        || ma.text !== mb.text
        || ma.localOnly !== mb.localOnly
        || ma.status !== mb.status
      ) {
        return false;
      }
    }
  }
  return true;
}

/** What came of proposals, also what an undo left. As local as the proposals themselves. */
export function outcomeMessage(actions: readonly { localOnly?: true }[], text: string, status?: ChatMessageStatus) {
  return { role: 'assistant' as const, text, ...(status && { status }), ...(actions.some(action => action.localOnly) && { localOnly: true as const }) };
}

function orderedMessages(messages: readonly ChatMessage[]): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  for (const message of messages) {
    byId.set(message.id, message);
  }
  const sorted = [...byId.values()].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  return sorted.length > MAX_MESSAGES_PER_ROOM ? sorted.slice(-MAX_MESSAGES_PER_ROOM) : sorted;
}

/**
 * Fast-path message append: when incoming timestamps are monotonically >= the room's tail and do not
 * collide with an existing message id, appends without allocating a Map or running an O(M log M) sort.
 */
function appendOrderedMessages(existing: readonly ChatMessage[], incoming: readonly ChatMessage[]): ChatMessage[] {
  if (incoming.length === 0) {
    return existing.length > MAX_MESSAGES_PER_ROOM ? existing.slice(-MAX_MESSAGES_PER_ROOM) : [...existing];
  }
  let prev = existing.at(-1);
  let monotonic = true;
  for (let i = 0; i < incoming.length; i += 1) {
    const cur = incoming[i];
    if (prev && !(cur.at > prev.at || (cur.at === prev.at && prev.id.localeCompare(cur.id) < 0))) {
      monotonic = false;
      break;
    }
    prev = cur;
  }
  if (monotonic) {
    let hasCollision = false;
    for (let i = 0; i < incoming.length && !hasCollision; i += 1) {
      const id = incoming[i].id;
      for (let j = 0; j < existing.length; j += 1) {
        if (existing[j].id === id) {
          hasCollision = true;
          break;
        }
      }
    }
    if (!hasCollision) {
      const total = existing.length + incoming.length;
      if (total <= MAX_MESSAGES_PER_ROOM) return [...existing, ...incoming];
      const keepFromExisting = Math.max(0, MAX_MESSAGES_PER_ROOM - incoming.length);
      return [
        ...(keepFromExisting > 0 ? existing.slice(-keepFromExisting) : []),
        ...incoming.slice(-MAX_MESSAGES_PER_ROOM),
      ];
    }
  }
  return orderedMessages([...existing, ...incoming]);
}

/**
 * What a later request may carry of a chat. A turn that says nothing about it is from 3.12.0 or before: its question goes with
 * the reply, and what became of a proposal, which never stands right after a question or has a status, may be about anything.
 */
export function sendable<T extends Pick<ChatMessage, 'role' | 'localOnly'> & { status?: string }>(messages: readonly T[]): T[] {
  return messages.filter(({ role, status, localOnly }, index) => {
    if (localOnly !== undefined) return !localOnly;
    if (role === 'user') return !(messages[index + 1]?.role === 'assistant' && messages[index + 1].localOnly);
    return messages[index - 1]?.role === 'user' && status !== 'applied' && status !== 'undone';
  });
}

function parseMessages(raw: unknown): ChatMessage[] {
  if (!Array.isArray(raw)) return [];
  const parsed: ChatMessage[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    if (typeof item.id !== 'string' || item.id.length === 0) continue;
    if (typeof item.at !== 'number' || !Number.isFinite(item.at)) continue;
    if (item.role !== 'user' && item.role !== 'assistant') continue;
    if (typeof item.text !== 'string') continue;
    const message: ChatMessage = {
      id: item.id,
      at: item.at,
      role: item.role,
      text: item.text,
      ...(typeof item.localOnly === 'boolean' ? { localOnly: item.localOnly } : {}),
      ...(isMessageStatus(item.status) ? { status: item.status } : {}),
    };
    parsed.push(message);
  }
  return orderedMessages(parsed);
}

/** Derives a compact room title (~26 chars) from the first non-empty user message, else fallback. */
export function deriveRoomTitle(messages: readonly ChatMessage[], fallback = DEFAULT_ROOM_TITLE): string {
  for (const message of messages) {
    if (message.role !== 'user') continue;
    const cleaned = message.text.replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;
    const chars = Array.from(cleaned);
    if (chars.length <= MAX_ROOM_TITLE_LENGTH) return cleaned;
    return chars.slice(0, MAX_ROOM_TITLE_LENGTH - 1).join('').trimEnd() + '…';
  }
  return fallback;
}

function sortRooms(rooms: readonly ChatRoom[]): ChatRoom[] {
  return [...rooms].sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt || a.id.localeCompare(b.id));
}

/** Whether a room holds a request without an answer, which is only in memory: it is neither reused nor trimmed. */
export type Occupied = (roomId: string) => boolean;
const nobody: Occupied = () => false;

/** The oldest rooms go. When all that are left are occupied there are more than the limit for a while. */
function trimRooms(rooms: readonly ChatRoom[], activeRoomId: string, occupied: Occupied): ChatRoom[] {
  const kept = sortRooms(rooms);
  for (let i = kept.length - 1; i >= 0 && kept.length > MAX_ROOMS; i -= 1) {
    if (kept[i].id !== activeRoomId && !occupied(kept[i].id)) kept.splice(i, 1);
  }
  return kept;
}

function isPlaceholderRoom(room: ChatRoom): boolean {
  return room.id === DEFAULT_ROOM_ID && room.createdAt === 0 && room.updatedAt === 0 && room.messages.length === 0;
}

function parseRoom(raw: unknown): ChatRoom | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.length === 0) return null;
  const messages = parseMessages(raw.messages);
  const firstAt = messages[0]?.at ?? 0;
  const lastAt = messages.at(-1)?.at ?? 0;
  const createdAt = typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : firstAt;
  const rawUpdatedAt = typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : Math.max(createdAt, lastAt);
  const updatedAt = messages.length > 0 ? Math.max(rawUpdatedAt, lastAt) : rawUpdatedAt;
  const rawTitle = typeof raw.title === 'string' ? raw.title.replace(/\s+/g, ' ').trim() : '';
  const title = rawTitle || deriveRoomTitle(messages);
  return { id: raw.id, title, createdAt, updatedAt, messages };
}

/**
 * Parses persisted JSON into a valid v2 `AskChatState`.
 * - Legacy flat `ChatMessage[]` migrates losslessly into a single `'default'` room.
 * - Corrupt or unrecognized input falls back to a clean initial state.
 */
export function parseAskChatState(raw: string, occupied = nobody): AskChatState {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return createInitialAskChatState(0);
  }

  // Seamless migration from v1 flat ChatMessage[] array.
  if (Array.isArray(data)) {
    const messages = parseMessages(data);
    if (messages.length === 0) return createInitialAskChatState(0);
    const room: ChatRoom = {
      id: DEFAULT_ROOM_ID,
      title: deriveRoomTitle(messages, LEGACY_ROOM_TITLE),
      createdAt: messages[0].at,
      updatedAt: messages[messages.length - 1].at,
      messages,
    };
    return {
      version: 2,
      activeRoomId: DEFAULT_ROOM_ID,
      rooms: [room],
      autoResetDays: 0,
    };
  }

  if (!isRecord(data) || data.version !== 2 || !Array.isArray(data.rooms)) {
    return createInitialAskChatState(0);
  }

  const byId = new Map<string, ChatRoom>();
  for (const item of data.rooms) {
    const room = parseRoom(item);
    if (!room) continue;
    const prev = byId.get(room.id);
    byId.set(room.id, prev ? mergeRooms(prev, room) : room);
  }

  const parsedRooms = [...byId.values()];
  if (parsedRooms.length === 0) {
    const autoResetDays = isAutoResetDays(data.autoResetDays) ? data.autoResetDays : 0;
    const lastAutoResetAt = typeof data.lastAutoResetAt === 'number' && Number.isFinite(data.lastAutoResetAt)
      ? data.lastAutoResetAt
      : undefined;
    return {
      ...createInitialAskChatState(0),
      autoResetDays,
      ...(lastAutoResetAt !== undefined ? { lastAutoResetAt } : {}),
    };
  }

  const candidateActive = typeof data.activeRoomId === 'string' && byId.has(data.activeRoomId)
    ? data.activeRoomId
    : sortRooms(parsedRooms)[0].id;
  const rooms = trimRooms(parsedRooms, candidateActive, occupied);
  const activeRoomId = rooms.some((room) => room.id === candidateActive) ? candidateActive : rooms[0].id;
  const autoResetDays = isAutoResetDays(data.autoResetDays) ? data.autoResetDays : 0;
  const lastAutoResetAt = typeof data.lastAutoResetAt === 'number' && Number.isFinite(data.lastAutoResetAt)
    ? data.lastAutoResetAt
    : undefined;

  return {
    version: 2,
    activeRoomId,
    rooms,
    autoResetDays,
    ...(lastAutoResetAt !== undefined ? { lastAutoResetAt } : {}),
  };
}

function mergeRooms(saved: ChatRoom, current: ChatRoom): ChatRoom {
  const messages = orderedMessages([...saved.messages, ...current.messages]);
  const firstAt = messages[0]?.at ?? 0;
  const lastAt = messages.at(-1)?.at ?? 0;
  const positiveCreated = [saved.createdAt, current.createdAt, firstAt].filter((value) => value > 0);
  const createdAt = positiveCreated.length > 0 ? Math.min(...positiveCreated) : 0;
  const updatedAt = Math.max(saved.updatedAt, current.updatedAt, lastAt);
  let title: string;
  if (current.title && current.title !== DEFAULT_ROOM_TITLE && current.updatedAt >= saved.updatedAt) {
    title = current.title;
  } else if (saved.title && saved.title !== DEFAULT_ROOM_TITLE) {
    title = saved.title;
  } else if (current.title && current.title !== DEFAULT_ROOM_TITLE) {
    title = current.title;
  } else {
    title = deriveRoomTitle(messages);
  }
  return { id: saved.id, title, createdAt, updatedAt, messages };
}

/**
 * Merges persisted disk state (`saved`) with early in-memory edits (`current`) during store hydration.
 * Merges rooms by `id` and messages by `id`, preserving the newest `activeRoomId` and `autoResetDays`.
 */
export function mergeAskChatState(saved: AskChatState, current: AskChatState, occupied = nobody): AskChatState {
  const savedHasRealRooms = saved.rooms.some((room) => !isPlaceholderRoom(room));
  const byId = new Map<string, ChatRoom>();

  for (const room of saved.rooms) {
    byId.set(room.id, room);
  }
  for (const room of current.rooms) {
    const existing = byId.get(room.id);
    if (existing) {
      byId.set(room.id, mergeRooms(existing, room));
    } else if (isPlaceholderRoom(room) && savedHasRealRooms) {
      // Avoid resurrecting the untouched initial placeholder room when saved already has real rooms.
      continue;
    } else {
      byId.set(room.id, room);
    }
  }

  const mergedRooms = [...byId.values()];
  if (mergedRooms.length === 0) {
    mergedRooms.push(createEmptyRoom(DEFAULT_ROOM_ID, 0));
  }

  const currentActive = byId.get(current.activeRoomId);
  const savedActive = byId.get(saved.activeRoomId);
  let activeRoomId: string;
  if (currentActive && savedActive) {
    activeRoomId = currentActive.updatedAt >= savedActive.updatedAt ? currentActive.id : savedActive.id;
  } else {
    activeRoomId = currentActive?.id ?? savedActive?.id ?? sortRooms(mergedRooms)[0].id;
  }

  const rooms = trimRooms(mergedRooms, activeRoomId, occupied);
  const finalActiveId = rooms.some((room) => room.id === activeRoomId) ? activeRoomId : rooms[0].id;
  const autoResetDays: AutoResetDays = current.autoResetDays !== 0 ? current.autoResetDays : saved.autoResetDays;
  const maxResetAt = Math.max(saved.lastAutoResetAt ?? 0, current.lastAutoResetAt ?? 0);

  return {
    version: 2,
    activeRoomId: finalActiveId,
    rooms,
    autoResetDays,
    ...(maxResetAt > 0 ? { lastAutoResetAt: maxResetAt } : {}),
  };
}

/** True when `autoResetDays > 0`, the room has messages, and enough time has elapsed since `room.updatedAt`. */
export function shouldAutoResetRoom(room: ChatRoom, autoResetDays: AutoResetDays, nowMs: number): boolean {
  if (autoResetDays <= 0) return false;
  if (room.messages.length === 0) return false;
  if (!Number.isFinite(room.updatedAt) || !Number.isFinite(nowMs)) return false;
  return nowMs - room.updatedAt >= autoResetDays * DAY_MS;
}

export function getRoomByIdFromState(state: AskChatState, roomId: string): ChatRoom | undefined {
  return state.rooms.find((room) => room.id === roomId);
}

export function getActiveRoomFromState(state: AskChatState): ChatRoom {
  return getRoomByIdFromState(state, state.activeRoomId) ?? state.rooms[0] ?? createEmptyRoom(DEFAULT_ROOM_ID, 0);
}

/** Appends messages to a specific room, auto-deriving its title on first user message. */
export function withAppendedMessages(
  state: AskChatState,
  roomId: string,
  messages: readonly ChatMessage[],
  occupied = nobody,
): AskChatState {
  if (messages.length === 0) return state;

  const existing = getRoomByIdFromState(state, roomId);
  let nextRooms: ChatRoom[];

  if (existing) {
    const mergedMessages = appendOrderedMessages(existing.messages, messages);
    const firstAt = mergedMessages[0]?.at ?? existing.createdAt;
    const lastAt = mergedMessages.at(-1)?.at ?? existing.updatedAt;
    const createdAt = existing.createdAt > 0 ? existing.createdAt : firstAt;
    const updatedAt = Math.max(existing.updatedAt, lastAt);
    const shouldRederiveTitle = !existing.title.trim()
      || existing.title === DEFAULT_ROOM_TITLE
      || existing.title === LEGACY_ROOM_TITLE;
    const title = shouldRederiveTitle
      ? deriveRoomTitle(mergedMessages, existing.title || DEFAULT_ROOM_TITLE)
      : existing.title;
    const updatedRoom: ChatRoom = {
      ...existing,
      title,
      createdAt,
      updatedAt,
      messages: mergedMessages,
    };
    nextRooms = state.rooms.map((room) => (room.id === roomId ? updatedRoom : room));
  } else {
    const sorted = orderedMessages(messages);
    const createdRoom: ChatRoom = {
      id: roomId,
      title: deriveRoomTitle(sorted),
      createdAt: sorted[0].at,
      updatedAt: sorted[sorted.length - 1].at,
      messages: sorted,
    };
    nextRooms = [createdRoom, ...state.rooms];
  }

  const rooms = trimRooms(nextRooms, state.activeRoomId, occupied);
  const activeRoomId = rooms.some((room) => room.id === state.activeRoomId) ? state.activeRoomId : rooms[0].id;
  return { ...state, activeRoomId, rooms };
}

/**
 * Starts a new chat room and makes it active.
 * If the currently active room is already empty and not occupied, reuses it instead of spawning duplicate empty rooms.
 */
export function withNewRoom(state: AskChatState, id: string, nowMs: number, occupied = nobody): AskChatState {
  const active = getRoomByIdFromState(state, state.activeRoomId);
  if (active && active.messages.length === 0 && !occupied(active.id)) {
    if (active.title === DEFAULT_ROOM_TITLE) return state;
    const refreshed: ChatRoom = { ...active, title: DEFAULT_ROOM_TITLE, updatedAt: Math.max(active.updatedAt, nowMs) };
    return {
      ...state,
      rooms: sortRooms(state.rooms.map((room) => (room.id === active.id ? refreshed : room))),
    };
  }

  const existingSameId = getRoomByIdFromState(state, id);
  if (existingSameId) {
    return { ...state, activeRoomId: existingSameId.id };
  }

  const created = createEmptyRoom(id, nowMs);
  const rooms = trimRooms([created, ...state.rooms], id, occupied);
  return { ...state, activeRoomId: id, rooms };
}

/** Deletes a room by id; if no rooms remain, creates a fresh fallback room. */
export function withDeletedRoom(state: AskChatState, roomId: string, fallbackId: string, nowMs: number): AskChatState {
  const remaining = sortRooms(state.rooms.filter((room) => room.id !== roomId));
  if (remaining.length === 0) {
    return {
      ...state,
      activeRoomId: fallbackId,
      rooms: [createEmptyRoom(fallbackId, nowMs)],
    };
  }
  const activeRoomId = state.activeRoomId === roomId || !remaining.some((room) => room.id === state.activeRoomId)
    ? remaining[0].id
    : state.activeRoomId;
  return { ...state, activeRoomId, rooms: remaining };
}

/** Clears all messages in a room and resets its title to `'새 대화'`. */
export function withClearedRoom(state: AskChatState, roomId: string, nowMs: number): AskChatState {
  const target = getRoomByIdFromState(state, roomId);
  if (!target) return state;
  const cleared: ChatRoom = {
    ...target,
    title: DEFAULT_ROOM_TITLE,
    createdAt: target.createdAt > 0 ? target.createdAt : nowMs,
    updatedAt: nowMs,
    messages: [],
  };
  const rooms = sortRooms(state.rooms.map((room) => (room.id === roomId ? cleared : room)));
  return { ...state, rooms };
}

/** Switches `activeRoomId` if the target room exists. */
export function withSwitchedRoom(state: AskChatState, roomId: string): AskChatState {
  if (state.activeRoomId === roomId) return state;
  if (!getRoomByIdFromState(state, roomId)) return state;
  return { ...state, activeRoomId: roomId };
}

/** Updates the periodic auto-reset interval. */
export function withAutoResetDays(state: AskChatState, days: AutoResetDays): AskChatState {
  if (state.autoResetDays === days) return state;
  return { ...state, autoResetDays: days };
}

/** Applies periodic auto-reset to the active room when due, preserving the old room in history. */
export function withAutoResetApplied(
  state: AskChatState,
  newRoomId: string,
  nowMs: number,
  occupied = nobody,
): { state: AskChatState; didReset: boolean } {
  const active = getActiveRoomFromState(state);
  if (!shouldAutoResetRoom(active, state.autoResetDays, nowMs)) {
    return { state, didReset: false };
  }
  const next = withNewRoom(state, newRoomId, nowMs, occupied);
  return {
    state: { ...next, lastAutoResetAt: nowMs },
    didReset: true,
  };
}
