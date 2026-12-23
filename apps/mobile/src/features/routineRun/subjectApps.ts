import type { PomodoroSubject } from './durations.ts';

const nameKey = (name: string) => name.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * 에일리 rewrites a list of 과목 from names and minutes only. A 과목 that was already there keeps the habit and the app it
 * had; the editor is where those are changed. A new or renamed 과목 is not matched to an old one by its place. A link to
 * a habit that is gone or archived gives way to the live habit of that name, if `next` found one.
 */
export function keepSubjectLinks(
  next: readonly PomodoroSubject[], previous: readonly PomodoroSubject[] = [], isLive: (habitId: string) => boolean = () => true,
): PomodoroSubject[] {
  const before = new Map(previous.map((subject) => [nameKey(subject.name), subject]));
  return next.map((subject) => {
    const old = before.get(nameKey(subject.name));
    if (!old) return { ...subject };
    return {
      ...subject,
      ...(old.habitId && (isLive(old.habitId) || !subject.habitId) ? { habitId: old.habitId } : {}),
      ...(old.app ? { app: old.app, ...(old.appLabel ? { appLabel: old.appLabel } : {}) } : {}),
    };
  });
}

/** The app 에일리 was asked to link to a 과목 wins over the one it kept; `clear` takes it away. */
export function withAskedApp(subject: PomodoroSubject, asked: PomodoroSubject): PomodoroSubject {
  if (!asked.app) return subject;
  const { app: _app, appLabel: _label, ...rest } = subject;
  return asked.app === 'clear' ? rest : { ...rest, app: asked.app, ...(asked.appLabel ? { appLabel: asked.appLabel } : {}) };
}
