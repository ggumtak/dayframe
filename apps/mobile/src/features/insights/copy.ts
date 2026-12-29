/** Words of 하루의 다짐, 오늘의 한 줄, 이번 주의 말 and 깨달음 적기. */
export const words = '마음에 남은 말';
export const wordsHint = '곁에 두고 싶은 한 문장을 적어요';
export const extraLabel = { moment: '그때 나는', meaning: '내 말로 풀면' };
export const extraHint = { moment: '어디서 뭘 하고 있었는지, 왜 와닿았는지 적어요', meaning: '나에게 어떤 뜻인지 편하게 적어요' };
export const optional = '없어도 돼요';
export const addExtras = '그때의 나도 적기';

export const captureTitle = '깨달음 적기';
export const videoLinked = '유튜브 영상 연결됨';
export const linked = '웹 링크 연결됨';
export const unlink = '링크 연결 해제';
export const sharesUnread = '공유한 글을 잠시 못 가져왔어요. 그대로 남아 있어 다시 열면 넣어 둘게요.';
export const resumed = '적던 글을 다시 불러왔어요.';
export const startOver = '새로 적기';
export const startedOver = '적던 내용을 지웠어요.';
export const tooLong = (length: number, max: number) => `${length}/${max}자 · 줄이면 저장할 수 있어요`;
export const captured = '깨달음을 남겼어요.';

/** Over 다시 시도, where a box waits for writing left unsaved. */
export const unread = '쓰다 둔 글을 아직 못 불러왔지만, 지워지지 않고 그대로 있어요.';
/** Over writing left unsaved that no box can take back. */
export const lost = '저장되지 않은 예전 글이에요. 원래 칸엔 못 넣지만 아래에서 선택해 복사할 수 있어요.';
export const dropLost = '지우기';
export const lostDropped = '글을 지웠어요.';

export const suggest = '이런 말은 어때요?';
/** Offered only where no 다짐 is chosen. Never written over anything. */
export const suggestion = '친절하고 담백하게. 내 몫은 거기까지.';
export const none = '아직 하루의 다짐이 없어요.';
export const choose = '다짐 정하기';

export const eveningTitle = '오늘의 한 줄';
export const eveningAsk = '오늘, 이 말이 필요했던 순간은?';
export const pastAsk = '그날, 이 말이 필요했던 순간은?';
export const situationHint = '마음이 급해졌을';
export const when = '때,';
export const lead = { kept: '나는', missed: '다음엔' };
export const actionHint = { kept: '잠깐 멈추고 숨을 골랐다', missed: '잠깐 멈추고 숨 고르기' };
export const switchTo = { missed: '마음처럼 안 됐다면, 다음엔 어떻게 할지 적기', kept: '내가 한 일 적기로 돌아가기' };
export const situationLabel = '필요했던 순간';
export const actionLabel = { kept: '내가 한 일', missed: '다음에 할 일' };
export const writeDown = '적어 두기';
export const mayClose = '없으면 그냥 닫아도 돼요.';
/** After its date. */
export const leftUnsaved = '적던 한 줄이 남아 있어요.';
export const sameDay = '이날 쓴 다른 한 줄';
export const written = '오늘의 한 줄을 남겼어요.';
export const cleared = '한 줄을 지웠어요.';

export const sundayTitle = '이번 주의 말';
export const recall = '한 주 동안 들고 다닌 말, 속으로 떠올려 보세요.';
export const recalled = '떠올렸어요';
export const weekLines = '이번 주에 적은 한 줄';
export const noLines = '이번 주는 적은 한 줄이 없어요. 그런 주도 있어요.';
export const keep = '한 주 더';
export const change = '다른 다짐으로';
export const changedElsewhere = '다른 기기에서 다짐이 바뀌어 ‘한 주 더’는 반영되지 않았어요.';
export const keptOn = '이 문장으로 한 주 더 이어가요.';

export const yesterday = '어제';
export const openEvening = '오늘의 한 줄 적기';
export const editEvening = '오늘의 한 줄 고치기';
export const openSunday = '이번 주의 말 돌아보기';
export const allLines = '적어 둔 한 줄';
