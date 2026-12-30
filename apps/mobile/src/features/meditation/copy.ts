import { fadeMinutes, type Meditation } from '../../../../../packages/shared/meditation.ts';

export const soundNames = { amb_rain: '빗소리', amb_waves: '파도 소리', amb_drone: '은은한 울림', bgm_dawn: '시냇물 소리' };
/** Where each recording comes from. The bowl's licence (CC BY 4.0) asks for the author, both links and a word on what was changed. */
export const credits = [
  { sound: 'amb_rain', by: 'Rain_Loop · Snoopy20111 · CC0', url: 'https://freesound.org/people/Snoopy20111/sounds/399072/' },
  { sound: 'amb_waves', by: 'Calm ocean waves · SamsterBirdies · CC0', url: 'https://freesound.org/people/SamsterBirdies/sounds/578524/' },
  { sound: 'amb_drone', by: 'Quartz crystal singing bowl · juskiddink', url: 'https://freesound.org/people/juskiddink/sounds/129219/',
    licence: 'CC BY 4.0', terms: 'https://creativecommons.org/licenses/by/4.0/' },
  { sound: 'bgm_dawn', by: 'Brook, Stream, flowing water · TRP · CC0', url: 'https://freesound.org/people/TRP/sounds/567730/' },
] as const;
export const copy = {
  title: '명상', start: '명상 시작', playing: '명상 중', pause: '일시정지', resume: '이어하기', time: '시간 설정',
  sounds: '소리', sound: '배경 소리', bell: '종소리', target: '할 일·습관', none: '정하지 않음', unbind: '연결 안 함',
  mine: '내 음악', import: '파일 가져오기', track: '이 음악', rename: '이름 바꾸기', remove: '삭제', listen: '미리 듣기',
  privacy: '가져온 음악은 이 기기에만 저장돼요. 동기화되거나 백업되지 않아요.',
  limits: '곡마다 앞부분 40분까지만 가져오고, 모두 30곡까지 넣어 둘 수 있어요.',
  trimmed: '40분이 넘는 곡이라 앞부분 40분만 가져왔어요.',
  tooLong: '너무 길고 줄일 수 없는 형식이라 가져오지 못했어요. 더 짧은 파일이나 MP3 파일을 사용해 주세요.',
  full: '이 곡을 넣기엔 음악 저장 공간이 부족해요. 다른 곡을 삭제하면 자리가 생겨요.',
  dnd: '방해 금지 설정은 바꾸지 않아요.', volume: '배경 소리 크기', bellVolume: '종소리 크기',
  interval: '중간 종소리', final: '마무리 종소리', bellPreview: '종소리 미리 듣기',
  endNote: '마무리 종은 끝나기 직전에 울려요.', intervalNote: '설정한 시간으로는 중간 종이 울리지 않아요.',
  bind: '할 일·습관 연결', effect: '끝나면 연결한 항목을 자동으로 완료해요.',
  once: '명상마다 1회씩 기록해요.', again: '다시 골라 주세요.', later: '다음 일정', done: '오늘 완료',
  only: '집중 시간만 기록', both: '연결 항목도 완료', short: '1분 미만은 기록되지 않아요.',
  cancel: '취소', close: '닫기', back: '뒤로', complete: '명상 마치기',
  cancelTitle: '명상 취소', discard: '지금까지 명상한 시간은 기록되지 않아요.', discardAct: '기록 없이 취소', keep: '계속 명상', endShort: '기록 없이 마치기',
  extend: '+5분',
  pending: '저장 대기 중', offline: '인터넷에 연결되면 자동으로 기록할게요.', interrupted: '명상이 중간에 멈춰 기록하지 못했어요.',
  changed: '연결한 항목의 일정이 바뀌어 집중 시간만 기록했어요.', conflict: '다른 기기에서 바꾼 설정으로 맞췄어요.',
  error: '명상을 시작하거나 설정을 바꿀 수 없어요. 다시 시도해 주세요.', invalid: '재생할 수 없는 오디오 파일이에요.',
  missing: '이 기기에 없는 음악이에요. 다시 가져오거나 빗소리를 선택해 주세요.',
  unsupported: '명상 소리는 3.7.0 업데이트 후 들을 수 있어요.', web: '안드로이드 앱에서 사용할 수 있어요.',
  busy: '진행 중인 명상을 먼저 끝내 주세요.', notice: '알림이 꺼져 있어요. 집중 탭에서 멈추거나 끝낼 수 있어요.',
  route: '스피커로 소리가 날 수 있어요. 이어갈까요?',
  repeat: '이번 일정도 완료할까요?', overdue: '지난 일정도 완료할까요?', review: '기록을 확인해 주세요.', check: '확인',
  bedRequired: '배경 소리 크기가 0이에요. 높여야 시작할 수 있어요.', next: '다음 명상부터 적용돼요.',
  inputDuration: '1~180분', inputInterval: '0~60분',
  habitOffline: '인터넷에 연결되지 않아 습관 기록을 확인할 수 없어요. 이번에는 연결한 습관이 완료되지 않아요.',
  otherDevice: '다른 기기에서 타이머가 진행 중이라 명상이 중단됐어요.',
  rescued: {
    habit: '끊긴 명상은 저장했고, 습관은 체크하지 않았어요.', task: '끊긴 명상은 저장했고, 할 일은 완료하지 않았어요.',
    none: '명상이 중간에 끊겨 그때까지의 시간은 저장했어요.',
  },
  credit: '음원 출처', creditNote: 'Freesound.org 음원을 잘라 처음과 끝을 이어 붙이고 소리 크기를 조절했어요.',
  fade: '소리 작아지는 때', fadeOff: '끝까지 이어짐', silent: '이제 소리 없이 명상 중이에요.', inputFade: '1~180분',
  fadeLate: '작아지는 때보다 명상이 짧아서 이번에는 끝까지 소리가 이어져요.',
  fadeNote: '배경 소리가 ' + fadeMinutes + '분 동안 천천히 작아지고, 그 뒤에는 종소리만 울려요.',
  fadeOnly: '배경 소리가 ' + fadeMinutes + '분 동안 천천히 작아져요.',
  break: '휴식을 끝내고 명상으로 바꿀까요?', hold: '불러오는 중', direct: '직접 입력', off: '없음', saved: '저장',
};
export const fadeAfter = (minutes: number) => minutes ? minutes + '분 뒤 작아짐' : copy.fadeOff;
/** Why the linked item cannot simply be completed. Without internet, choosing it again would not help. */
export const targetReason = (t: { name?: string; detail?: string; overdue?: boolean; repeat?: boolean }) => [t.name && t.name + ' ·', t.detail,
  t.overdue ? copy.overdue : t.repeat ? copy.repeat : t.detail === copy.habitOffline ? undefined : copy.again].filter(Boolean).join(' ');
