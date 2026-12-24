import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSegments } from 'expo-router';
import * as Updates from 'expo-updates';
import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, StyleSheet, TextInput, View } from 'react-native';

import { Txt } from '@/components/ui';
import { flushPersistedClient, queryClient } from '@/data/client';
import { useSession } from '@/data/session';
import { askRoomsKeepText, getAskGlobalSummary } from '@/features/ai/askRuntime';
import { aiChannelsWaiting } from '@/features/ai/useAiRequest';
import { useFocusStatus } from '@/features/focus/runtime';
import { occupied } from '@/features/meditation/transport';
import { flushWriters } from '@/features/notes/writer';
import { isRoutineRunActive } from '@/features/routineRun/run';
import { accessWorkoutPair, recordsAtRisk, settleRecords } from '@/features/sync/storage';
import { habitModalOpen, taskRun } from '@/features/taskRun/store';
import { programDraft } from '@/features/workout/program/state';
import { liveOf } from '@/features/workout/state';
import { noteUse, somethingOpen, unsavedText, usedSince, workGoingOn } from '@/lib/inUse';
import { getToastSnapshot, toastOverSheet } from '@/lib/toast';
import { space, useTheme } from '@/theme';

import { fetchingApk } from './apkAuto';
import { apkCoverDrawn, useApkClosing } from './apkClosing';
import { setApkInUse } from './apkHold';
import { AWAY_MS, type GoingOn, type Moment, SETTLE_MS, tryUpdate } from './autoApply';
import { restartQuietly } from './ota';
import { useUpdate } from './useUpdate';

const TRIED_KEY = 'dayframe-auto-update-tried-v1';
/** A widget may open the app at its root: no more than a normal start. */
const ROOT_LINK = /^dayframe:\/*$/;
/** The cover goes away by itself after this, whatever became of the restart. */
const COVER_MS = 5000;

const writesWaiting = () => queryClient.getMutationCache().getAll().some((write) => write.state.status === 'pending');

type Seen = Pick<GoingOn, 'onTab' | 'focusRunning' | 'onBreak' | 'focusChosen' | 'taskRun' | 'apkUpdate'>;

/** What goes on right now. `latest` has what only React knows, read once nothing is waited for any more. */
async function goingOn(latest: { readonly current: { seen: Seen; owner: string | undefined } }): Promise<GoingOn> {
  const { owner } = latest.current;
  const book = owner ? await accessWorkoutPair(owner) : null;
  const { seen } = latest.current;
  const answers = getAskGlobalSummary();
  return {
    ...seen,
    // A restart now would cut the download short, and the APK brings newer code anyway.
    apkUpdate: seen.apkUpdate || fetchingApk(),
    somethingOpen: somethingOpen() || habitModalOpen(),
    sheetOpen: toastOverSheet(),
    fieldFocused: !!TextInput.State.currentlyFocusedInput(),
    unsavedText: unsavedText(),
    messageShown: !!getToastSnapshot().toast,
    workGoingOn: workGoingOn(),
    routineRun: isRoutineRunActive(),
    meditation: occupied(),
    workout: !book || !!liveOf(book.workouts) || !!programDraft(book.programs),
    assistantWaiting: answers.activeCount > 0 || answers.pendingDraftCount > 0 || askRoomsKeepText() || aiChannelsWaiting(),
    unsent: writesWaiting() || recordsAtRisk(),
  };
}

async function saveAll(): Promise<boolean> {
  // A note that could not be stored is tried again from memory, whichever account it belongs to.
  if (!await flushWriters()) return false;
  await settleRecords();
  return flushPersistedClient();
}

/**
 * Restarts into a downloaded update when the user comes back after a long while and nothing is open, typed, running or
 * unsent, so it looks like any other opening of the app. Never while the app is away: Android has paused it then, and
 * a restart would mark it as in front. Nothing runs until an update waits. An APK update, which does install while the
 * app is away, asks the same questions (apkHold.ts); a tapped one uses the same cover while Android takes it over.
 */
