import { endUndo } from '../../lib/toast.ts';

/** The ids of what a sign-out would erase for good: writes and widget adds not sent, and lines the server refused. */
export type Left = { waiting: string[]; rejected: string[]; /** The widget adds could not be read, so none is not certain. */ unreadable: boolean };
export const NOTHING_LEFT: Left = { waiting: [], rejected: [], unreadable: false };

/** Something is left that was not agreed to lose, such as a widget add typed while the question was open. */
export const exceeds = (left: Left, agreed: Left) => left.waiting.some((id) => !agreed.waiting.includes(id))
  || left.rejected.some((id) => !agreed.rejected.includes(id)) || (left.unreadable && !agreed.unreadable);

export const unsentCopy = {
  title: ({ waiting, rejected }: Left) => (waiting.length ? `바뀐 내용 ${waiting.length + rejected.length}개를 아직 동기화하지 못했어요`
    : rejected.length ? `빠른 추가 할 일 ${rejected.length}개는 고쳐야 저장돼요` : '위젯 할 일이 동기화됐는지 확인하지 못했어요'),
  message: ({ waiting, rejected, unreadable }: Left) => [
    waiting.length ? '지금 로그아웃하면 이 내용은 영영 사라져요. 인터넷 연결을 확인하고 잠시 뒤에 다시 시도해 주세요.' : null,
    rejected.length ? waiting.length ? '일부 할 일은 그대로 저장할 수 없어 빠른 추가에서 고쳐야 하고, 로그아웃하면 사라져요.'
      : '지금 로그아웃하면 이 할 일은 영영 사라져요. 빠른 추가를 열면 다시 보이니 내용을 고쳐 주세요.' : null,
    unreadable ? '동기화되지 않은 할 일이 있다면 지금 로그아웃할 때 사라질 수 있어요. 잠시 뒤에 다시 시도하면 확인될 수도 있어요.' : null,
  ].filter(Boolean).join('\n'),
  confirm: '그래도 로그아웃',
  stayed: '화면을 나가서 로그아웃이 취소됐어요.',
};

export async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<{ timedOut: false; value: T } | { timedOut: true }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise.then((value) => ({ timedOut: false as const, value })),
      new Promise<{ timedOut: true }>((resolve) => {
        timer = setTimeout(() => resolve({ timedOut: true }), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Sends what is waiting for at most `ms`, then says what is left, or null when signing out loses nothing. A delete
 * still behind its undo is not a write yet, so the undo ends first: it is then sent, and counted, like the others.
 */
export async function leftAtSignOut(ms: number, { online, sendWrites, sendAdds, adds, lateDone, rejected }: {
  online: boolean;
  sendWrites: (ms: number) => Promise<string[]>;
  sendAdds: () => Promise<void>;
  /** Rejects when it cannot tell. */
  adds: () => Promise<string[]>;
  /** Tasks finished from the focus timer that wait for the list of tasks. Rejects when it cannot tell. */
  lateDone: () => Promise<string[]>;
  rejected: () => string[];
}): Promise<Left | null> {
  endUndo();
  const [writes] = await Promise.all([
    sendWrites(ms),
    // A send already under way may have read the queue before the newest add, so the second call is the one that has it.
    online ? withTimeout(sendAdds().catch(() => {}).then(sendAdds).catch(() => {}), ms) : undefined,
  ]);
  const own = await Promise.all([adds(), lateDone()]).then((lists) => lists.flat(), () => null);
  // Read last: a write answered during the wait can have become a rejected line.
  const left = { waiting: [...writes, ...(own ?? [])], rejected: rejected(), unreadable: own === null };
  return left.waiting.length || left.rejected.length || left.unreadable ? left : null;
}