/** Why a file was not added. Nothing to say when the owner stopped it. */
export const importError = (code?: string) => code === 'E_CANCELLED' || code === 'E_PICK' ? undefined
  : code === 'E_LONG' ? copy.tooLong : code === 'E_FULL' ? copy.full : copy.invalid;
/** The middle bells of one session. The last minute belongs to the closing bell. */
export function bellTimes(interval: number, total: number) {
  const count = interval > 0 ? Math.ceil(total / interval) - 1 : 0;
  if (count < 1) return;
  const times = Array.from({ length: Math.min(count, 4) }, (_, i) => (i + 1) * interval).join(', ');
  return times + (count > 4 ? '…' : '') + '분에 중간 종소리가 ' + count + '번 울려요';
}
/** The usual minutes of a choice, with another value that stands or was left just now in its place among them. */
export function minuteChoices(usual: readonly number[], other: number) {
  if (!other || usual.includes(other)) return usual;
  const minutes = [...usual.filter(Boolean), other].sort((a, b) => a - b);
  return !usual.includes(0) ? minutes : usual[0] ? [...minutes, 0] : [0, ...minutes];
}
/** 소리 on the page: the sound, and the bells that will ring with it in a session of `total` minutes. */
export function soundLine(name: string, interval: number, s: Meditation, total = s.durationMinutes, bellVolume = s.bellVolume) {
  const bell = !bellVolume ? '' : bellTimes(interval, total) ? interval + '분마다 종' : s.endBell ? '마무리 종' : '';
  return bell ? name + ' · ' + bell : name;
}
export function bells(s: Meditation) {
  return s.intervalBellMinutes ? s.intervalBellMinutes + '분마다' + (s.endBell ? ' · 마무리 종' : '')
    : s.endBell ? '마무리 종만' : '종소리 없음';
}
