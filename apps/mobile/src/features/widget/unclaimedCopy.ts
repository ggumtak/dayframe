export const unclaimedCopy = {
  left: (count: number) => `위젯에서 적은 할 일 ${count}개가 남아 있어요.`,
  open: '확인',
  title: '이 계정에 추가할까요?',
  message: (count: number, email: string | null) => [email, `위젯에서 적었지만 추가되지 않은 할 일 ${count}개예요.`]
    .filter(Boolean).join('\n'),
  add: '추가', discard: '지우기', undo: '실행 취소',
  discarded: '추가하지 못한 항목을 지웠어요.',
  later: '연결되면 추가합니다',
  failed: '기기에 저장하지 못했어요. 저장 공간을 확인해 주세요.',
};
