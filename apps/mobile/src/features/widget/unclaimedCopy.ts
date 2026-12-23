export const unclaimedCopy = {
  left: (count: number) => `위젯에 적은 할 일 ${count}개가 추가되지 않았어요.`,
  open: '확인하기',
  title: '이 계정에 추가할까요?',
  message: (count: number, email: string | null) => [email, `위젯에 적었지만 추가되지 않은 할 일 ${count}개예요.`]
    .filter(Boolean).join('\n'),
  add: '추가하기', discard: '지우기', undo: '실행 취소',
  discarded: '추가되지 않은 할 일을 지웠어요.',
  later: '인터넷에 연결되면 추가할게요.',
  failed: '기기에 저장하지 못했어요. 저장 공간을 확인해 주세요.',
  /** On the quick add widget, one short line. */
  saved: '저장했어요. 앱에서 추가해 주세요.',
};
