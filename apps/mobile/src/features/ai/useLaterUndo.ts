import { useCallback, useEffect, useMemo, useState } from 'react';

import { claimedAccountId } from '@/data/client';
import type { Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';

import { appendChatToRoom, getRoomById } from './askChat';
import { outcomeMessage } from './askChatModel';
import { type AppliedItem, type AppliedPlace, appliedPlaces, laterUndo, type LaterUndo, runLaterUndo } from './laterUndo';
import { laterUndoCopy } from './laterUndoCopy';
import { createUndoHolder } from './undoHolder';
import { refreshForUndo } from './undoRefresh';
import { readWorld } from './undoWorld';
import { undoFailed } from './writingCopy';

export interface AppliedChange { roomId: string; messageId: string; places: AppliedPlace[]; undo: LaterUndo | null; toast: string; actions: AppliedItem['action'][] }

/** Undoes the change and says so in its chat. Returns why nothing was tried, when it may be tried again. */
async function undoChange(owner: string, { undo, roomId, actions }: AppliedChange, inChat: boolean): Promise<string | null> {
  if (!undo || claimedAccountId() !== owner) return null;
  const wait = await refreshForUndo(undo);
  if (wait) return wait;
  const world = await readWorld(owner);
  if (!world) return null;
  const { undone, left, failed } = await runLaterUndo(world, undo);
  const lines = (items: AppliedItem[]) => items.map((item) => item.line).join('\n');
  const text = [
    undone.length ? laterUndoCopy.undone + '\n' + lines(undone) : '',
    left.length ? (undone.length || failed.length ? laterUndoCopy.left : laterUndoCopy.allLeft) + '\n' + lines(left) : '',
  ].filter(Boolean).join('\n\n');
  if (text) appendChatToRoom(roomId, outcomeMessage(actions, text, undone.length ? 'undone' : undefined));
  if (failed.length || (left.length && !inChat)) showToast(undoFailed, { tone: 'error' });
  return null;
}

/** The chat is gone, and its row with it: the usual toast offers the undo for the usual time. */
function offerInToast(owner: string, change: AppliedChange, reason?: string) {
  if (claimedAccountId() !== owner) return;
  showToast(reason ?? change.toast, {
    ...(reason ? { tone: 'error' as const } : {}), actionLabel: '실행 취소',
    onAction: () => void undoChange(owner, change, false).then(
      (wait) => { if (wait) offerInToast(owner, change, wait); },
      () => showToast(undoFailed, { tone: 'error' }),
    ),
  });
}

/** The newest change made in this chat. In memory only: it is gone with the screen, never offered on another day. */
export function useLaterUndo(owner: string | undefined) {
  const [change, setChange] = useState<AppliedChange | null>(null);
  const [busy, setBusy] = useState(false);
  const holder = useMemo(() => createUndoHolder<AppliedChange>({
    show: setChange, busy: setBusy, failed: undoFailed, say: (message) => showToast(message, { tone: 'error' }),
    attempt: (current) => (owner ? undoChange(owner, current, true) : Promise.resolve(null)),
    offer: (current, reason) => { if (owner) offerInToast(owner, current, reason); },
  }), [owner]);
  useEffect(() => {
    holder.enter();
    return holder.leave;
  }, [holder]);

  /** Remembers what the last message of the room did; true when its undo is shown there and no toast has to offer it. */
  const keep = useCallback((roomId: string, items: readonly AppliedItem[], { undoable, before, toast, inFront }: {
    undoable: boolean; before: ReadonlyMap<string, Task>; toast: string; inFront: () => boolean;
  }) => holder.keep(async () => {
    const messageId = getRoomById(roomId)?.messages.at(-1)?.id;
    const world = owner && messageId ? await readWorld(owner) : null;
    return world && messageId
      ? { roomId, messageId, undo: undoable ? laterUndo(world, items, before) : null, places: appliedPlaces(world, items), toast, actions: items.map(item => item.action) } : null;
  }, inFront), [owner, holder]);

  return useMemo(() => ({ change, busy, keep, run: holder.run }), [change, busy, keep, holder]);
}
