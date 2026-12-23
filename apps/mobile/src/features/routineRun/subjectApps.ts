import type { PomodoroStep, PomodoroSubject } from './durations.ts';

const nameKey = (name: string) => name.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * 에일리 rewrites a list of 과목 by name. A 과목 that was already there keeps its habit and app, and its own minutes when
 * none are given; 0 takes those away. A new or renamed 과목 is not matched to an old one by its place. A link to
 * a habit that is gone or archived gives way to the live habit of that name, if `next` found one.
 */
export function keepSubjectLinks(
  next: readonly PomodoroSubject[], previous: readonly PomodoroSubject[] = [], isLive: (habitId: string) => boolean = () => true,
): PomodoroSubject[] {
  const before = new Map(previous.map((subject) => [nameKey(subject.name), subject]));
  return next.map(({ minutes: asked, ...subject }) => {
    const old = before.get(nameKey(subject.name)), minutes = asked ?? old?.minutes, length = minutes ? { minutes } : {};
    if (!old) return { ...subject, ...length };
    return {
      ...subject, ...length,
      ...(old.habitId && (isLive(old.habitId) || !subject.habitId) ? { habitId: old.habitId } : {}),
      ...(old.app ? { app: old.app, ...(old.appLabel ? { appLabel: old.appLabel } : {}) } : {}),
    };
  });
}

/** What 에일리's change leaves of a habit's 뽀모도로: lengths or 과목 it does not name stay as they are. */
export function nextPomodoro(
  stored: PomodoroStep | undefined, step: PomodoroStep | null, subjects: readonly PomodoroSubject[] | 'clear' | null,
): PomodoroStep {
  const { focus, rest, rounds } = step ?? stored ?? { focus: 25, rest: 5 };
  const kept = subjects === 'clear' ? undefined : subjects ?? stored?.subjects;
  return { focus, rest, ...(rounds ? { rounds } : {}), ...(kept && kept.length >= 2 ? { subjects: [...kept] } : {}) };
}

/** The app 에일리 was asked to link to a 과목 wins over the one it kept; `clear` takes it away. */
export function withAskedApp(subject: PomodoroSubject, asked: PomodoroSubject): PomodoroSubject {
  if (!asked.app) return subject;
  const { app: _app, appLabel: _label, ...rest } = subject;
  return asked.app === 'clear' ? rest : { ...rest, app: asked.app, ...(asked.appLabel ? { appLabel: asked.appLabel } : {}) };
}
