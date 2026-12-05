import { useEffect, useSyncExternalStore } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { registerAccountStoreReset } from '@/lib/localStore';
import { elevation, radius, space, useMotion, useTheme } from '@/theme';

import FocusLiveNotification from '../../../modules/focus-live-notification';
import {
  BREAK_POPUP_DURATION_MS, type BreakPopupContent, type BreakPopupPayload, buildBreakPopupContent,
} from './breakPopupModel';

interface BreakPopupEntry {
  id: number;
  content: BreakPopupContent;
}

let nextId = 1;
let currentEntry: BreakPopupEntry | null = null;
let dismissTimer: ReturnType<typeof setTimeout> | null = null;
let modalHostCount = 0;

const listeners = new Set<() => void>();

function notify(): void {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function clearDismissTimer(): void {
  if (dismissTimer) {
    clearTimeout(dismissTimer);
    dismissTimer = null;
  }
}

/** Shows a brief, non-blocking popup banner when a Pomodoro break starts or ends, auto-hiding after ~2.6s. */
export function showBreakPopup(payload: BreakPopupPayload): void {
  clearDismissTimer();
  const id = nextId++;
  const content = buildBreakPopupContent(payload);
  currentEntry = { id, content };
  notify();
  if (Platform.OS === 'android') {
    try {
      FocusLiveNotification?.showBreakBanner?.(
        content.title,
        content.badge ?? '',
        content.subtitle,
        content.event === 'start',
      );
    } catch {
      // Older APK without native break banner falls back cleanly to in-app popup + scheduled alerts.
    }
  }
  dismissTimer = setTimeout(() => {
    dismissTimer = null;
    if (currentEntry?.id === id) {
      currentEntry = null;
      notify();
    }
  }, BREAK_POPUP_DURATION_MS);
}

/** Immediately hides any visible Pomodoro break popup. */
export function dismissBreakPopup(): void {
  clearDismissTimer();
  if (!currentEntry) return;
  currentEntry = null;
  notify();
}

registerAccountStoreReset(() => {
  dismissBreakPopup();
});

function getEntrySnapshot(): BreakPopupEntry | null {
  return currentEntry;
}

function getHasModalHostSnapshot(): boolean {
  return modalHostCount > 0;
}

/**
 * Brief floating popup banner shown at the top-center of the screen when a Pomodoro break starts or ends.
 * Pass `inModal` when mounting inside a React Native `<Modal>` (e.g. `RoutineRunner`) so it renders above the modal
 * window while temporarily suppressing the root host to avoid duplicates.
 */
export function PomodoroBreakPopup({ inModal = false }: { inModal?: boolean }) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const insets = useSafeAreaInsets();
  const entry = useSyncExternalStore(subscribe, getEntrySnapshot, getEntrySnapshot);
  const hasModalHost = useSyncExternalStore(subscribe, getHasModalHostSnapshot, getHasModalHostSnapshot);

  useEffect(() => {
    if (!inModal) return;
    modalHostCount += 1;
    notify();
    return () => {
      modalHostCount = Math.max(0, modalHostCount - 1);
      notify();
    };
  }, [inModal]);

  if (!entry) return null;
  if (!inModal && hasModalHost) return null;

  const { content } = entry;
  const isStart = content.event === 'start';

  return (
    <View
      pointerEvents="box-none"
      style={[styles.overlay, { paddingTop: insets.top + 56 }]}>
      <Animated.View
        key={entry.id}
        entering={reduced ? undefined : FadeInUp.duration(220)}
        exiting={reduced ? undefined : FadeOutUp.duration(180)}
        style={styles.cardWrap}>
        <Pressable
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          accessibilityLabel={`${content.title}${content.badge ? ` ${content.badge}` : ''}. ${content.subtitle}`}
          onPress={() => {
            haptic.tap();
            dismissBreakPopup();
          }}
          style={({ pressed }) => [
            styles.card,
            elevation(colors, 2),
            {
              backgroundColor: colors.surfaceElevated,
              borderColor: isStart ? colors.accent : colors.border,
              opacity: pressed ? 0.88 : 1,
            },
          ]}>
          <View
            style={[
              styles.iconBadge,
              { backgroundColor: isStart ? colors.accentSoft : colors.accent },
            ]}>
            <Icon
              name={isStart ? 'coffee' : 'zap'}
              size={18}
              color={isStart ? colors.accentText : colors.onAccent}
            />
          </View>
          <View style={styles.body}>
            <View style={styles.titleRow}>
              <Txt variant="bodyStrong" numberOfLines={1} style={styles.title}>
                {content.title}
              </Txt>
              {content.badge ? (
                <View style={[styles.pill, { backgroundColor: colors.accentSoft }]}>
                  <Txt variant="caption" tone="accent" tabular style={styles.pillText}>
                    {content.badge}
                  </Txt>
                </View>
              ) : null}
            </View>
            <Txt variant="caption" tone="muted" numberOfLines={1}>
              {content.subtitle}
            </Txt>
          </View>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    alignItems: 'center',
    paddingHorizontal: space.lg,
    zIndex: 1100,
    elevation: 18,
  },
  cardWrap: {
    width: '100%',
    maxWidth: 336,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  iconBadge: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  body: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  title: {
    flexShrink: 1,
  },
  pill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  pillText: {
    fontWeight: '700',
  },
});
