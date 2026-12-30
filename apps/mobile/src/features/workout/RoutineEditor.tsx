import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, View } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Button, Loading, Txt } from '@/components/ui';
import { claimedAccountId } from '@/data/client';
import { accessWorkoutPair, accessWorkouts, workoutJournal } from '@/features/sync/storage';
import { createLocalStore, registerAccountStoreReset } from '@/lib/localStore';
import { showToast, warnLocalWrite } from '@/lib/toast';
import { equalData } from '../../../../../packages/shared/dayChanges';
import type { ExerciseGroups } from '../../../../../packages/shared/workoutProgram';
import { Option, styles } from './Controls';
import { Editor } from './Editor';
import type { Following } from './carry';
import { archive, type Draft, type Entry, openDraft } from './model';
import { copy } from './program/copy';
import { initialGroups, supportsGroups } from './program/live';
import { matchGroups, type ProgramBook, storedGroups } from './program/state';
import type { WorkoutEditorProps } from './program/WorkoutEditor';
import { type NewExercise, readNewExercise } from './register';
import {
  parseRoutineDrafts, putRoutineDraft, resumeRoutine, routineDone, type RoutineDrafts, routineKey, routineSaved, routineTarget, saveRoutineEdit, snapshotRoutine,
} from './routineDraftsModel';
import { routines, saveEntry, saveTip } from './state';

// Like the diary edit boxes, this key is cleared on account reset and never enters sync or backup.
let retryWrite = false;
const store = createLocalStore<RoutineDrafts | null>({
  key: 'dayframe-routine-drafts-v1', initial: null, accountScoped: true, parse: parseRoutineDrafts,
  onError(operation) {
    if (operation === 'write') retryWrite = true;
    warnLocalWrite(operation);
  },
});
registerAccountStoreReset(() => { retryWrite = false; });

// Hydration also finishes after an I/O error. Only getWhenReady confirms a successful read.
async function readDrafts() {
  try { await store.getWhenReady(); }
  catch {
    await store.reload();
    try { await store.getWhenReady(); } catch { return false; }
  }
  return true;
}

// set keeps the latest value in memory on failure. Retry the whole value, including any removals.
function write(owner: string, next = store.get()) {
  if (claimedAccountId() !== owner) return;
  store.set(retryWrite && next?.owner === owner && next === store.get() ? { ...next } : next);
  retryWrite = false;
}

/** A deleted source has no 편집 button. Keep its edit reachable without taking the 새 루틴 slot. */
export function MissingRoutineDrafts({ owner, plans, programs, focused, open }: {
  owner: string; plans: Entry[]; programs: ProgramBook; focused: boolean; open: (entry: Entry) => void;
}) {
  const all = store.useValue();
  useEffect(() => {
    if (all?.owner !== owner || store.get() !== all) return;
    let next: RoutineDrafts | null = all;
    for (const [key, edit] of Object.entries(all.drafts)) {
      // A pending save checks the exact exercise it submitted. Leave crash cleanup of this slot to 새 루틴.
      if (!edit.source && edit.adding) continue;
      if (routineDone(edit, plans, programs, true)) next = putRoutineDraft(next, owner, key, null);
    }
    if (next !== all) write(owner, next);
  }, [owner, all, plans, programs]);
  useEffect(() => {
    const retry = () => { if (retryWrite) write(owner); };
    if (!focused) retry();
    const listener = AppState.addEventListener('change', state => { if (state !== 'active') retry(); });
    return () => { listener.remove(); retry(); };
  }, [owner, focused]);
  if (all?.owner !== owner || claimedAccountId() !== owner) return null;
  return <>{Object.values(all.drafts).map(({ source, edited }) => source && !plans.some(p => p.id === source.id) ?
    <Option key={source.id} label={'이 초안 이어 쓰기 · ' + (edited.name.trim() || source.name)} run={() => open(source)} /> : null)}</>;
}

