// Only the isolated screenshot export gets a browser file input. Android
// always resolves picker.ts and checks the native capability before display.
import { ensure, WorkbookError, xlsxLimits } from './limits.ts';
import type { ImportOptions, ProgramPreview } from './workbook.ts';

export function canPickWorkbook() {
  return process.env.EXPO_PUBLIC_SUPABASE_URL === 'https://preview-backend.invalid' && typeof document !== 'undefined';
}

export async function pickWorkbook(options: ImportOptions): Promise<ProgramPreview | null> {
  ensure(canPickWorkbook(), 'unavailable');
  try {
    const file = await new Promise<File | null>(resolve => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.xlsx';
      input.onchange = () => resolve(input.files?.[0] ?? null);
      input.oncancel = () => resolve(null);
      input.click();
    });
    if (!file) return null;
    ensure(file.size <= xlsxLimits.file, 'size');
    const { parseWorkbook } = await import('./workbook.ts');
    return await parseWorkbook(new Uint8Array(await file.arrayBuffer()), options);
  } catch (error) {
    throw error instanceof WorkbookError ? error : new WorkbookError('read');
  }
}
