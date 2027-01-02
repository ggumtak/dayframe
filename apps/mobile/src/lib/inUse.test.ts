import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { keepsOwnText, noteLayer, noteOpen, noteTyped, noteUse, onCovered, somethingOpen, unsavedText, usedSince, whileBusy, workGoingOn } from './inUse.ts';

test('something is open until each of them is closed, and closing twice counts once', () => {
  const first = noteOpen(), second = noteOpen();
  first();
  first();
  assert.equal(somethingOpen(), true);
  second();
  assert.equal(somethingOpen(), false);
});

test('what is put over the screen is told of once, also when its Back handler is taken off and put back', async () => {
  let told = 0;
  const stop = onCovered(() => { told++; });
  const page = noteLayer();
  const sheet = noteLayer();
  assert.equal(told, 2);
  sheet();
  const same = noteLayer();
  assert.equal(told, 2);
  await null;
  same();
  await null;
  const next = noteLayer();
  assert.equal(told, 3);
  stop();
  noteLayer()();
  assert.equal(told, 3);
  next();
  page();
});

test('work counts until it ends, also when it fails', async () => {
  let finish = () => {};
  const picking = whileBusy(() => new Promise<void>((resolve) => { finish = resolve; }));
  const failing = whileBusy(async () => { throw new Error('no'); });
  await assert.rejects(failing);
  assert.equal(workGoingOn(), true);
  finish();
  await picking;
  assert.equal(workGoingOn(), false);
});

test('a use counts for the absence it ended, not for one that began later', () => {
  noteUse(1000);
  assert.equal(usedSince(900), true);
  assert.equal(usedSince(1001), false);
});

test('typed text counts while its box is on a screen', () => {
  const box = { isConnected: true };
  noteTyped({ target: box, nativeEvent: { text: 'a' } });
  assert.equal(unsavedText(), true);
  box.isConnected = false;
  assert.equal(unsavedText(), false);
});

test('a box that keeps its own text does not count, and hides no other box', () => {
  const change = { target: { isConnected: true }, nativeEvent: { text: 'a' } };
  keepsOwnText(change);
  noteTyped(change);
  assert.equal(unsavedText(), false);
  const other = { isConnected: true };
  noteTyped({ target: other, nativeEvent: { text: 'b' } });
  assert.equal(unsavedText(), true);
  other.isConnected = false;
});

test('a box that cannot say whether it is still there counts', () => {
  // Last in this file: nothing can take it back.
  noteTyped({ target: 12, nativeEvent: {} });
  assert.equal(unsavedText(), true);
});

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : [];
  });
}
const files = sources(root).map((path) => ({ name: relative(root, path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }));
const using = (what: RegExp) => files.filter(({ text }) => what.test(text)).map(({ name }) => name).sort();

test('Back is taken through onBack, so that whatever is open is known', () => {
  assert.deepEqual(using(/\bBackHandler\b/), ['backExit.ts', 'lib/back.ts'].sort());
});

test('a bare Modal reports that it is open: the shared Sheet by its toast host, the habit runner by itself', () => {
  assert.deepEqual(using(/import \{[^}]*\bModal\b[^}]*\} from 'react-native'/), ['components/ui.tsx', 'features/habits/RoutineRunner.tsx']);
});

