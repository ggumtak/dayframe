import guard from '../../../modules/focus-app-guard';
import { formatGuardLog } from './log';

/** The app guard's state and last decisions, to append to the copied error report ('' when there is none). */
export function guardReport(): string {
  let raw: string | undefined;
  try {
    raw = guard?.guardLog?.();
  } catch {
    raw = undefined;
  }
  const lines = formatGuardLog(raw);
  return lines.length ? '\n\n' + lines.join('\n') : '';
}
