import { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';

import { accessPrograms, accessWorkoutPair, accessWorkouts, workoutJournal } from '@/features/sync/storage';
import { showToast } from '@/lib/toast';
import { dayKey, indexKey, ProgramError, type Readiness, type SessionLog } from '../../../../../../packages/shared/workoutProgram';
import type { Tips } from '../../../../../../packages/shared/workoutWriting';
import { Editor } from '../Editor';
import { RoutineEditor } from '../RoutineEditor';
import { archive, type Draft, type Entry } from '../model';
import {
  type DefaultUndo, finish, liveOf, saveDefault, saveEntry, saveLive, saveProgress, saveTip, undoDefault, type WorkoutBook,
} from '../state';
import { presses, savedDraft } from '../useWorkoutPresses';
import { copy } from './copy';
import { historyEntry, historyIds, initialGroups, supportsGroups } from './live';
import { ReadinessSheet } from './Measures';
import { finishRegular, rateProgram, rateRegular, rebindDefault, regularDraft, saveRegularDraft, saveRegularEntry } from './regular';
import { extraFor, finishProgram, logFromDraft, programDraft, programTemplate, readinessOf, saveProgramDraft, saveSession } from './state';
import type { ProgramBook } from './replica';
import { Condition, Guidance } from './Today';
import type { usePrograms } from './usePrograms';

/** 오늘 컨디션 can be written while the editor is open, so every save takes it from the stored workout. */
const rated = (book: ProgramBook) => {
  const readinessId = programDraft(book)?.readinessId;
  return readinessId ? { readinessId } : {};
};

export type WorkoutEditorProps = {
  draft: Draft; live: boolean; owner: string; focused: boolean; logs: Entry[]; plans: Entry[]; tips: Tips;
  record?: SessionLog; programs: ReturnType<typeof usePrograms>; close: () => void;
};

export function WorkoutEditor(props: WorkoutEditorProps) {
  if (!props.live && !props.draft.start) return <RoutineEditor {...props} />;
  return <SessionEditor {...props} />;
}

function SessionEditor({ draft, live, owner, focused, logs, plans, tips, record, programs, close }: WorkoutEditorProps) {
  const { date, view, legacy, weeks } = programs;
  // Freeze the exact basis the user opened. External updates can never
  // silently move an RPE to a different set while an editor is open.
  const [opened] = useState(() => {
    const seen = presses.seen();
    const session = live && view.current?.draft.id === draft.id && !legacy ? view.current : undefined;
    const origin = session?.program ?? record?.program;
    const source = draft.source;
    const extra = !live && source?.start && !record ? extraFor(view.readable, source) : undefined;
    const initial = live ? savedDraft(owner, draft.id) ?? draft : historyIds(draft, record ?? extra);
    const details = session?.exercises ?? ((!legacy || record) && supportsGroups(initial) && (!live || !view.current) ?
      initialGroups(initial, undefined, record ?? extra) : undefined);
    return { initial, details, origin, session, record, basis: extra, date, seen, from: draft };
  });
  const { details, origin, session, basis } = opened;
  const day = useMemo(() => {
    if (!origin || !live) return;
    try { return programTemplate(view.readable, origin.id).days.find(d => dayKey(d) === dayKey(origin.day)); }
    catch { return; }
  }, [live, origin, view.readable]);
  const archiveOnly = live && !!origin && (!day || view.bad.has(indexKey) || !view.index.progress.some(p => p.id === origin.id));
  const guidance = archiveOnly ? copy.archiveOnly :
    day?.items.map(i => i.type === 'exercise' ? '' : i.text).filter(Boolean).join('\n');
  const guide = useMemo(() => new Map(day?.items.flatMap(i => i.type === 'exercise' && i.note ? [[i.id, i.note] as const] : [])), [day]);
  const running = session && details && view.current?.draft.id === draft.id ? view.current : undefined;
  const reading = running?.readinessId ? readinessOf(view.readable, running.date).find(row => row.id === running.readinessId) : undefined;
  const [rating, rate] = useState(false);
  const [saving, save] = useState(false);
  const saveRating = (value: Readiness) => {
    save(true);
    void (origin ? accessPrograms(owner, b => rateProgram(b, draft.id, value, reading))
      : accessWorkoutPair(owner, pair => rateRegular(pair, draft.id, value, reading)))
      .then(() => rate(false)).catch(() => showToast(copy.failed, { tone: 'error' })).finally(() => save(false));
  };
  const written = !!reading, offered = !!running;
  const openRating = useCallback(() => rate(true), []);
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
  const undo = (saved: DefaultUndo) => {
    const write = !details ? change(b => undoDefault(b, saved)) : accessWorkoutPair(owner, pair => {
      const current = regularDraft(pair);
      const workouts = undoDefault(pair.workouts, saved);
      return current?.draft.id === saved.session ? rebindDefault(pair, workouts, current) : { ...pair, workouts };
    });
    void write.catch(() => showToast(copy.undoError, { tone: 'error' }));
  };

  return <><Editor initial={live && draft !== opened.from ? draft : opened.initial} seen={opened.seen} {...{ live, focused, plans, tips, journal, details, guide, today, condition }}
    program={!!origin} view={view} logs={history}
    openWeeks={(name, exerciseId) => weeks(name, origin?.id, origin?.day, exerciseId)}
    persistTip={(name, text, before) => change(b => saveTip(b, name, text, before))}
    persist={async (d, preferred, exercises) => {
      if (origin && session) {
        await accessPrograms(owner, b => saveProgramDraft(b, { ...session, ...rated(b), draft: d, exercises }, d.id));
        return;
      }
      let saved: DefaultUndo | undefined;
      if (!details) {
        await change(b => {
          if (!preferred) return saveProgress(b, d);
          const result = saveDefault(b, d, preferred);
          saved = result.undo;
          return result.book;
        });
      } else {
        await accessWorkoutPair(owner, pair => {
          const value = { version: 1 as const, date: opened.date, ...session, ...rated(pair.programs), draft: d, exercises };
          if (!preferred) {
            const source = liveOf(pair.workouts)?.source ?? null;
            return saveRegularDraft(pair, { ...value, draft: { ...d, source } }, d.id);
          }
          const result = saveDefault(pair.workouts, d, preferred);
          saved = result.undo;
          return rebindDefault(pair, result.book, value);
        });
      }
      const action = saved;
      if (action) showToast(action.before ? copy.defaultSaved : copy.defaultCopy, {
        actionLabel: copy.undo, onAction: () => undo(action),
      });
    }}
    commit={async (d, update, end = Date.now(), exercises) => {
      if (origin) {
        await accessPrograms(owner, book => {
          if (session) {
            const next = saveProgramDraft(book, { ...session, ...rated(book), draft: d, exercises }, d.id);
            return finishProgram(next, d.id, end, undefined, archiveOnly);
          }
          const old = opened.record;
          if (!old) throw new ProgramError('changed');
          const value = logFromDraft({ version: 1, draft: { ...d, source: null }, exercises, date: old.date, program: origin,
            ...(old.readinessId ? { readinessId: old.readinessId } : {}) }, end);
          return saveSession(book, value, old);
        });
      } else if (!details) {
        await change(b => live ? finish(b, d, update, end) : saveEntry(b, archive(d, !d.start, end), d.source ?? undefined));
      } else {
        await accessWorkoutPair(owner, pair => {
          if (!live) return saveRegularEntry(pair, d, exercises, opened.date, basis);
          const source = liveOf(pair.workouts)?.source ?? null;
          const next = saveRegularDraft(pair, { version: 1, date: opened.date, ...session, ...rated(pair.programs), draft: { ...d, source }, exercises }, d.id);
          return finishRegular(next, d.id, update, end);
        });
      }
      if (!live && d.start) await journal.clearHistory(d.id).catch(() => showToast(copy.failed, { tone: 'error' }));
      close();
    }}
    close={async () => {
      if (live) {
        if (origin) await accessPrograms(owner, b => saveProgramDraft(b, null, draft.id));
        else if (details) await accessWorkoutPair(owner, pair => saveRegularDraft(pair, null, draft.id));
        else await change(b => saveLive(b, null, draft.id));
      } else if (draft.start) await journal.clearHistory(draft.id);
      close();
    }} />
    {rating && <ReadinessSheet hints={view.hints} date={running?.date ?? date} before={reading} busy={saving}
      close={() => rate(false)} save={saveRating} />}
  </>;
}