function start({ owner, draft, programs: { view, legacy, date }, plans }: WorkoutEditorProps, readable: boolean) {
  const key = routineKey(draft.source);
  const slot = () => {
    const all = store.get();
    return all?.owner === owner ? all.drafts[key] : undefined;
  };
  const saved = slot();
  const row = draft.source ? storedGroups(view.readable, draft.source.id) : undefined;
  const resumed = saved && !routineSaved(saved, plans, view.readable, true);
  const { initial, details, before, links } = resumed ? resumeRoutine(saved, row, legacy) : {
    initial: draft, before: row, links: undefined,
    details: !legacy && supportsGroups(draft) ? initialGroups(draft, draft.source ? matchGroups(row, draft.source) : undefined) : undefined,
  };
  // Left half-typed in 운동 추가, even over an otherwise untouched routine.
  const unfinished = saved && !routineDone(saved, plans, view.readable, true) ? saved.adding : undefined;
  let latest = initial, groups = details, following = links, adding = unfinished;
  let programs: ProgramBook = view.readable;
  let unseen = false;
  let pending = !!saved?.adding && !saved.source && !unfinished, saving = false, done = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const active = () => !done && claimedAccountId() === owner;
  // Only the unfinished exercise is new. Leave it in 새 루틴 without the already saved ID.
  const keepAddition = (adding: NewExercise) => {
    const fresh = snapshotRoutine(openDraft(null, false, []), undefined);
    write(owner, putRoutineDraft(store.get(), owner, key, { ...fresh, adding }));
  };
  const keep = async () => {
    clearTimeout(timer);
    if (!active() || unseen) return;
    if (!pending) {
      if (retryWrite) write(owner);
      return;
    }
    if (!readable) {
      readable = await readDrafts();
      if (!active() || !readable || !pending) return;
      // This edit started without seeing the draft already in this slot.
      if (slot()) { unseen = true; return; }
    }
    pending = false;
    const snapshot = snapshotRoutine(latest, groups, before, following, adding);
    if (!latest.source && adding && routineSaved(snapshot, plans, programs)) return keepAddition(adding);
    write(owner, putRoutineDraft(store.get(), owner, key, snapshot, plans, programs));
  };
  const finish = () => {
    clearTimeout(timer);
    if (!active()) return;
    done = true;
    if (readable && !unseen) write(owner, putRoutineDraft(store.get(), owner, key, null));
  };
  const touch = () => {
    pending = true;
    clearTimeout(timer);
    timer = setTimeout(keep, 1000);
  };
  return {
    initial, details, links, unfinished, resumed: resumed || !!unfinished, keep, finish,
    refresh(current: Entry[], rows: ProgramBook) { plans = current; programs = rows; },
    newExercise(next: NewExercise) {
      if (done || saving) return;
      adding = readNewExercise(next);
      touch();
    },
    // Capture before React can batch the last keystroke together with a close. No traversal on a key.
    change(next: Draft, meta: ExerciseGroups[], auto: Map<string, Following>) {
      if (done || saving) return;
      if (next.blocks === latest.blocks && next.name === latest.name && equalData(groups, meta)) {
        // Nothing new, but an earlier write may have failed.
        if (retryWrite) {
          clearTimeout(timer);
          timer = setTimeout(keep, 1000);
        }
        return;
      }
      latest = next;
      following = auto;
      if (details) groups = meta;
      touch();
    },
    async save() {
      if (saving || !active()) return;
      saving = true;
      let copied = false;
      try {
        // A draft from an older version may not have reserved an ID for a conflict copy yet.
        if (latest.source && !slot()?.copyId) pending = true;
        await keep();
        if (!active()) return;
        const submitted = slot();
        const meta = groups;
        if (meta) {
          await accessWorkoutPair(owner, pair => {
            const next = saveRoutineEdit(pair, latest, meta, date, before);
            copied = !!latest.source && routines(next.workouts).length > routines(pair.workouts).length;
            return next;
          });
        } else {
          await accessWorkouts(owner, book => {
            const target = routineTarget(book, latest);
            if (!target) return book;
            const next = saveEntry(book, archive(target, true, 0), target.source ?? undefined);
            copied = !!latest.source && routines(next).length > routines(book).length;
            return next;
          });
        }
        if (!active()) return;
        if (copied) showToast(copy.defaultCopy, { why: 'unseen' });
        // Back may have been followed by a new edit while the save waited for disk.
        const current = slot();
        if (current === submitted) finish();
        else if (!latest.source && current?.adding && equalData(current, { ...submitted, adding: current.adding })) keepAddition(current.adding);
        return true;
      } finally { saving = false; }
    },
  };
}

export function RoutineEditor(props: WorkoutEditorProps) {
  // Mount the editable inputs only once, with their correct starting values even on a cold launch.
  const [readable, ready] = useState<boolean>();
  useEffect(() => { void readDrafts().then(ready); }, []);
  return readable !== undefined && claimedAccountId() === props.owner ? <ReadyRoutine {...props} readable={readable} /> : <Loading />;
}

function ReadyRoutine(props: WorkoutEditorProps & { readable: boolean }) {
  const { owner, focused, plans, tips, logs, programs, close, manage } = props;
  const [edit] = useState(() => start(props, props.readable));
  const [discard, ask] = useState(false);
  const mounted = useRef(false);
  const journal = useMemo(() => workoutJournal(owner), [owner]);
  useEffect(() => { edit.refresh(plans, programs.view.readable); }, [edit, plans, programs.view.readable]);
  useEffect(() => {
    mounted.current = true;
    const listener = AppState.addEventListener('change', state => { if (state !== 'active') edit.keep(); });
    return () => { mounted.current = false; listener.remove(); edit.keep(); };
  }, [edit]);
  useEffect(() => { if (!focused) edit.keep(); }, [focused, edit]);
  return <>
    <Editor initial={edit.initial} details={edit.details} links={edit.links} onRoutineEdit={edit.change}
      unfinished={edit.unfinished} onNewExercise={edit.newExercise}
      {...{ focused, plans, tips, logs, journal }} manage={manage && { ...manage, remove: () => { edit.keep(); return manage.remove(); }, resumed: edit.resumed }} view={programs.view}
      openWeeks={name => programs.weeks(name)}
      persistTip={(name, text, prior) => accessWorkouts(owner, book => saveTip(book, name, text, prior)).then(() => {})}
      close={async () => { edit.keep(); close(); }}
      commit={async () => { if (await edit.save() && mounted.current) close(); }}
      top={edit.resumed ? <View style={styles.line}>
        <Txt variant="small" tone="muted" style={styles.fill}>작성 중이던 루틴 초안을 불러왔어요.</Txt>
        <Button label="삭제" kind="secondary" onPress={() => ask(true)} />
      </View> : undefined} />
    <ConfirmSheet visible={discard} title="이 초안을 삭제할까요? 삭제하면 되돌릴 수 없어요."
      onClose={() => ask(false)} onConfirm={() => { edit.finish(); close(); }} />
  </>;
}
