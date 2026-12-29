import type { VoiceNote } from './voice';

export const voiceCopy = {
  start: '말로 쓰기',
  stop: '듣기 멈추기',
  starting: '준비하고 있어요',
  listening: '듣고 있어요',
  finishing: '글로 옮기고 있어요',
  placed: '말한 내용을 넣었어요.',
  undo: '되돌리기',
  copy: '복사',
  copied: '복사했어요.',
  settings: '설정 열기',
  download: '내려받기',
  left: '말한 내용을 넣기 전에 화면이 닫혔어요.',
  notice: {
    title: '말로 쓰기 전에 알려 드려요',
    body: '구글이나 삼성 같은 휴대폰 음성 기능으로 말을 글로 바꿔서, 목소리가 그 회사로 넘어갈 수 있어요. 이 앱은 목소리도 녹음도 남기지 않아요.',
    ok: '확인하고 말하기',
    cancel: '하지 않기',
    download: '휴대폰 안에서만 쓰게 한국어 내려받기',
  },
};

export const voiceNotes: Record<VoiceNote, string> = {
  nothing: '말소리가 들리지 않았어요.',
  quiet: '잠시 조용해서 멈췄어요. 말한 내용은 넣었어요.',
  call: '전화가 와서 멈췄어요.',
  network: '인터넷이 잘 안 돼서 못 적었어요. 연결이 나아지면 다시 해 보세요.',
  busy: '마이크가 사용 중이에요. 잠시 뒤 다시 해 보세요.',
  microphone: '마이크를 켜지 못했어요.',
  other: '갑자기 멈췄어요. 다시 눌러 이어서 해 보세요.',
  none: '이 휴대폰에는 말을 글로 바꾸는 기능이 없어요.',
  noKorean: '이 휴대폰은 한국어를 글로 바꿀 수 없어요.',
  noKoreanYet: '이 휴대폰에 한국어가 아직 없어요. 내려받으면 쓸 수 있어요.',
  downloading: '휴대폰에 한국어 내려받기를 요청했어요. 끝나면 마이크를 다시 눌러 보세요.',
  denied: '마이크 권한이 없어요. 다음에 누르면 다시 물어볼게요.',
  blocked: '휴대폰 설정에서 이 앱의 마이크 권한이 꺼져 있어요.',
  full: '칸이 꽉 차서 남은 말은 못 넣었어요.',
};
