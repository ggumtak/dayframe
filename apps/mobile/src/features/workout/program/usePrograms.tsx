import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { accessPrograms, accessWorkoutPair, accessWorkouts, onRecordChange, programProtection,
  programsBroken, programSnapshot, retryPrograms, workoutSnapshot } from '@/features/sync/storage';
import { prepareAlerts } from '@/lib/alerts';
import { useLogicalTodayKey } from '@/lib/clock';
import { deviceTimeZone } from '@/lib/dates';
import { logicalTodayInfoAtMs } from '@/lib/dayMath';
import { showToast } from '@/lib/toast';
import { dayKey, type DayRef, ProgramError, templateKey } from '../../../../../../packages/shared/workoutProgram';
import { activateProgram, jumpTo, nextDay } from '../../../../../../packages/shared/workoutProgress';
import { type Entry, openDraft, uid } from '../model';
import { recentSessions } from '../previous';
import { liveOf, saveLive, type WorkoutBook } from '../state';
import { copy } from './copy';
import { FourWeeks } from './FourWeeks';
import { ImportPreview } from './ImportPreview';
import { WorkbookError } from './import/limits';
import { pickWorkbook } from './import/picker';
import type { ProgramPreview } from './import/workbook';
import { dayRef, initialGroups, materialiseDay, supportsGroups } from './live';
import { MaxSheet } from './Measures';
import { Days, Library } from './ProgramHome';
import { recoverRegular, regularDraft, saveRegularDraft } from './regular';
import { programDiskPrefix, programLiveKey } from './replica';
import {
  addProgram, groupsFor, type ProgramBook, programDraft, programIndex, programTemplate,
  saveIndex, saveMax, saveProgramDraft,
} from './state';
import { createProgramSelector, createProgramView, type Today } from './view';
import type { WeekRequest } from './weeks';

type Start = { plan: Entry | null } | { program: Today };
type Modal = 'library' | 'max' | { days: Today } | { preview: ProgramPreview } | { weeks: WeekRequest };

function report(error: unknown) {
  const message = error instanceof WorkbookError ? error.message :
    error instanceof ProgramError ? error.code === 'limit' ? copy.limit : copy.changed : copy.failed;
  showToast(message, { tone: 'error' });
}

