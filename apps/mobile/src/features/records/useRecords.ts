import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { useDiaryMap, useMistakeStore, weeklyMemos } from '@/features/diary/store';
import { rewrites } from '@/features/diary/rewriteStore';
import { useWishes } from '@/features/growth/controls';
import { growthPrefix } from '@/features/growth/state';
import { snapshot as growthJournal } from '@/features/growth/useGrowth';
import { insights } from '@/features/insights/store';
import { liveNotes } from '@/features/notes/list';
import { notePrefix } from '@/features/notes/state';
import { readingPrefix, readingValues } from '@/features/reading/state';
import {
  accessGrowth, accessNotes, accessPrograms, accessReading, accessWorkouts, growthSnapshot, notesSnapshot, onRecordChange, programProtection,
  programSnapshot, readingSnapshot, workoutSnapshot,
} from '@/features/sync/storage';
import { programDiskPrefix } from '@/features/workout/program/replica';
import { createProgramView } from '@/features/workout/program/view';
import { history, workoutPrefix } from '@/features/workout/state';

import { recordNames as names } from './copy';
import {
  bucketItems, growthItems, insightItems, mistakeItems, noteItems, readingItems, type RecordItem, type RecordKind, rewriteItems, thoughtItems, workoutItems,
} from './find';

/** The records as they were while the search was in front: writing in an opened result does not build the rows again under it. */
function useKept<T>(value: T, focused: boolean): T {
  const [kept, keep] = useState(() => value);
  if (focused && kept !== value) keep(() => value);
  return kept;
}

/** One kind of account records, read from the phone at its first use. Null: the phone could not read it. */
function useBook<T>(owner: string, prefix: string, read: (owner: string) => T | null | undefined, load: (owner: string) => Promise<unknown>, focused: boolean) {
  const subscribe = useCallback((notify: () => void) => onRecordChange(prefix, notify), [prefix]);
  const snapshot = useCallback(() => read(owner), [owner, read]);
  const book = useSyncExternalStore(subscribe, snapshot, snapshot);
  const [failed, fail] = useState(false);
  const missing = book === undefined;
  useEffect(() => {
    if (!missing) return undefined;
    let live = true;
    load(owner).catch(() => { if (live) fail(true); });
    return () => { live = false; };
  }, [owner, load, missing]);
  return useKept(missing && failed ? null : book, focused);
}

/** Every kind of writing kept on this phone, ready to be compared. It only reads. */
export function useRecords(owner: string, focused: boolean) {
  const diary = useKept(useDiaryMap(), focused);
  const rewritten = useKept(rewrites.useValue(), focused);
  const mistakes = useKept(useMistakeStore(), focused);
  const memos = useKept(weeklyMemos.useValue(), focused);
  const insight = useKept(insights.useValue(), focused);
  const bucket = useWishes(owner);
  const wishes = useKept(bucket.wishes, focused);
  const notes = useBook(owner, notePrefix(owner), notesSnapshot, accessNotes, focused);
  const growth = useBook(owner, growthPrefix(owner), growthSnapshot, accessGrowth, focused);
  const reading = useBook(owner, readingPrefix(owner), readingSnapshot, accessReading, focused);
  const workouts = useBook(owner, workoutPrefix(owner), workoutSnapshot, accessWorkouts, focused);
  const programs = useBook(owner, programDiskPrefix(owner), programSnapshot, accessPrograms, focused);

  const thought = useMemo(() => thoughtItems(diary, names.other), [diary]);
  const rewrite = useMemo(() => rewriteItems(rewritten), [rewritten]);
  const mistake = useMemo(() => mistakeItems(mistakes, memos, names), [mistakes, memos]);
  const insightRows = useMemo(() => insightItems(insight), [insight]);
  const bucketRows = useMemo(() => wishes && bucketItems(wishes), [wishes]);
  const noteRows = useMemo(() => notes && noteItems(liveNotes(notes)), [notes]);
  const growthRows = useMemo(() => growth && growthItems(growthJournal(growth)), [growth]);
  const readingRows = useMemo(() => reading && readingItems(readingValues(reading).filter(page => page.kind === 'book')), [reading]);
  // Unreadable program pages are left out here the way the 운동 tab leaves them out.
  const workoutRows = useMemo(() => workouts && programs !== undefined
    && workoutItems(history(workouts), createProgramView()(programs, programProtection(owner), '').logs), [owner, workouts, programs]);

  return useMemo(() => {
    const rows: Record<RecordKind, readonly RecordItem[]> = {
      thought, rewrite, mistake, insight: insightRows, bucket: bucketRows ?? [], note: noteRows ?? [], growth: growthRows ?? [],
      reading: readingRows ?? [], workout: workoutRows || [],
    };
    const failed: RecordKind[] = [];
    if (!wishes && bucket.error) failed.push('bucket');
    if (notes === null) failed.push('note');
    if (growth === null) failed.push('growth');
    if (reading === null) failed.push('reading');
    if (workouts === null || programs === null) failed.push('workout');
    const loading = (!wishes && !bucket.error) || [notes, growth, reading, workouts, programs].includes(undefined);
    return { rows, failed, loading };
  }, [thought, rewrite, mistake, insightRows, bucketRows, noteRows, growthRows, readingRows, workoutRows, wishes, bucket.error,
    notes, growth, reading, workouts, programs]);
}
