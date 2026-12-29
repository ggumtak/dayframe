import { uuid } from '@/lib/ids';
import { createLocalStore } from '@/lib/localStore';
import { askChatKey } from '@/features/sync/records';

import {
  type AskChatState,
  askChatStateEquals,
  AUTO_RESET_OPTIONS,
  type AutoResetDays,
  type ChatMessage,
  type ChatMessageStatus,
  type ChatRoom,
  createInitialAskChatState,
  DEFAULT_ROOM_ID,
  DEFAULT_ROOM_TITLE,
  getActiveRoomFromState,
  getRoomByIdFromState,
  MAX_MESSAGES_PER_ROOM,
  MAX_ROOMS,
  mergeAskChatState,
  parseAskChatState,
  withAppendedMessages,
  withAutoResetApplied,
  withAutoResetDays,
  withClearedRoom,
  withDeletedRoom,
  withNewRoom,
  withSwitchedRoom,
} from './askChatModel';
import { clearAskRoomRuntime, isAskRoomBusy, isAskRoomOccupied, registerAskRoomSwitcher } from './askRuntime';

export type { AskChatState, AutoResetDays, ChatMessage, ChatMessageStatus, ChatRoom };
export { AUTO_RESET_OPTIONS, DEFAULT_ROOM_ID, DEFAULT_ROOM_TITLE, MAX_MESSAGES_PER_ROOM, MAX_ROOMS };

export type NewChatMessage = Pick<ChatMessage, 'role' | 'text' | 'status' | 'localOnly'>;

export const askChat = createLocalStore<AskChatState>({
  key: askChatKey,
  initial: createInitialAskChatState(0),
  accountScoped: true,
  parse: (raw) => parseAskChatState(raw, isAskRoomOccupied),
  equals: askChatStateEquals,
  mergeOnHydrate: (saved, current) => mergeAskChatState(saved, current, isAskRoomOccupied),
});

export function getActiveRoom(state: AskChatState = askChat.get()): ChatRoom {
  return getActiveRoomFromState(state);
}

export function getRoomById(roomId: string, state: AskChatState = askChat.get()): ChatRoom | undefined {
  return getRoomByIdFromState(state, roomId);
}

function stampMessages(room: ChatRoom | undefined, messages: readonly NewChatMessage[]): ChatMessage[] {
  const lastAt = room?.messages.at(-1)?.at ?? 0;
  const baseAt = Math.max(Date.now(), lastAt + 1);
  return messages.map((message, index) => ({
    id: uuid(),
    at: baseAt + index,
    role: message.role,
    text: message.text,
    // Always said, so that it is told from the turns of older versions.
    localOnly: !!message.localOnly,
    ...(message.status ? { status: message.status } : {}),
  }));
}

/** Appends messages to a specific room (safe for background completion after switching rooms). */
export function appendChatToRoom(roomId: string, ...messages: NewChatMessage[]): void {
  if (messages.length === 0) return;
  askChat.set((previous) => {
    const stamped = stampMessages(getRoomByIdFromState(previous, roomId), messages);
    return withAppendedMessages(previous, roomId, stamped, isAskRoomOccupied);
  });
}

/** Appends messages to the currently active room. */
export function appendChat(...messages: NewChatMessage[]): void {
  if (messages.length === 0) return;
  askChat.set((previous) => {
    const active = getActiveRoomFromState(previous);
    const stamped = stampMessages(active, messages);
    return withAppendedMessages(previous, active.id, stamped, isAskRoomOccupied);
  });
}

/** Starts a new chat room (or reuses the active room if it is already empty and not occupied) and returns it. */
export function createChatRoom(): ChatRoom {
  const id = uuid();
  const nowMs = Date.now();
  askChat.set((previous) => withNewRoom(previous, id, nowMs, isAskRoomOccupied));
  return getActiveRoom();
}

/** Switches the active room to `roomId` when it exists. */
export function switchChatRoom(roomId: string): void {
  askChat.set((previous) => withSwitchedRoom(previous, roomId));
}

/** Deletes a room and clears any transient background runtime state associated with it. */
export function deleteChatRoom(roomId: string): void {
  clearAskRoomRuntime(roomId);
  const fallbackId = uuid();
  const nowMs = Date.now();
  askChat.set((previous) => withDeletedRoom(previous, roomId, fallbackId, nowMs));
}

/** Clears all messages inside `roomId` (defaults to the active room) and resets its runtime state. */
export function clearChatRoom(roomId?: string): void {
  const targetId = roomId ?? getActiveRoom().id;
  clearAskRoomRuntime(targetId);
  const nowMs = Date.now();
  askChat.set((previous) => withClearedRoom(previous, targetId, nowMs));
}

/** Updates the periodic auto-reset interval (`0 | 1 | 7 | 30` days). */
export function setAutoResetDays(days: AutoResetDays): void {
  askChat.set((previous) => withAutoResetDays(previous, days));
}

/**
 * Starts a fresh room when the active room exceeded `autoResetDays` and has no active/pending background request,
 * nor one that waits there without an answer.
 * Returns `true` if a new room was created.
 */
export function checkAndApplyAutoReset(nowMs = Date.now()): boolean {
  const current = askChat.get();
  const active = getActiveRoomFromState(current);
  if (isAskRoomBusy(active.id) || isAskRoomOccupied(active.id)) return false;

  let didReset = false;
  const newRoomId = uuid();
  askChat.set((previous) => {
    const activeNow = getActiveRoomFromState(previous);
    if (isAskRoomBusy(activeNow.id)) return previous;
    const outcome = withAutoResetApplied(previous, newRoomId, nowMs, isAskRoomOccupied);
    didReset = outcome.didReset;
    return outcome.state;
  });
  return didReset;
}

registerAskRoomSwitcher(switchChatRoom);