export function usePrograms(owner: string, focused: boolean, workouts: WorkoutBook | null | undefined, logs: Entry[]) {
  const [visited, visit] = useState(focused);
  if (focused && !visited) visit(true);
  const [failure, fail] = useState(false);
  const [attempt, retry] = useState(0);
  const [modal, show] = useState<Modal>();
  const [busy, markBusy] = useState(false);
  const saving = useRef(false);
  const picking = useRef<AbortController | null>(null);
  const select = useMemo(() => createProgramSelector(), []);
  const inspect = useMemo(() => createProgramView(), []);
  const read = useCallback(() => visited ? select(programSnapshot(owner)) : undefined, [owner, select, visited]);
  const blocked = useCallback(() => visited ? programProtection(owner) : undefined, [owner, visited]);
  const subscribe = useCallback((fn: () => void) => onRecordChange(programDiskPrefix(owner), fn), [owner]);
  const book = useSyncExternalStore(subscribe, read, read);
  const protection = useSyncExternalStore(subscribe, blocked, blocked);
  const { dayStartHour, startOfWeek } = usePersonalPrefs();
  const date = useLogicalTodayKey(dayStartHour);

  useEffect(() => {
    if (!visited || book !== undefined) return;
    let current = true;
    void accessPrograms(owner).catch(() => { if (current) fail(true); });
    return () => { current = false; };
  }, [owner, book, visited, attempt]);
  useEffect(() => () => picking.current?.abort(), []);
  const view = useMemo(() => inspect(book, protection, date,
    ms => logicalTodayInfoAtMs(deviceTimeZone(), dayStartHour, ms).isoDate), [inspect, book, protection, date, dayStartHour]);
  const { current, index, active } = view;
  const detached = useMemo(() => {
    if (!book || !workouts || !current || current.program) return false;
    // `book` and `workouts` leave out what is typed, each until something else in it changes: they can be of two moments.
    try { regularDraft({ workouts: workoutSnapshot(owner)!, programs: programSnapshot(owner)! }); return false; } catch { return true; }
  }, [owner, book, workouts, current]);
  const legacy = !book || detached || view.bad.has(programLiveKey);
  const retryRead = () => { fail(false); retryPrograms(owner); retry(n => n + 1); };

  const close = () => {
    if (saving.current) return;
    picking.current?.abort();
    picking.current = null;
    markBusy(false);
    show(undefined);
  };
  async function run(action: () => Promise<unknown>) {
    if (saving.current || picking.current) return;
    saving.current = true;
    markBusy(true);
    try { await action(); show(undefined); }
    catch (error) { report(error); }
    finally { saving.current = false; markBusy(false); }
  }
  const change = (fn: (book: ProgramBook) => ProgramBook) => void run(() => accessPrograms(owner, fn));
  async function load() {
    if (saving.current || picking.current) return;
    const guard = new AbortController();
    picking.current = guard;
    markBusy(true);
    try {
      const preview = await pickWorkbook({ id: uid(), name: copy.newName(index.programs.length + 1),
        importedAt: Date.now(), date, signal: guard.signal, isCurrent: () => picking.current === guard });
      if (preview && !guard.signal.aborted) show({ preview });
    } catch (error) {
      if (!guard.signal.aborted) report(error);
    } finally {
      if (picking.current === guard) { picking.current = null; markBusy(false); }
    }
  }
  function jump(current: Today, next: DayRef | null) {
    change(book => saveIndex(book, index, jumpTo(index, current.template, next, current.progress.cursorId, uid())));
  }
  // 오늘 컨디션 changes neither the plan nor a weight, so nothing is asked first: the running workout offers it.
  function start(intent: Start) {
    void run(async () => {
      const now = Date.now();
      if ('program' in intent) {
        const { day, template, progress, conflict, missing, done } = intent.program;
        if (!day || done || conflict || missing || legacy) throw new ProgramError('changed');
        const live = materialiseDay(day, { id: template.id, day: dayRef(day), expectedCursorId: progress.cursorId }, date, view.logs, now);
        await accessPrograms(owner, book => {
          const index = programIndex(book);
          const row = index.progress.find(p => p.id === template.id);
          if (index.activeId !== template.id || !row?.next || row.cursorId !== progress.cursorId ||
              index.otherProgress?.some(p => p.id === template.id) || dayKey(row.next) !== dayKey(day)) throw new ProgramError('changed');
          return saveProgramDraft(book, live);
        });
      } else {
        const { plan } = intent;
        const draft = openDraft(plan, true, recentSessions(logs, now, plan?.id), now);
        // Not read, the program book may say which sets are warm-ups. It is asked for again, and without it nothing starts.
        if (legacy && (book || programsBroken(owner))) {
          await accessWorkouts(owner, b => saveLive(b, draft, undefined));
        } else {
          await accessWorkoutPair(owner, pair => {
            if (liveOf(pair.workouts) || programDraft(pair.programs)) throw new ProgramError('changed');
            if (!supportsGroups(draft)) return { workouts: saveLive(pair.workouts, draft, undefined), programs: pair.programs };
            const exercises = initialGroups(draft, plan ? groupsFor(book ? view.readable : pair.programs, plan) : undefined);
            return saveRegularDraft(pair, { version: 1, draft, date, exercises });
          });
        }
      }
      if (Platform.OS !== 'web') void prepareAlerts().then(granted => {
        if (!granted) showToast(copy.noAlert, { why: 'blocked' });
      }).catch(() => showToast(copy.noAlert, { why: 'blocked' }));
    });
  }

  function sheets() {
    if (!modal) return null;
    if (modal === 'library') return <Library {...{ index, close, load, busy }}
      activate={id => change(b => {
        if (id) {
          if (view.bad.has(templateKey(id))) throw new ProgramError('changed');
          programTemplate(b, id);
        }
        return saveIndex(b, index, activateProgram(index, id));
      })} />;
    if (modal === 'max') return <MaxSheet entries={view.maxima} {...{ date, busy, close }}
      save={(entry, before) => change(b => saveMax(b, entry, before))} />;
    if ('preview' in modal) return <ImportPreview preview={modal.preview} {...{ close, busy }}
      save={name => change(b => addProgram(b, { ...modal.preview, template: { ...modal.preview.template, name } }, uid()))} />;
    if ('days' in modal) return <Days current={modal.days} close={close} set={day => jump(modal.days, day)} />;
    return <FourWeeks request={modal.weeks} {...{ date, close, logs }} hour={dayStartHour}
      start={startOfWeek} sessions={view.logs} book={view.readable} />;
  }

  const openWeeks = useCallback((name: string) => {
    if (active) show({ weeks: { name, template: active.template, block: active.day?.block } });
  }, [active]);
  function weeks(name: string, id?: string, day?: DayRef, exerciseId?: string) {
    if (!id) return show({ weeks: { name } });
    try {
      const template = programTemplate(view.readable, id);
      const planned = exerciseId && day && template.days.find(d => dayKey(d) === dayKey(day))?.items.find(i => i.id === exerciseId);
      show({ weeks: { name: planned && planned.type === 'exercise' ? planned.name : name, template, block: day?.block } });
    } catch { showToast(copy.protected, { tone: 'error' }); }
  }
  return {
    view, date, legacy, detached, pending: !visited || (book === undefined && !failure), failure: failure && !book,
    retryRead, sheets, show, weeks, openWeeks,
    recover: () => { if (current && detached) void run(() => accessWorkoutPair(owner, pair => recoverRegular(pair, current))); },
    skip: () => { if (active?.day?.optional) jump(active, nextDay(active.template, active.day)); },
    begin: (program: Today) => start({ program }),
    regular: (plan: Entry | null) => start({ plan }),
  };
}