test('a picker or permission question is known while it is in front of the app', () => {
  const known = new Set([
    // Runs inside whileBusy in useBackup.
    'features/backup/streamIO.ts',
    // Its update card says so by itself (`apkUpdate`).
    'features/update/installer.ts',
    // Only opens the phone's settings; nothing here waits for the answer.
    'app/settings/planning.tsx',
  ]);
  const calls = /\b(pickFileAsync|pickDirectoryAsync|requestPermissionsAsync|audio\.pick|startActivityAsync|launch\w+LibraryAsync|launchCameraAsync|getDocumentAsync)\(/;
  assert.deepEqual(using(calls).filter((name) => !known.has(name) && !/\bwhileBusy\(/.test(files.find((file) => file.name === name)!.text)), []);
});

/*
 * A box counts as typed in only while it is on a screen. Text that a component keeps after its box is gone (a sheet that
 * closed, a box that shows another row meanwhile), or hands to a component that stays, must be held with `useUnsaved`.
 * Boxes of the screens in app/ are safe, as nothing restarts while one of those is open; only the tabs stay behind.
 */
/** Components of ours that pass their text on as `change`, not `onChangeText`: each box made with one counts where it is used. */
const wrappers = ['Field', 'Input', 'Note', 'NumberInput'];
const wrapped = new RegExp(String.raw`<(?:${wrappers.join('|')})\b(?:=>|[^>])*?\bchange=`, 'g');
const boxCount = (text: string) => (text.match(/\bonChangeText=/g) ?? []).length + (text.match(wrapped) ?? []).length;

test('every component that hides a text box behind `change` is known', () => {
  const found = files.flatMap(({ text }) => text.split(/^(?=(?:export )?(?:const|function) )/m)
    .filter((part) => /\bonChangeText=/.test(part) && /\bchange: \(\w+: string\) => void/.test(part))
    .map((part) => /(?:const|function) (\w+)/.exec(part)![1]));
  assert.deepEqual([...new Set(found)].sort(), wrappers);
});

test('every other text box was checked for text that outlives it', () => {
  const checked: Record<string, number> = {
    // Kept on disk while typing.
    'features/diary/MistakeNoteView.tsx': 3, 'features/diary/RewriteEditor.tsx': 1, 'features/diary/RewriteHappiness.tsx': 1,
    'features/diary/ThoughtDiaryView.tsx': 1, 'features/insights/InsightView.tsx': 2, 'features/insights/TodayResolution.tsx': 1,
    'features/insights/DraftBox.tsx': 1, 'features/notes/NoteScreen.tsx': 2, 'features/planning/ScheduleFeedbackCard.tsx': 1,
    // Saved as its box goes away.
    'features/reading/PageSteps.tsx': 1,
    // Goes away with its box, or with the sheet around both.
    'features/dayType/DayKindEditor.tsx': 1, 'features/dayType/DayKindSettings.tsx': 1, 'features/focus/MinuteControl.tsx': 1,
    'features/growth/PracticeEditor.tsx': 4, 'features/growth/SessionEditor.tsx': 6, 'features/growth/Week.tsx': 1,
    'features/habits/HabitCard.tsx': 1, 'features/habits/HabitLookPicker.tsx': 1, 'features/habitSteps/HabitSteps.tsx': 1, 'features/reading/BookEditor.tsx': 7,
    'features/reading/GoalEditor.tsx': 2, 'features/reading/ProgressEditor.tsx': 2, 'features/reminders/ReminderChips.tsx': 2,
    'features/routineRun/RoutineRunSetup.tsx': 5, 'features/tasks/TaskList.tsx': 1, 'features/tasks/TaskPomoRow.tsx': 1,
    'features/workout/program/ImportPreview.tsx': 1, 'features/workout/program/Measures.tsx': 1,
    // Starts over each time its sheet opens.
    'app/(tabs)/inbox.tsx': 3, 'features/routineRun/RotationSheet.tsx': 1, 'features/tasks/BatchBar.tsx': 4,
    'features/tasks/ScheduleSheet.tsx': 2, 'features/tasks/SubtaskMenu.tsx': 1, 'features/tasks/TagManageSheet.tsx': 1,
    'features/tasks/TaskMenu.tsx': 1, 'features/tasks/TemplatesSheet.tsx': 1,
    // Kept for ten minutes, less than the absence an update waits for.
    'features/quick-add/QuickAdd.tsx': 3,
    // Held by its result (`aiChannelsWaiting`).
    'features/ai/Breakdown.tsx': 1,
    // The whole workout editor holds, also behind another tab.
    'features/workout/AlternativesPicker.tsx': 1, 'features/workout/Controls.tsx': 2, 'features/workout/ExerciseWriting.tsx': 2,
    'features/workout/NumberPad.tsx': 1, 'features/workout/Editor.tsx': 5, 'features/workout/AddExercise.tsx': 2,
    // Held in app/(tabs)/habits.tsx, which keeps the text.
    'features/skin/Editor.tsx': 8,
    // Only searches.
    'app/(tabs)/focus.tsx': 1, 'features/ai/ScreenFinder.tsx': 1, 'features/diary/DiarySheets.tsx': 1, 'features/growth/controls.tsx': 1,
    'features/keyboard/CommandPalette.tsx': 1, 'features/notes/NotesBody.tsx': 1, 'features/records/RecordsSearch.tsx': 1,
    'features/routineRun/AppPicker.tsx': 1,
  };
  const boxes = files.filter(({ name, text }) => boxCount(text) > 0 && !/^app\/(?!\(tabs\))/.test(name) && !/\buseUnsaved\(/.test(text));
  assert.deepEqual(Object.fromEntries(boxes.map(({ name, text }) => [name, boxCount(text)]).sort()),
    Object.fromEntries(Object.entries(checked).sort()));
});

test('text that is known to outlive its box is held', () => {
  assert.deepEqual(using(/\buseUnsaved\(/), ['app/(tabs)/habits.tsx', 'features/breakIdeas/BreakIdeas.tsx', 'features/bucket/BucketList.tsx',
    'features/meditation/Meditation.tsx', 'lib/useUnsaved.ts']);
  // While it is mounted, whatever is typed or chosen in it.
  assert.ok(using(/\buseEffect\(\(\) => noteOpen\(\), \[\]\)/).includes('features/workout/Editor.tsx'));
});
