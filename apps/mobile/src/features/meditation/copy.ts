import type { Meditation } from './state';

export const soundNames = { amb_rain: '빗소리', amb_waves: '파도 소리', amb_drone: '깊은 울림', bgm_dawn: '새벽 안개' };
export const copy = {
  title: '명상', start: '명상 시작', playing: '명상 중', pause: '일시정지', resume: '이어하기', time: '시간 설정',
  sound: '배경 소리', bell: '종소리', target: '자동 기록', none: '설정 안 함', unbind: '연결 안 함',
  mine: '내 음악', import: '파일 가져오기', rename: '이름 바꾸기', remove: '삭제', listen: '미리 듣기',
  privacy: '가져온 음악은 이 기기에만 저장돼요. 동기화되거나 백업되지 않아요.',
  limits: '100MB 이하 오디오 파일만 가져올 수 있어요. 최대 30곡, 총 1GB까지 저장할 수 있어요.',
  dnd: '명상은 방해 금지 설정을 바꾸지 않아요.', volume: '배경 소리 크기', bellVolume: '종소리 크기',
  interval: '중간 종소리', final: '끝날 때 종소리', bellPreview: '종소리 미리 듣기',
  endNote: '종료 종은 명상이 끝나기 직전에 울려요.', intervalNote: '설정한 시간 안에 중간 종이 울리지 않아요.',
  bind: '명상 완료 시 자동 기록', effect: '명상이 끝나면 선택한 항목을 자동으로 완료해요.',
  once: '명상 한 번에 1회씩 기록해요.', again: '다시 골라 주세요.', later: '다음 일정', done: '오늘 완료',
  only: '집중 시간만 기록', both: '선택한 항목도 완료', short: '1분 미만은 기록되지 않아요.',
  cancel: '취소', discard: '명상을 취소하고 기록을 버릴까요?', complete: '완료', extend: '+5분',
  pending: '저장 대기 중', offline: '연결되면 자동으로 기록할게요.', interrupted: '명상이 중단됐어요.',
  changed: '일정이 바뀌어 집중 시간만 기록했어요.', conflict: '다른 기기에서 변경한 설정을 적용했어요.',
  error: '명상을 시작하거나 변경할 수 없어요. 다시 시도해 주세요.', invalid: '재생할 수 없는 오디오 파일이에요.',
  missing: '이 기기에 없는 음악이에요. 다시 가져오거나 빗소리를 선택해 주세요.',
  unsupported: '명상 오디오 재생은 3.7.0 업데이트 후 사용할 수 있어요.', web: '안드로이드 앱에서 사용할 수 있어요.',
  busy: '진행 중인 명상을 먼저 종료해 주세요.', notice: '알림이 꺼져 있어요. 집중 탭에서 명상을 조절해 주세요.',
  route: '이어폰 연결이 끊겼어요. 스피커로 소리가 날 수 있어요. 이어갈까요?',
  repeat: '이번 일정도 완료할까요?', overdue: '지난 일정도 완료할까요?', review: '기록을 확인해 주세요.', check: '확인',
  bedRequired: '배경 소리 크기를 높여 주세요.', next: '다음 명상부터 적용돼요.',
  break: '휴식을 끝내고 명상으로 전환할까요?', hold: '불러오는 중', direct: '직접', saved: '저장',
};
export function bells(s: Meditation) {
  return s.intervalBellMinutes ? s.intervalBellMinutes + '분마다' + (s.endBell ? ' · 종료 종' : '')
    : s.endBell ? '종료 종만' : '종소리 없음';
}
