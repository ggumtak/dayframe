import { File, FileMode } from 'expo-file-system';
import { Platform } from 'react-native';
import { whileBusy } from '../../../../lib/inUse.ts';
import { checkCurrent, ensure, type ImportGuard, WorkbookError, xlsxLimits } from './limits.ts';
import type { ImportOptions, ProgramPreview } from './workbook.ts';

export function canPickWorkbook() {
  return Platform.OS === 'android' && typeof File?.pickFileAsync === 'function' &&
    typeof File.prototype?.open === 'function' && FileMode?.ReadOnly !== undefined;
}

async function readPickedFile(file: File, guard: ImportGuard) {
  const handle = file.open(FileMode.ReadOnly);
  try {
    // SAF providers can omit or misreport size. Bound the bytes actually
    // received, including a one-byte probe at the exact limit.
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      checkCurrent(guard);
      const chunk = await handle.readBytes(Math.min(64 * 1024, xlsxLimits.file - size + 1));
      checkCurrent(guard);
      if (!chunk.length) break;
      size += chunk.length;
      ensure(size <= xlsxLimits.file && chunks.length < 8192, 'size');
      chunks.push(chunk);
    }
    const result = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      result.set(chunk, offset);
      offset += chunk.length;
    }
    return result;
  } finally { handle.close(); }
}

export async function pickWorkbook(options: ImportOptions): Promise<ProgramPreview | null> {
  try {
    ensure(canPickWorkbook(), 'unavailable');
    checkCurrent(options);
    const picked = await whileBusy(() => File.pickFileAsync({}));
    if (picked.canceled) return null;
    checkCurrent(options);
    const bytes = await readPickedFile(picked.result, options);
    const { parseWorkbook } = await import('./workbook.ts');
    return await parseWorkbook(bytes, options);
  } catch (error) {
    if (error instanceof WorkbookError && error.code === 'cancelled') return null;
    throw error instanceof WorkbookError ? error : new WorkbookError('read');
  }
}
