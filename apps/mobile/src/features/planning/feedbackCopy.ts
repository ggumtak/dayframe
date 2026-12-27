export const title = '일정 돌아보기';
export const todayTitle = '오늘 돌아보기';
export const hint = '오늘 일정은 어땠나요? 한 줄로 남겨 보세요.';
export const pastHint = '그날 일정은 어땠나요? 한 줄로 남겨 보세요.';
export const shortHint = (past?: boolean) => past ? '그날 일정은 어땠나요?' : '오늘 일정은 어땠나요?';
export const done = '완료';
export const show = (n: number) => '다른 기록 ' + n + '개 보기';
export const hide = '다른 기록 접기';
export const restore = '이 내용으로 바꾸기';
export const discard = '삭제';
export const aiLabel = '일정 돌아보기';
export const aiTitle = (date: string, text: string, before: string) =>
  date + (!text ? ' 기록 삭제' : before.trim() ? ' 기록 바꾸기' : ' 기록');
// Before the new text, so it can't be read as part of what will be written.
export const aiDetail = (text: string, before: string) => !text ? '삭제해도 원래 글은 ‘다른 기록’에 남아요.'
  : before.trim() ? '원래 글은 ‘다른 기록’에 남아요.\n\n' + text : text;
