// The error log's pure rules (no React Native), tested with node:test.

import { ApiFailure } from '../../lib/apiErrors.ts';
import { appCode, formatTrace, type RequestTrace } from './requestLog.ts';

export type ErrorKind = 'crash' | 'error' | 'promise' | 'write' | 'read';

export interface ErrorEntry {
  /** ISO time it happened. */
  at: string;
  kind: ErrorKind;
  message: string;
  /** The first few frames only. */
  stack?: string;
  /** The route that was open, when known. */
  screen?: string;
}

export const MAX_ENTRIES = 50;
const STACK_LINES = 6;
const MAX_MESSAGE = 500;
/** The same failure again within this time is not logged twice. */
const REPEAT_MS = 60_000;

/** The first frames of a stack, without the message line V8 and Hermes repeat at the top. */
export function shortStack(stack: unknown, message?: string): string | undefined {
  if (typeof stack !== 'string' || !stack.trim()) return undefined;
  const lines = stack.split('\n').map((line) => line.trim()).filter(Boolean);
  if (message && lines[0]?.includes(message)) lines.shift();
  return lines.slice(0, STACK_LINES).join('\n') || undefined;
}

/** A one-line description of anything thrown. */
export function describeError(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) {
    const extra = error as Error & { status?: unknown; code?: unknown };
    const detail = [extra.status, extra.code].filter((part) => part !== undefined && part !== '').join(' ');
    const message = (error.name && error.name !== 'Error' ? error.name + ': ' : '') + (detail ? detail + ' ' : '') + error.message;
    return { message: message.slice(0, MAX_MESSAGE), stack: shortStack(error.stack, error.message) };
  }
  if (typeof error === 'string') return { message: error.slice(0, MAX_MESSAGE) };
  try {
    return { message: (JSON.stringify(error) ?? String(error)).slice(0, MAX_MESSAGE) };
  } catch {
    return { message: String(error).slice(0, MAX_MESSAGE) };
  }
}

export function makeEntry(error: unknown, kind: ErrorKind, now: Date, screen?: string, context?: string): ErrorEntry {
  // The same failure may reach the general log via React Query. Omit server messages, query IDs and screen paths.
  if (error instanceof ApiFailure) {
    const message = ['ApiFailure', error.status, appCode(error.code)].filter(Boolean).join(' ');
    return { at: now.toISOString(), kind, message };
  }
  const { message, stack } = describeError(error);
  return {
    at: now.toISOString(), kind, message: context ? context + ': ' + message : message,
    ...(stack ? { stack } : {}), ...(screen ? { screen } : {}),
  };
}

/** Newest last, at most `MAX_ENTRIES`; an identical failure repeated within a minute is kept once. */
export function appendEntry(entries: readonly ErrorEntry[], entry: ErrorEntry, max = MAX_ENTRIES): ErrorEntry[] {
  const last = entries[entries.length - 1];
  if (last && last.message === entry.message && last.kind === entry.kind
    && Math.abs(Date.parse(entry.at) - Date.parse(last.at)) < REPEAT_MS) {
    return entries as ErrorEntry[];
  }
  return [...entries, entry].slice(-max);
}

/** Stored text back to entries; anything malformed is dropped rather than failing the whole log. */
export function parseEntries(raw: string | null): ErrorEntry[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is ErrorEntry => !!item && typeof item === 'object'
      && typeof (item as ErrorEntry).at === 'string' && typeof (item as ErrorEntry).message === 'string')
      .slice(-MAX_ENTRIES);
  } catch {
    return [];
  }
}

/** Plain text for the clipboard: the versions first, then each entry, newest first. */
export function formatReport(entries: readonly ErrorEntry[], versionLines: readonly string[], now: Date,
  requests: readonly RequestTrace[] = []): string {
  const head = ['Dayframe 오류 기록', ...versionLines, '복사한 시각 ' + now.toISOString(), '오류 ' + entries.length + '개'];
  const body = [...entries].reverse().map((entry) => [
    entry.at + ' [' + entry.kind + ']' + (entry.screen ? ' ' + entry.screen : ''),
    entry.message,
    ...(entry.stack ? [entry.stack] : []),
  ].join('\n'));
  if (requests.length) body.unshift(['최근 요청 실패 ' + requests.length + '개 (UTC)', ...requests.map(formatTrace)].join('\n'));
  return [head.join('\n'), ...body].join('\n\n');
}

/** "방금", "3분 전", "2시간 전", "4일 전". */
export function relativeTime(thenMs: number, nowMs: number): string {
  const minutes = Math.floor(Math.max(0, nowMs - thenMs) / 60_000);
  if (minutes < 1) return '방금';
  if (minutes < 60) return minutes + '분 전';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + '시간 전';
  return Math.floor(hours / 24) + '일 전';
}
