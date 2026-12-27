import { router } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { ToastHost } from '@/components/ToastHost';
import { Button, EmptyState, Header, Icon, type IconName, IconButton, Loading, safeBack, Screen, Txt } from '@/components/ui';
import { useScreenFocused } from '@/features/keyboard/manager';
import type { TimeFormat } from '@/features/settings/prefs';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { SpotScroll } from '@/features/settings/Spot';
import { showCopied } from '@/lib/copiedToast';
import { formatTime } from '@/lib/dates';
import { showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

import type { AiResult } from './client';
import { AI_ERROR_TEXT, type AiErrorKind } from './errors';
import { useAiKeyStatus } from './keyStore';
import { usageLine } from './models';
import { AI_ROUTES } from './routes';

/** Formats minutes past midnight including 24:00 (1440) according to the owner's 12h/24h preference. */
export function formatClockMinutes(minutes: number, timeFormat: TimeFormat): string {
  return minutes >= 1440
    ? (timeFormat === '24h' ? '24:00' : '밤 12:00')
    : formatTime(minutes, timeFormat);
}

/**
 * Page frame for the AI screens: back button, title, scrolling body and an optional pinned footer. The
 * footer's buttons all send a request, so it is hidden while no key is saved.
 */
export function AiScreen({ title, subtitle, right, children, footer, scroll = true }: {
  title: string; subtitle?: string; right?: ReactNode; children: ReactNode; footer?: ReactNode; scroll?: boolean;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { hasKey } = useAiKeyStatus();
  const focused = useScreenFocused();
  const showFooter = !!footer && hasKey;
  return (
    <Screen>
      <Header
        title={title} subtitle={subtitle} right={right}
        left={<IconButton name="arrow-left" label="뒤로" onPress={safeBack} />} />
      {/* Edge to edge, Android no longer shrinks the window for the keyboard: the body and the pinned footer (an input
          and 보내기 on 자유 부탁) move up above it here, as on the task screen. */}
      <ScreenKeyboardAvoid style={styles.fill}>
        <View style={styles.fill}>
          {scroll ? (
            <SpotScroll keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>{children}</SpotScroll>
          ) : children}
          {/* A message stands above the footer, so it never covers 보내기 or the other buttons there. */}
          {showFooter && focused ? <View pointerEvents="box-none" style={styles.toast}><ToastHost inSheet="above" /></View> : null}
        </View>
        {showFooter ? <View style={[styles.footer, { borderTopColor: colors.border, backgroundColor: colors.background, paddingBottom: space.lg + insets.bottom }]}>{footer}</View> : null}
      </ScreenKeyboardAvoid>
    </Screen>
  );
}

const TIME_STEP = 30;

/** A time of day moved in 30-minute steps (AI 하루 계획's start and end), honoring timeFormat and 24:00. */
export function TimeStepper({ label, value, onChange, min, max }: { label: string; value: number; onChange: (next: number) => void; min: number; max: number }) {
  const { colors } = useTheme();
  const { timeFormat } = usePersonalPrefs();
  return (
    <View style={[styles.stepper, { backgroundColor: colors.surfaceMuted }]}>
      <Txt variant="small" tone="muted" style={{ flex: 1 }}>{label}</Txt>
      <IconButton name="minus" label={`${label} 30분 앞당기기`} size={16} onPress={() => onChange(Math.max(min, value - TIME_STEP))} />
      <Txt variant="bodyStrong" style={{ minWidth: 78, textAlign: 'center' }}>{formatClockMinutes(value, timeFormat)}</Txt>
      <IconButton name="plus" label={`${label} 30분 늦추기`} size={16} onPress={() => onChange(Math.min(max, value + TIME_STEP))} />
    </View>
  );
}

/** Shown by every feature screen until a key is saved. */
export function NeedKey({ onLeave }: { onLeave?: () => void }) {
  return (
    <EmptyState
      icon="key" title="AI 연결 키가 필요해요."
      action={<Button label="에일리 설정" icon="key" onPress={() => { onLeave?.(); router.push(AI_ROUTES.key); }} style={{ marginTop: space.sm }} />} />
  );
}

/**
 * Wraps a feature screen's body: a spinner while the key is read, the "키가 필요합니다" state without one,
 * and the feature itself otherwise.
 */
export function KeyGate({ children, onLeave }: { children: ReactNode; onLeave?: () => void }) {
  const { ready, hasKey } = useAiKeyStatus();
  if (!ready) return <Loading />;
  if (!hasKey) return <NeedKey onLeave={onLeave} />;
  return <>{children}</>;
}

export function AiLoading({ message, onCancel, compact = false }: { message: string; onCancel: () => void; compact?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={compact ? styles.centerCompact : styles.center} accessibilityLiveRegion="polite">
      <ActivityIndicator color={colors.accent} size={compact ? 'small' : 'large'} />
      <Txt variant={compact ? 'small' : 'body'} tone="muted" style={{ textAlign: 'center' }}>{message}</Txt>
      <Button label="취소" kind="secondary" onPress={onCancel} style={compact ? styles.cancelCompact : styles.cancelButton} />
    </View>
  );
}

const KEY_PROBLEMS: AiErrorKind[] = ['no_key', 'bad_key', 'no_credit', 'permission', 'model_unavailable', 'spend_limit'];

/**
 * The technical line behind an error, folded under "자세히" with a copy button, so the owner can send it to
 * the developer. It never holds the key or what was sent (see describeHttpFailure).
 */
export function ErrorDetail({ detail, align = 'center' }: { detail: string | null | undefined; align?: 'center' | 'left' }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  if (!detail) return null;
  const copy = async () => {
    try {
      const Clipboard = await import('expo-clipboard');
      await Clipboard.setStringAsync(detail);
      showCopied('오류 정보를 복사했어요.');
    } catch {
      showToast('복사하지 못했어요. 내용을 길게 눌러 직접 복사해 주세요.', { tone: 'error' });
    }
  };
  return (
    <View style={{ alignItems: align === 'center' ? 'center' : 'flex-start', gap: space.xs, alignSelf: 'stretch' }}>
      <Pressable
        accessibilityRole="button" accessibilityLabel={open ? '자세히 접기' : '자세히'} accessibilityState={{ expanded: open }}
        hitSlop={8} onPress={() => setOpen((value) => !value)} style={styles.detailToggle}>
        <Txt variant="caption" tone="faint">자세히</Txt>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={12} color={colors.textFaint} />
      </Pressable>
      {open ? (
        <View style={[styles.detail, { backgroundColor: colors.surfaceMuted }]}>
          <Txt variant="caption" tone="muted" selectable style={{ flex: 1 }}>{detail}</Txt>
          <Pressable accessibilityRole="button" accessibilityLabel="오류 정보 복사" hitSlop={8} onPress={() => void copy()} style={styles.detailCopy}>
            <Icon name="copy" size={13} color={colors.accentText} />
            <Txt variant="caption" tone="accent">복사</Txt>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

export function AiErrorView({ kind, detail, onRetry, onLeave, secondaryAction }: {
  kind: AiErrorKind; detail?: string | null; onRetry: () => void; onLeave?: () => void;
  secondaryAction?: { label: string; icon?: IconName; onPress: () => void };
}) {
  const text = AI_ERROR_TEXT[kind];
  const icon: IconName = kind === 'offline' ? 'wifi-off' : KEY_PROBLEMS.includes(kind) ? 'key' : 'alert-circle';
  return (
    <EmptyState
      icon={icon} title={text.title} message={text.message}
      action={(
        <View style={{ gap: space.sm, marginTop: space.sm, alignSelf: 'stretch', paddingHorizontal: space.xl }}>
          {KEY_PROBLEMS.includes(kind) ? <Button label="에일리 설정" icon="key" onPress={() => { onLeave?.(); router.push(AI_ROUTES.key); }} /> : null}
          <Button label="다시 시도" icon="refresh-cw" kind={KEY_PROBLEMS.includes(kind) ? 'secondary' : 'primary'} onPress={onRetry} />
          {secondaryAction ? (
            <Button label={secondaryAction.label} icon={secondaryAction.icon} kind="secondary" onPress={secondaryAction.onPress} />
          ) : null}
          <ErrorDetail detail={detail} />
        </View>
      )} />
  );
}

/** "입력 1,234 · 출력 567 토큰 · 약 $0.02", small and muted under a result. */
export function UsageLine({ result }: { result: Pick<AiResult<unknown>, 'model' | 'usage'> }) {
  return (
    <Txt variant="caption" tone="faint" style={{ textAlign: 'center', marginTop: space.md }}>
      {usageLine(result.model, result.usage)}
    </Txt>
  );
}

/** A tappable row with a checkbox look, used by every preview list. Checked is an accent outline, not a fill (rule 3). */
export function Toggle({ on, onPress, label }: { on: boolean; onPress: () => void; label: string }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={label} hitSlop={8} onPress={onPress}
      style={[styles.toggle, { borderColor: on ? colors.accent : colors.control }]}>
      {on ? <Icon name="check" size={14} color={colors.accentText} /> : null}
    </Pressable>
  );
}

/** The muted card that opens a result: what the AI says about it, in its own words. */
export function NoteCard({ icon = 'message-circle', children }: { icon?: IconName; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.note, { backgroundColor: colors.surfaceMuted }]}>
      <Icon name={icon} size={16} color={colors.textMuted} />
      <Txt variant="small" style={{ flex: 1 }}>{children}</Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  toast: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  stepper: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.md, paddingLeft: space.md, minHeight: 48 },
  body: { paddingHorizontal: space.lg, paddingBottom: space.xxl, gap: space.md, flexGrow: 1 },
  footer: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.lg, borderTopWidth: StyleSheet.hairlineWidth, gap: space.sm },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xxl, minHeight: 320 },
  centerCompact: { alignItems: 'center', justifyContent: 'center', gap: space.sm, paddingVertical: space.lg, paddingHorizontal: space.md },
  cancelButton: { marginTop: space.sm, minWidth: 120 },
  cancelCompact: { minHeight: 38, minWidth: 100 },
  toggle: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  detailToggle: { flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: 28 },
  detail: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, padding: space.sm, borderRadius: radius.sm, alignSelf: 'stretch' },
  detailCopy: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  note: { flexDirection: 'row', gap: space.sm, padding: space.md, borderRadius: radius.md, alignItems: 'flex-start' },
});
