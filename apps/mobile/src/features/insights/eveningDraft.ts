import type { EditDraftKey, EditDrafts } from '../diary/editDraftsModel.ts';

import {
  dayLines, type LineDay, lineFrom, type LineWriting, type ResolutionLine, sameWriting,
} from '../../../../../packages/shared/resolutionLines.ts';

/** What one evening screen writes: a line as it was when the writing began, or a new one for a 다짐. Fixed once she types. */
export interface EveningPage {
  /** Names its drafts, so that two lines of one day never share a box. */
  slot: string;
  resolutionId: string;
  kept: boolean;
  before: ResolutionLine | null;
}
const NEW = 'new';
export const eveningKey = (day: string, slot: string, part: 'situation' | 'action' | 'about'): EditDraftKey => `evening:${day}:${slot}:${part}`;

/** Kept beside the blanks, so a draft goes back to the 다짐 and the line it was begun for. */
export const aboutPage = ({ resolutionId, before }: EveningPage, kept: boolean) => JSON.stringify({ resolutionId, kept, before });
function readAbout(text: string | undefined): Omit<EveningPage, 'slot'> | null {
  try {
    const { resolutionId, kept, before } = JSON.parse(text ?? 'null');
    return typeof resolutionId === 'string' ? { resolutionId, kept: kept !== false, before: before && Array.isArray(before.ids) ? before : null } : null;
  } catch { return null; }
}

/** What was begun on this day and not saved. A text that is saved by now has nothing left to continue. */
function leftPages(drafts: EditDrafts, day: string, lines: readonly ResolutionLine[], activeId: string | undefined): EveningPage[] {
  const slots = new Set(Object.keys(drafts).flatMap(key => new RegExp(`^evening:${day}:(.+):(situation|action|about)$`).exec(key)?.[1] ?? []));
  return [...slots].flatMap((slot) => {
    const draft = (part: 'situation' | 'action' | 'about') => drafts[eveningKey(day, slot, part)]?.text;
    const before = lineFrom(lines, slot) ?? null, resolutionId = before?.resolutionId ?? activeId;
    const about = readAbout(draft('about')) ?? (resolutionId ? { resolutionId, kept: before?.kept ?? true, before } : null);
    if (!about) return [];
    const now: LineWriting = { resolutionId: about.resolutionId, kept: about.kept,
      situation: draft('situation') ?? about.before?.situation ?? '', action: draft('action') ?? about.before?.action ?? '' };
    const nothing = about.before ? sameWriting(about.before, now) : !(now.situation + now.action).trim();
    return nothing || lines.some(line => sameWriting(line, now)) ? [] : [{ slot, ...about }];
  });
}

const isAbout = (page: EveningPage, line: ResolutionLine) => page.slot !== NEW && !!lineFrom([line], page.slot);

/**
 * What the screen opens with: the line asked for, else what was left unsaved, the line about today's 다짐, another one of
 * the day, or an empty one. Null when there is no 다짐 to write about.
 */
export function eveningPage(day: string, row: LineDay | undefined, drafts: EditDrafts, activeId: string | undefined, asked?: string): EveningPage | null {
  const lines = dayLines(row), left = leftPages(drafts, day, lines, activeId);
  const own = asked ? lineFrom(lines, asked) : undefined;
  if (!own && left.length) return left[0];
  const line = own ?? lines.find(item => item.resolutionId === activeId) ?? lines[0];
  if (line) return left.find(page => isAbout(page, line)) ?? { slot: line.id, resolutionId: line.resolutionId, kept: line.kept, before: line };
  return activeId ? { slot: NEW, resolutionId: activeId, kept: true, before: null } : null;
}

/** The other lines of the same day. */
export const otherLines = (row: LineDay | undefined, page: EveningPage): ResolutionLine[] => dayLines(row).filter(line => !isAbout(page, line));