export function AutoUpdate() {
  const { otaPendingId, phase } = useUpdate();
  const { account } = useSession();
  const segments = useSegments() as readonly string[];
  const focus = useFocusStatus();
  const { colors } = useTheme();
  const owner = account?.id;
  const run = taskRun.useValue();
  const [covered, setCovered] = useState(false);
  const closing = useApkClosing();
  const coverDrawn = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    if (!covered) return;
    const timer = setTimeout(() => setCovered(false), COVER_MS);
    return () => {
      clearTimeout(timer);
      // Nobody may go on waiting for a cover that is gone. It is too late to restart then.
      coverDrawn.current?.();
    };
  }, [covered]);

  const now = {
    owner,
    background: colors.background,
    updateId: otaPendingId,
    seen: {
      onTab: segments[0] === '(tabs)' && segments.length <= 2,
      focusRunning: !!focus.running,
      onBreak: focus.onBreak || !!focus.rest,
      focusChosen: !!focus.target || focus.durationOverride !== null,
      taskRun: !!run && run.index < run.steps.length,
      apkUpdate: phase.name !== 'idle',
    },
  };
  const latest = useRef(now);
  useEffect(() => { latest.current = now; });
  useEffect(() => setApkInUse({ look: () => goingOn(latest), save: saveAll }), []);

  useEffect(() => {
    if (!otaPendingId) return;
    let leftAt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const look = async (left: number, backAt: number): Promise<Omit<Moment, 'triedId'>> => {
      const link = await Linking.getInitialURL();
      return {
        ...await goingOn(latest),
        updateId: latest.current.updateId,
        runningId: Updates.updateId,
        awayMs: backAt - left,
        sinceReturnMs: Date.now() - backAt,
        inFront: AppState.currentState === 'active',
        used: usedSince(left),
        openedByLink: !!link && !ROOT_LINK.test(link),
      };
    };

    const app = AppState.addEventListener('change', (state) => {
      clearTimeout(timer);
      if (state !== 'active') {
        leftAt ||= Date.now();
        return;
      }
      const backAt = Date.now();
      const left = leftAt;
      leftAt = 0;
      if (!left || backAt - left < AWAY_MS) return;
      timer = setTimeout(() => {
        // Whatever cannot be read or saved counts as a reason to wait: the banner and the next cold start remain.
        void tryUpdate({
          look: () => look(left, backAt),
          save: saveAll,
          tried: () => AsyncStorage.getItem(TRIED_KEY),
          remember: (id) => id === null ? AsyncStorage.removeItem(TRIED_KEY) : AsyncStorage.setItem(TRIED_KEY, id),
          cover: () => new Promise<void>((resolve) => {
            coverDrawn.current = resolve;
            setCovered(true);
          }),
          uncover: () => setCovered(false),
          apply: () => restartQuietly(latest.current.background),
        }).catch(() => {});
      }, SETTLE_MS);
    });
    const link = Linking.addEventListener('url', () => noteUse());
    return () => {
      clearTimeout(timer);
      app.remove();
      link.remove();
    };
  }, [otaPendingId]);
  // Its layout is known a moment before it is drawn. A tap that lands on it is still noticed by the root view.
  const drawn = () => {
    coverDrawn.current?.();
    apkCoverDrawn();
  };
  return covered || closing ? (
    <View style={[StyleSheet.absoluteFill, styles.cover, { backgroundColor: colors.background }]} onStartShouldSetResponder={() => true}
      onLayout={() => requestAnimationFrame(() => requestAnimationFrame(drawn))}>
      {closing ? (
        <Txt tone="muted" style={styles.line} accessibilityLiveRegion="polite">앱이 곧 닫히고 설치가 진행됩니다. 잠시 후 다시 열어 주세요.</Txt>
      ) : null}
    </View>
  ) : null;
}

const styles = StyleSheet.create({
  cover: { justifyContent: 'center', padding: space.xl },
  line: { textAlign: 'center' },
});
