import { useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { View } from 'react-native';

import { accessPrograms, accessWorkoutPair, accessWorkouts, workoutJournal } from '@/features/sync/storage';
import { showToast } from '@/lib/toast';
import { dayKey, indexKey, ProgramError, type Readiness, type SessionLog } from '../../../../../../packages/shared/workoutProgram';
import type { Tips } from '../../../../../../packages/shared/workoutWriting';
import { Editor } from '../Editor';
import { RoutineEditor } from '../RoutineEditor';
import { archive, type Draft, type Entry } from '../model';
import { catchUp, discardWorkout, finishWorkout, openRunning, readAgain } from '../runningStore';
import { saveEntry, saveTip, type WorkoutBook } from '../state';
import { copy } from './copy';
import { historyEntry, historyIds, initialGroups, supportsGroups } from './live';
import { ReadinessSheet } from './Measures';
import { rateProgram, rateRegular, saveRegularEntry } from './regular';
import { extraFor, logFromDraft, programTemplate, readinessOf, saveSession } from './state';
import { Condition, Guidance } from './Today';
import type { usePrograms } from './usePrograms';

export type WorkoutEditorProps = {
  draft: Draft; live: boolean; owner: string; focused: boolean; logs: Entry[]; plans: Entry[]; tips: Tips;
  record?: SessionLog; programs: ReturnType<typeof usePrograms>; close: () => void;
};

export function WorkoutEditor(props: WorkoutEditorProps) {
  if (!props.live && !props.draft.start) return <RoutineEditor {...props} />;
  return <SessionEditor {...props} />;
}

const nothing = () => () => {};

function SessionEditor({ draft, live, owner, focused, logs, plans, tips, record, programs, close }: WorkoutEditorProps) {
  const { date, view, legacy, weeks } = programs;
  // Freeze the exact basis the user opened. External updates can never
  // silently move an RPE to a different set while an editor is open.
  const [opened] = useState(() => {
    const running = live ? openRunning(owner, draft, date) : undefined;
    const origin = live ? view.current?.draft.id === draft.id && !legacy ? view.current.program : undefined : record?.program;
    const source = draft.source;
    // Without the notes only the numbers are saved, so nothing of the notes may be among them.
    const extra = !live && !legacy && source?.start && !record ? extraFor(view.readable, source) : undefined;
    const initial = live ? draft : historyIds(draft, record ?? extra);
    const details = !live && (!legacy || record) && supportsGroups(initial) ? initialGroups(initial, undefined, record ?? extra) : undefined;
    return { running, initial, details, origin, record, basis: extra, date };
  });
  const { running: workout, details, origin, basis } = opened;
  // Once somebody else changed the running workout, its editor is thrown away for a new one, with all that was open in it.
  const [screen, renew] = useState(() => workout?.screen());
  const stale = useSyncExternalStore(workout?.subscribe ?? nothing, () => !!screen?.stale(), () => false);
  if (stale) renew(workout!.screen());
  // What was pressed while it was away is in it before anything is seen.
  useLayoutEffect(() => { workout?.now(); }, [workout]);
  useEffect(() => { if (workout?.shown().closed && !legacy) readAgain(owner, draft.id, date); }, [workout, legacy, owner, draft.id, date]);
  // One an older app had saved gets its first notes as it opens. Not in the middle of a save, so once more after that.
  useEffect(() => {
    if (workout && !workout.date()) void workout.catchUp().then(() => readAgain(owner, draft.id, date));
  }, [workout, owner, draft.id, date]);
  const day = useMemo(() => {
    if (!origin || !live) return;
    try { return programTemplate(view.readable, origin.id).days.find(d => dayKey(d) === dayKey(origin.day)); }
    catch { return; }
  }, [live, origin, view.readable]);
  const archiveOnly = live && !!origin && (!day || view.bad.has(indexKey) || !view.index.progress.some(p => p.id === origin.id));
  const guidance = archiveOnly ? copy.archiveOnly :
    day?.items.map(i => i.type === 'exercise' ? '' : i.text).filter(Boolean).join('\n');
  const guide = useMemo(() => new Map(day?.items.flatMap(i => i.type === 'exercise' && i.note ? [[i.id, i.note] as const] : [])), [day]);
  const running = live && !legacy && view.current?.draft.id === draft.id ? view.current : undefined;
  const reading = running?.readinessId ? readinessOf(view.readable, running.date).find(row => row.id === running.readinessId) : undefined;
  /** While its sheet is open: what stood there as it opened. One written since is not written over. */
  const [rating, rate] = useState<{ before?: Readiness }>();
  const [saving, save] = useState(false);
  const saveRating = (value: Readiness) => {
    // Like any other change: what was pressed comes first, and nothing is written while that cannot be said.
    if (workout?.now().closed || workout?.shown().ending) return showToast(copy.failed, { tone: 'error' });
    save(true);
    void (origin ? accessPrograms(owner, b => rateProgram(b, draft.id, value, rating?.before))
      : accessWorkoutPair(owner, pair => rateRegular(pair, draft.id, value, rating?.before)))
      .then(() => rate(undefined)).catch(() => showToast(copy.failed, { tone: 'error' })).finally(() => save(false));
  };
  const written = !!reading, offered = !!running;
  const openRating = useCallback(() => rate({ before: reading }), [reading]);
  const today = useCallback((rest?: string) => !guidance && (rest || !offered) ? undefined : <View>
    {guidance ? <Guidance text={guidance} rest={rest} /> : null}
    {offered && !rest && <Condition written={written} inset={12} run={openRating} />}
  </View>, [guidance, offered, written, openRating]);
  const condition = useMemo(() => offered ? <Condition written={written} run={openRating} /> : undefined, [offered, written, openRating]);
  const journal = useMemo(() => workoutJournal(owner, !!origin), [owner, origin]);
  const history = useMemo(() => origin ?
    view.logs.filter(log => log.program?.id === origin.id && log.id !== draft.id).slice(0, 100).map(historyEntry) :
    logs, [logs, view.logs, origin, draft.id]);
  const change = (fn: (book: WorkoutBook) => WorkoutBook) => accessWorkouts(owner, fn).then(() => {});

  return <><Editor key={screen?.id} initial={live ? draft : opened.initial} running={screen} {...{ focused, plans, tips, journal, details, guide, today, condition }}
    program={!!origin} view={view} logs={history}
    openWeeks={(name, exerciseId) => weeks(name, origin?.id, origin?.day, exerciseId)}
    persistTip={(name, text, before) => change(b => saveTip(b, name, text, before))}
    retry={() => void catchUp(owner)}
    commit={async (value, update, at, where) => {
      const { draft: d, meta } = value, end = d.source?.end || at;
      if (workout) await finishWorkout(owner, where, value, update, at, archiveOnly);
      else if (origin) {
        await accessPrograms(owner, book => {
          const old = opened.record;
          if (!old) throw new ProgramError('changed');
          const log = logFromDraft({ version: 1, draft: { ...d, source: null }, exercises: meta, date: old.date, program: origin,
            ...(old.readinessId ? { readinessId: old.readinessId } : {}) }, end);
          return saveSession(book, log, old);
        });
      } else if (!details) await change(b => saveEntry(b, archive(d, !d.start, end), d.source ?? undefined));
      else await accessWorkoutPair(owner, pair => saveRegularEntry(pair, d, meta, opened.date, basis));
      if (!live && d.start) await journal.clearHistory(d.id).catch(() => showToast(copy.failed, { tone: 'error' }));
      close();
    }}
    close={async where => {
      if (workout && where) await discardWorkout(owner, where, draft.id);
      else if (draft.start) await journal.clearHistory(draft.id);
      close();
    }} />
    {rating && <ReadinessSheet hints={view.hints} date={running?.date ?? date} before={rating.before} busy={saving}
      close={() => rate(undefined)} save={saveRating} />}
  </>;
}
