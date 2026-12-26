import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, View } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Button, Loading, Txt } from '@/components/ui';
import { claimedAccountId } from '@/data/client';
import { accessWorkoutPair, accessWorkouts, workoutJournal } from '@/features/sync/storage';
import { createLocalStore } from '@/lib/localStore';
import { showToast, warnLocalWrite } from '@/lib/toast';
import type { ExerciseGroups } from '../../../../../packages/shared/workoutProgram';
import { Option, styles } from './Controls';
import { Editor } from './Editor';
import { archive, type Draft, type Entry } from './model';
import { copy } from './program/copy';
import { initialGroups, supportsGroups } from './program/live';
import { matchGroups, storedGroups } from './program/state';
import type { WorkoutEditorProps } from './program/WorkoutEditor';
import { type NewExercise } from './register';
import {
  parseRoutineDrafts, putRoutineDraft, resumeRoutine, type RoutineDrafts, routineKey, sameRoutine, saveRoutineEdit, snapshotRoutine,
} from './routineDraftsModel';
import { routines, saveEntry, saveTip } from './state';

// Like the diary edit boxes, this key is cleared on account reset and never enters sync or backup.
const store = createLocalStore<RoutineDrafts | null>({
  key: 'dayframe-routine-drafts-v1', initial: null, accountScoped: true, parse: parseRoutineDrafts, onError: warnLocalWrite,
});

/** A deleted source has no 편집 button. Keep its edit reachable without taking the 새 루틴 slot. */
export function MissingRoutineDrafts({ owner, plans, open }: { owner: string; plans: Entry[]; open: (entry: Entry) => void }) {
  const all = store.useValue();
  if (all?.owner !== owner || claimedAccountId() !== owner) return null;
  return <>{Object.values(all.drafts).map(({ source, edited }) => source && !plans.some(p => p.id === source.id) ?
    <Option key={source.id} label={'이 초안 이어 쓰기 · ' + (edited.name.trim() || source.name)} run={() => open(source)} /> : null)}</>;
}

function start({ owner, draft, programs: { view, legacy, date }, plans }: WorkoutEditorProps) {
  const key = routineKey(draft.source);
  const all = store.get();
  const saved = all?.owner === owner ? all.drafts[key] : undefined;
  // A stop between the successful save and removing its local draft can leave even a new routine on disk twice.
  const current = saved && plans.find(plan => plan.id === saved.edited.id);
  const entry = draft.source ?? current;
  const row = entry && storedGroups(view.readable, entry.id);
  const resumed = saved && !(current && sameRoutine(saved, current, row));
  const { initial, details, before } = resumed ? resumeRoutine(saved) : {
    initial: draft, before: draft.source ? row : undefined,
    details: !legacy && supportsGroups(draft) ? initialGroups(draft, draft.source ? matchGroups(row, draft.source) : undefined) : undefined,
  };
  // Left half-typed in 운동 추가, even over an otherwise untouched routine.
  const unfinished = resumed || draft.source ? saved?.adding : undefined;
  let latest = initial, groups = details, adding = unfinished;
  let pending = false, saving = false, done = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const active = () => !done && claimedAccountId() === owner;
  const keep = () => {
    clearTimeout(timer);
    if (!pending || !active()) return;
    pending = false;
    const snapshot = snapshotRoutine(latest, groups, before, adding);
    store.set(all => putRoutineDraft(all, owner, key, snapshot));
  };
  const finish = () => {
    clearTimeout(timer);
    if (!active()) return;
    done = true;
    store.set(all => putRoutineDraft(all, owner, key, null));
  };
  const touch = () => {
    pending = true;
    clearTimeout(timer);
    timer = setTimeout(keep, 1000);
  };
  return {
    initial, details, unfinished, resumed: resumed || !!unfinished, keep, finish,
    newExercise(next: NewExercise) {
      if (done || saving) return;
      adding = next.name.trim() ? next : undefined;
      touch();
    },
    // Capture before React can batch the last keystroke together with a close. No traversal on a key.
    change(next: Draft, meta: ExerciseGroups[]) {
      if (done || saving) return;
      latest = next;
      if (details) groups = meta;
      touch();
    },
    async save() {
      if (saving || !active()) return;
      saving = true;
      let copied = false;
      try {
        keep();
        const submitted = store.get()?.drafts[key];
        const meta = groups;
        if (meta) {
          await accessWorkoutPair(owner, pair => {
            const next = saveRoutineEdit(pair, latest, meta, date, before);
            copied = !!latest.source && routines(next.workouts).length > routines(pair.workouts).length;
            return next;
          });
        } else {
          await accessWorkouts(owner, book => {
            const next = saveEntry(book, archive(latest, true, 0), latest.source ?? undefined);
            copied = !!latest.source && routines(next).length > routines(book).length;
            return next;
          });
        }
        if (!active()) return;
        if (copied) showToast(copy.defaultCopy, { why: 'unseen' });
        // Back may have been followed by a new edit while the save waited for disk.
        if (store.get()?.drafts[key] === submitted) finish();
        return true;
      } finally { saving = false; }
    },
  };
}

export function RoutineEditor(props: WorkoutEditorProps) {
  // Mount the editable inputs only once, with their correct starting values even on a cold launch.
  const ready = store.useHydrated();
  return ready && claimedAccountId() === props.owner ? <ReadyRoutine {...props} /> : <Loading />;
}

function ReadyRoutine(props: WorkoutEditorProps) {
  const { owner, focused, plans, tips, logs, programs, close } = props;
  const [edit] = useState(() => start(props));
  const [discard, ask] = useState(false);
  const mounted = useRef(false);
  const journal = useMemo(() => workoutJournal(owner), [owner]);
  useEffect(() => {
    mounted.current = true;
    const listener = AppState.addEventListener('change', state => { if (state !== 'active') edit.keep(); });
    return () => { mounted.current = false; listener.remove(); edit.keep(); };
  }, [edit]);
  useEffect(() => { if (!focused) edit.keep(); }, [focused, edit]);
  return <>
    <Editor live={false} initial={edit.initial} details={edit.details} onRoutineEdit={edit.change}
      unfinished={edit.unfinished} onNewExercise={edit.newExercise}
      {...{ focused, plans, tips, logs, journal }} max={programs.view.max}
      openWeeks={name => programs.weeks(name)}
      persistTip={(name, text, prior) => accessWorkouts(owner, book => saveTip(book, name, text, prior)).then(() => {})}
      close={async () => { edit.keep(); close(); }}
      commit={async () => { if (await edit.save() && mounted.current) close(); }}
      top={edit.resumed ? <View style={styles.line}>
        <Txt variant="small" tone="muted" style={styles.fill}>작성 중이던 기록을 불러왔어요.</Txt>
        <Button label="지우기" kind="secondary" onPress={() => ask(true)} />
      </View> : undefined} />
    <ConfirmSheet visible={discard} title="삭제한 초안은 되돌릴 수 없어요."
      onClose={() => ask(false)} onConfirm={() => { edit.finish(); close(); }} />
  </>;
}
