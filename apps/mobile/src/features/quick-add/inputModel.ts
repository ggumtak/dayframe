import type { TaskReminder } from '../reminders/lead.ts';
import { analyzeTask, type ParsedTask, type TaskAnalysis, type TaskToken } from '../../lib/shared.ts';
import { shiftLiterals, updateBatch } from './shownDay.ts';
import { applyScheduleWord, parseChecklistEntries } from './suggest.ts';

/**
 * The quick-add field: what is typed, and the words the user chose to keep in the title.
 * Literal offsets refer to the NFC form of `text` (the parser's coordinates), never to raw input.
 */
export interface InputState { text: string; literalTokens: TaskToken[] }

const NO_LITERALS: TaskToken[] = [];

export const resetInput = (text = ''): InputState => ({ text, literalTokens: NO_LITERALS });

/**
 * A keystroke, paste or IME update. The text is kept exactly as the keyboard sent it, so a composing
 * Hangul syllable is never rewritten; only the literal positions follow the edit. Always apply it as a
 * functional state update so consecutive batched changes each start from the real previous text.
 */
export function changeInput(previous: InputState, next: string): InputState {
  if (next === previous.text) return previous;
  const literalTokens = shiftLiterals(previous.text, next, previous.literalTokens);
  return { text: next, literalTokens: literalTokens.length ? literalTokens : NO_LITERALS };
}

/** Keeps a recognized word in the title, if it still sits where the analysis found it. */
export function keepLiteral(state: InputState, token: TaskToken): InputState {
  const text = state.text.normalize('NFC');
  if (text.slice(token.start, token.end) !== token.text) return state;
  if (state.literalTokens.some((t) => t.start === token.start && t.end === token.end)) return state;
  return { ...state, literalTokens: [...state.literalTokens, token] };
}

export interface LineContext {
  timezone: string;
  /** Line 1 is the parent task; the lines after it are kept untouched. */
  checklistMode: boolean;
  shownDate?: string;
  /** Recognition is off: the line is edited exactly as typed. */
  plainText?: boolean;
}

const multiLine = (text: string) => text.includes('\n') && parseChecklistEntries(text).length >= 2;

/**
 * An explicit edit (chip x, picker, preset, priority key): re-analyzes the text as it is now and lets
 * `operation` rewrite it with tokens that match. The line handed over is the parser's NFC text, so token
 * offsets never cut into a decomposed syllable, an emoji or the checklist lines that follow.
 */
export function editAnalysisLine(
  state: InputState,
  context: LineContext,
  operation: (line: string, tokens: TaskToken[]) => string,
): InputState {
  const { text } = state;
  let next: string;
  if (!context.checklistMode && multiLine(text)) {
    next = updateBatch(text, (line) => context.plainText ? { text: line, tokens: [] }
      : analyzeTask({ text: line, timezone: context.timezone }, { draft: true }), operation);
  } else {
    const split = context.checklistMode ? text.indexOf('\n') : -1;
    const head = split >= 0 ? text.slice(0, split) : text;
    const tail = split >= 0 ? text.slice(split) : '';
    let line = head;
    let tokens: TaskToken[] = [];
    // With recognition off the line is edited exactly as typed, with nothing recognized (as before).
    if (!context.plainText) try {
      const analysis = analyzeTask({ text: head, timezone: context.timezone }, {
        draft: true, shownDate: context.shownDate, literalTokens: state.literalTokens,
      });
      line = analysis.text;
      tokens = analysis.tokens;
    } catch {
      // Text the parser rejects is edited as typed, with nothing recognized.
    }
    const edited = operation(line, tokens);
    next = tail ? edited.replace(/\s+$/, '') + tail : edited;
  }
  if (next === text) return state;
  if (!next.trim()) return resetInput(next);
  const literalTokens = shiftLiterals(text, next, state.literalTokens);
  return { text: next, literalTokens: literalTokens.length ? literalTokens : NO_LITERALS };
}

/** A new start time for a line. A range (`14:00-15:00`) is one word, so its length is written out beside the new time. */
export function moveTime(line: string, time: string, tokens: TaskToken[]): string {
  const old = tokens.find((token) => token.kind === 'time');
  let length: number | null | undefined;
  if (old && !tokens.some((token) => token.kind === 'duration')) try {
    length = analyzeTask({ text: old.text, timezone: 'UTC' }, { draft: true }).task.duration_minutes;
  } catch {
    // Not a time on its own: there is no length to keep.
  }
  return applyScheduleWord(line, length ? `${time} ${length}분간` : time, 'time', tokens);
}

export interface ExplicitChoices {
  /** New tasks get a date even when none is typed (할 일 on a given day). */
  defaultsToToday: boolean;
  /** The user picked 날짜 없음. */
  undated: boolean;
  reminder?: TaskReminder;
}

export interface AppliedValues {
  /** The parse of the current source, or null when the analysis belongs to other text. */
  task: ParsedTask | null;
  /** Recognized tokens, in the parser's NFC coordinates of the source. */
  tokens: TaskToken[];
  /** A due date the text sets. `recurrence` when only a repeat implies it, so clearing removes the repeat. */
  schedule: null | 'date-time' | 'recurrence';
  duration: boolean;
  repeat: boolean;
  /** Not a token: the date the task gets when nothing is typed, or the explicit 날짜 없음. */
  defaultDate: null | 'default' | 'undated';
  /** Picked in the reminder pane. Survives edits to the text. */
  reminder: TaskReminder | undefined;
}

/** What the chips show: only evidence in the current text, plus the user's explicit choices. */
export function deriveAppliedValues(source: string, analysis: TaskAnalysis | undefined, explicit: ExplicitChoices): AppliedValues {
  const current = !!analysis && !!source.trim() && analysis.text === source.normalize('NFC');
  const task = current ? analysis.task : null;
  const tokens = current ? analysis.tokens : NO_LITERALS;
  const has = (kind: TaskToken['kind']) => tokens.some((token) => token.kind === kind);
  const schedule = task?.due_at ? (has('date') || has('time') || !has('recurrence') ? 'date-time' : 'recurrence') : null;
  return {
    task,
    tokens,
    schedule,
    duration: !!task?.duration_minutes,
    repeat: !!task?.recurrence_rule,
    defaultDate: schedule || !explicit.defaultsToToday ? null : explicit.undated ? 'undated' : 'default',
    reminder: explicit.reminder,
  };
}
