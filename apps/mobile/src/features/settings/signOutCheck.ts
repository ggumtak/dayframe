/** What a sign-out would erase for good: writes and widget adds not sent, and lines the server refused. */
export type Left = { waiting: number; rejected: number; /** The widget adds could not be read, so none is not certain. */ unreadable: boolean };
export const NOTHING_LEFT: Left = { waiting: 0, rejected: 0, unreadable: false };

/** More is left than what was agreed to lose, such as a widget add typed while the question was open. */
export const exceeds = (left: Left, agreed: Left) =>
  left.waiting > agreed.waiting || left.rejected > agreed.rejected || (left.unreadable && !agreed.unreadable);

export const unsentCopy = {
  title: ({ waiting, rejected }: Left) => (waiting ? `바뀐 내용 ${waiting + rejected}개를 보내지 못했어요`
    : rejected ? `빠른 추가 할 일 ${rejected}개는 고쳐야 저장돼요` : '보낼 위젯 할 일이 있는지 확인하지 못했어요'),
  message: ({ waiting, rejected, unreadable }: Left) => [
    waiting ? '지금 로그아웃하면 이 내용은 영영 사라져요. 인터넷 연결을 확인하고 잠시 뒤에 다시 시도해 주세요.' : null,
    rejected ? waiting ? '일부 할 일은 그대로 저장할 수 없어 빠른 추가에서 고쳐야 하고, 로그아웃하면 사라져요.'
      : '지금 로그아웃하면 이 할 일은 영영 사라져요. 빠른 추가를 열면 다시 보이니 내용을 고쳐 주세요.' : null,
    unreadable ? '보내지 못한 할 일이 있다면 지금 로그아웃할 때 사라질 수 있어요. 잠시 뒤에 다시 시도하면 확인될 수도 있어요.' : null,
  ].filter(Boolean).join('\n'),
  confirm: '그래도 로그아웃',
  stayed: '화면을 나가서 로그아웃이 취소됐어요',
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

/** Sends what is waiting for at most `ms`, then says what is left, or null when signing out loses nothing. */
export async function leftAtSignOut(ms: number, { online, sendWrites, sendAdds, adds, rejected }: {
  online: boolean;
  sendWrites: (ms: number) => Promise<number>;
  sendAdds: () => Promise<void>;
  /** Rejects when it cannot tell. */
  adds: () => Promise<number>;
  rejected: () => number;
}): Promise<Left | null> {
  const [writes] = await Promise.all([
    sendWrites(ms),
    // A send already under way may have read the queue before the newest add, so the second call is the one that has it.
    online ? withTimeout(sendAdds().catch(() => {}).then(sendAdds).catch(() => {}), ms) : undefined,
  ]);
  const own = await adds().catch(() => null);
  // Read last: a write answered during the wait can have become a rejected line.
  const left = { waiting: writes + (own ?? 0), rejected: rejected(), unreadable: own === null };
  return left.waiting || left.rejected || left.unreadable ? left : null;
}
