import { parseRecordDate } from '../../../../../../../packages/shared/recordDate.ts';
import {
  encodeProgramPage, type ProgramCard, type ProgramDay, type ProgramTemplate, templateKey,
} from '../../../../../../../packages/shared/workoutProgram.ts';
import type { ProgramImport } from '../state.ts';
import { homeData } from './home.ts';
import { ensure, type ImportGuard, WorkbookError, workSlices, xlsxLimits } from './limits.ts';
import { programDays, type UnreadRow } from './program.ts';
import { sharedStrings, worksheet } from './sheet.ts';
import { workbookParts } from './xml.ts';
import { openZip } from './zip.ts';

export type ImportOptions = ProgramCard & ImportGuard & { date: string };
export type ProgramPreview = ProgramImport & { unknownRows: number; unread: UnreadRow[]; skippedMeasurements: number };

// In-memory preview only. No account write until a separate confirmation.
// The caller supplies an opaque ID and display name, never a path or file name.
export async function parseWorkbook(bytes: Uint8Array, options: ImportOptions): Promise<ProgramPreview> {
  try {
    ensure(bytes instanceof Uint8Array && bytes.length <= xlsxLimits.file, 'size');
    const { id, name, importedAt, date } = options;
    ensure(parseRecordDate(date), 'read');
    const pause = workSlices(options);
    await pause(true);
    const zip = openZip(bytes, pause);
    const budget = { tags: 0, cells: 0, text: 0 };
    const parts = await workbookParts(zip, budget, pause);
    const strings = parts.shared ? await sharedStrings(await zip.read(parts.shared), budget, pause) : [];
    const days: ProgramDay[] = [];
    const unread: UnreadRow[] = [];
    for (const [i, path] of parts.programs.entries()) {
      const sheet = await worksheet(await zip.read(path), strings, budget, pause);
      const block = await programDays(sheet, (i + 1) as ProgramDay['block'], pause);
      days.push(...block.days);
      unread.push(...block.unread);
      await pause();
    }
    const template: ProgramTemplate = { version: 1, id, name, importedAt, days };
    const home = parts.home ? await homeData(await worksheet(await zip.read(parts.home), strings, budget, pause),
      id, date, parts.date1904, pause) : undefined;
    if (home && Object.keys(home.home).length) template.home = home.home;
    await pause();
    encodeProgramPage(templateKey(id), template);
    await pause();
    return { template, readiness: home?.readiness ?? [], maxima: home?.maxima ?? [],
      unknownRows: unread.length, unread, skippedMeasurements: home?.ignored ?? 0 };
  } catch (error) {
    throw error instanceof WorkbookError ? error : new WorkbookError('limit');
  }
}
