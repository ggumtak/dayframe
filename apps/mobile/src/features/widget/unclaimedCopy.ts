export const unclaimedCopy = {
  left: (count: number) => `위젯에 적은 할 일 ${count}개가 추가되지 않았어요.`,
  open: '확인',
  title: '이 계정에 추가할까요?',
  message: (count: number, email: string | null) => [email, `위젯에 적었지만 추가되지 않은 할 일이 ${count}개 있어요.`]
    .filter(Boolean).join('\n'),
  add: '추가', discard: '삭제', undo: '실행 취소',
  discarded: '추가되지 않은 할 일을 삭제했어요.',
  later: '인터넷에 연결되면 추가할게요.',
  failed: '기기에 저장하지 못했어요. 저장 공간을 확인해 주세요.',
  /** On the quick add widget, one short line. */
  saved: '앱 로그인 전까지 기기에 보관해요.',
};
