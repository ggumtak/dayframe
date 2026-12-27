import { stepCopy } from '../features/habitSteps/copy.ts';
export const confirmCopy = {
  more: (count: number) => `외 ${count}개 더 보기`,
  collapse: '접기',
  reset: '아래 항목만 기본값으로 돌아가요. 다른 화면의 설정은 그대로예요.',
  listImpact: (tasks: number, sections: number) => {
    const parts = [tasks && `할 일 ${tasks}개`, sections && `섹션 ${sections}개`].filter(Boolean);
    return parts.length ? parts.join('와 ') + '가 함께 삭제돼요.' : undefined;
  },
  permanent: '되돌릴 수 없어요.',
  habitWarning: '습관 기록이 사라져요. 되돌릴 수 없어요. ' + stepCopy.detached,
  habitImpact: '습관 기록이 사라져요.',
  sectionWarning: '할 일은 목록에 남고 섹션만 삭제돼요. 되돌릴 수 없어요.',
  tagWarning: '모든 할 일에서 빠져요. 되돌릴 수 없어요.',
  sectionImpact: '할 일은 목록에 남고 섹션만 사라져요.',
  tagImpact: '모든 할 일에서 빠져요.',
  completedWarning: '완료 기록 삭제는 되돌릴 수 없어요.',
  rotationImpact: '그룹이 삭제돼요. 따로 적용하면 바로 실행 취소할 수 있어요.',
};
