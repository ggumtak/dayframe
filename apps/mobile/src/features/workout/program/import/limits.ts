export const xlsxLimits = {
  file: 8 * 1024 * 1024, entries: 256, part: 8 * 1024 * 1024, expanded: 32 * 1024 * 1024,
  depth: 64, tags: 600_000, cells: 150_000, strings: 50_000, cellText: 32_767, text: 8 * 1024 * 1024,
  rows: 10_000, columns: 256, merges: 4_096, readiness: 1_500,
} as const;

const messages = {
  unavailable: '이 기기에서는 엑셀 파일을 열 수 없어요.',
  read: '파일을 읽지 못했어요. 기기에 저장한 뒤 다시 골라 주세요.',
  size: '파일이 너무 커요. 8MB 이하의 엑셀 파일을 골라 주세요.',
  zip: '엑셀 파일을 열지 못했어요. 암호가 없는 .xlsx 파일인지 확인해 주세요.',
  xml: '엑셀 파일의 내용을 읽지 못했어요. 다시 저장한 뒤 시도해 주세요.',
  limit: '시트에 데이터가 너무 많아요. 불필요한 내용이나 그림을 줄여 주세요.',
  sheets: '프로그램 시트 3개를 찾지 못했어요. 시트 이름을 확인해 주세요.',
  header: '4주 운동 표의 제목 행을 찾지 못했어요. 운동과 세트, 횟수, RPE 열을 확인해 주세요.',
  days: '일차별 운동을 확인할 수 없어요. 각 주의 1~4일차 표시를 확인해 주세요.',
  cancelled: '가져오기를 취소했어요.',
};
export type ImportCode = keyof typeof messages;
export class WorkbookError extends Error {
  readonly code: ImportCode;
  constructor(code: ImportCode) {
    super(messages[code]);
    this.code = code;
  }
}
export function ensure(value: unknown, code: ImportCode): asserts value {
  if (!value) throw new WorkbookError(code);
}

// Use bounded slices in the foreground. No worker, listener or repeating
// timer survives completion. A picker or parser may outlive its account.
export type ImportGuard = { signal?: AbortSignal; isCurrent?: () => boolean };
export function checkCurrent(guard: ImportGuard) {
  ensure(!guard.signal?.aborted && (!guard.isCurrent || guard.isCurrent()), 'cancelled');
}
export function workSlices(guard: ImportGuard) {
  let last = Date.now();
  return async (force = false) => {
    checkCurrent(guard);
    if (force || Date.now() - last >= 6) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      checkCurrent(guard);
      last = Date.now();
    }
  };
}
export type Yield = ReturnType<typeof workSlices>;
