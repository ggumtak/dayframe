import Feather from '@expo/vector-icons/Feather';
import { router } from 'expo-router';
import { Children, type ComponentProps, createContext, memo, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, type PressableProps, ScrollView, type StyleProp, StyleSheet, Switch, Text, type TextProps,
  type TextStyle, useWindowDimensions, View, type ViewStyle,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation, Extrapolation, interpolate, useAnimatedStyle, useDerivedValue, useSharedValue, withRepeat, withSequence, withSpring, withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useChoiceRail } from '@/components/useChoiceRail';
import { SortLiftContext } from '@/components/SortableList';
import { ToastHost } from '@/components/ToastHost';
import { openDrawer } from '@/features/drawer/store';
import { useKeyHandler } from '@/features/keyboard/manager';
import { matchesCombo } from '@/features/keyboard/normalize';
import { KEY_PRIORITY } from '@/features/keyboard/types';
import { SheetLayerContext } from '@/features/keyboard/useSubmitShortcut';
import { haptic } from '@/lib/haptics';
import { useLayout, useTopChromeHandlesSafeArea } from '@/lib/layoutContext';
import {
  APP_BAR_HEIGHT, CARD_INSET, elevation, radius, space, SPRING_GENTLE, TIMING_FAST, TIMING_SHEET, type, useMotion, useTheme,
} from '@/theme';

import { HardwareKeyScope } from '../../modules/hardware-keys';

export type IconName = ComponentProps<typeof Feather>['name'];

type Variant = keyof typeof type;
type Tone = 'default' | 'muted' | 'faint' | 'accent' | 'danger' | 'onAccent';

const CHIP_HIT_SLOP = { top: 6, bottom: 6, left: 2, right: 2 } as const;
const SKELETON_TITLE_WIDTHS = ['68%', '54%', '76%', '62%', '48%', '70%'] as const;
const SKELETON_META_WIDTHS = ['34%', '26%', '40%', '30%', '24%', '36%'] as const;
const DEFAULT_SHEET_HEIGHT = 360;
/** Room above and below the rows of a SectionCard: square rows then stay inside its rounded corners. */
const CORNER_CLEARANCE = 10;

export function Txt({ variant = 'body', tone = 'default', tabular, style, ...props }: TextProps & {
  variant?: Variant; tone?: Tone; tabular?: boolean;
}) {
  const { colors, taskTitleFace } = useTheme();
  const face = variant === 'taskTitle' || variant === 'nowTitle' ? taskTitleFace : undefined;
  const color = {
    default: colors.text, muted: colors.textMuted, faint: colors.textFaint, accent: colors.accentText,
    danger: colors.danger, onAccent: colors.onAccent,
  }[tone];
  return <Text {...props} style={[type[variant] as TextStyle, face, { color }, tabular && styles.tabular, style]} />;
}

export function Icon({ name, size = 20, color }: { name: IconName; size?: number; color?: string }) {
  const { colors } = useTheme();
  return <Feather name={name} size={size} color={color ?? colors.text} />;
}

/**
 * The page frame: themed background with the status bar inset applied. On a tablet everything inside (header,
 * lists, bottom bars) sits in a centred column, `READING_MAX` wide unless `maxWidth` asks for more; on a phone the
 * column is the whole width, as before.
 */
export function Screen({ children, style, maxWidth }: { children: ReactNode; style?: StyleProp<ViewStyle>; maxWidth?: number }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { column } = useLayout();
  const topHandled = useTopChromeHandlesSafeArea();
  const columnMax = column.maxWidth === undefined ? undefined : maxWidth ?? column.maxWidth;
  return (
    <View style={[{ flex: 1, backgroundColor: colors.background, paddingTop: topHandled ? 0 : insets.top }, style]}>
      <View style={[styles.column, columnMax === undefined ? null : { maxWidth: columnMax }]}>{children}</View>
    </View>
  );
}

/**
 * The one-line app bar every tab and pushed screen opens with (DESIGN.md → Headers): 52 dp, the title in 20 px bold, an
 * optional quiet sub-label right after it (오늘's date), an `accessory` after that (출근 / 쉬는 날), and at most three
 * 40 dp icons on the right with 설정 last. `menu` puts the ☰ button that opens the left drawer first; `left` is a back
 * arrow or close button instead. `subtitle` is drawn as the same faint sub-label.
 */
export function Header({ title, wrapTitle, wrapDate, titlePrefix, subtitle, left, right, menu, accessory, titleLabel, onTitlePress, onSubtitlePress, subtitleLabel }: {
  title: string; titlePrefix?: ReactNode; subtitle?: string; left?: ReactNode; right?: ReactNode;
  /** A page whose name says where one is: with large text it takes a second line and the bar grows. */
  wrapTitle?: boolean;
  /** Where the title, the sub-label and the accessory do not fit side by side, the later ones take a line below. */
  wrapDate?: boolean;
  /** Makes the title a button (e.g. habit detail renames on press); `titleLabel` is what a screen reader says. */
  onTitlePress?: () => void;
  /** Makes the sub-label a button (할 일's date opens the date picker); `subtitleLabel` is what a screen reader says. */
  onSubtitlePress?: () => void;
  subtitleLabel?: string;
  /** The ☰ button on the left (오늘 · 목록 · 예정). */
  menu?: boolean;
  accessory?: ReactNode;
  /** What a screen reader says for the title when the visible words are short ("오늘, 12월 2일 수요일"). */
  titleLabel?: string;
}) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const short = Array.from(title).length <= 6;
  const lead = menu ? <IconButton name="menu" label="메뉴 열기" onPress={openDrawer} color={colors.text} /> : left;
  return (
    <View style={[styles.header, { paddingLeft: lead ? space.xs : space.lg }, (wrapTitle || wrapDate) && styles.headerGrows]}>
      {lead}
      <View style={[styles.headerTitle, onSubtitlePress && { gap: space.xs }, wrapDate && styles.headerWraps]}>
        {onTitlePress ? (
          <Pressable
            accessibilityRole="button" accessibilityLabel={titleLabel ?? title} hitSlop={8} onPress={onTitlePress}
            style={({ pressed }) => [styles.headerTitleButton, pressed && { backgroundColor: colors.surfaceMuted }]}>
            <Txt variant="appBar" numberOfLines={wrapTitle ? 2 : 1} style={styles.headerTitleText}>{titlePrefix}{title}</Txt>
            <View style={styles.headerTitleFixed}>
              <Icon name="edit-2" size={14} color={colors.textFaint} />
            </View>
          </Pressable>
        ) : (
          <Txt
            variant="appBar" numberOfLines={wrapTitle ? 2 : 1} accessibilityRole="header" accessibilityLabel={titleLabel}
            // A tab's short title (오늘, 습관) never gives way on a narrow phone; the sub-label and accessory do first.
            // With large text and many buttons it is drawn smaller instead of being cut.
            adjustsFontSizeToFit={short && !wrapTitle && fontScale > 1}
            style={[styles.headerTitleText, short && styles.headerTitleFixed]}>
            {titlePrefix}{title}
          </Txt>
        )}
        {subtitle && onSubtitlePress ? (
          <Pressable
            accessibilityRole="button" accessibilityLabel={subtitleLabel} hitSlop={{ top: 14, bottom: 14, left: 8, right: 4 }} onPress={onSubtitlePress}
            style={({ pressed }) => [styles.headerSubButton, pressed && { backgroundColor: colors.surfaceMuted }]}>
            <Txt variant="smallStrong" tone="muted" numberOfLines={1} style={{ flexShrink: 1 }}>{subtitle}</Txt>
            <Icon name="chevron-down" size={14} color={colors.textMuted} />
          </Pressable>
        ) : subtitle ? <Txt variant="small" tone="muted" numberOfLines={1} style={styles.headerSub}>{subtitle}</Txt> : null}
        {accessory}
      </View>
      {right}
    </View>
  );
}

export function IconButton({ name, label, onPress, color, size = 22, disabled = false, style }: {
  name: IconName; label: string; onPress: () => void; color?: string; size?: number; disabled?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={label} hitSlop={8} onPress={onPress}
      disabled={disabled} accessibilityState={disabled ? { disabled } : undefined}
      style={({ pressed }) => [
        styles.iconButton,
        style,
        disabled && { opacity: 0.35 },
        pressed && { backgroundColor: colors.surfaceMuted },
        pressed && !reduced && styles.pressScaleSm,
      ]}>
      <Icon name={name} size={size} color={color} />
    </Pressable>
  );
}

/**
 * Buttons by weight. `primary` is the one filled accent button a screen may have (DESIGN.md); every other action is
 * `secondary` (neutral fill), `ghost` (no fill, accent label) or `danger` (neutral fill, red label).
 */
export function Button({ label, onPress, kind = 'primary', icon, leading, loading, disabled, style, ...props }: Omit<PressableProps, 'style'> & {
  label: string; kind?: 'primary' | 'secondary' | 'ghost' | 'danger'; icon?: IconName; leading?: ReactNode; loading?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const palette = {
    primary: { background: colors.accent, pressedBackground: colors.accent, foreground: colors.onAccent, icon: colors.onAccent },
    secondary: { background: colors.surfaceMuted, pressedBackground: colors.border, foreground: colors.text, icon: colors.textMuted },
    ghost: { background: 'transparent', pressedBackground: colors.surfaceMuted, foreground: colors.accentText, icon: colors.accentText },
    danger: { background: colors.surfaceMuted, pressedBackground: colors.border, foreground: colors.danger, icon: colors.danger },
  }[kind];
  const inactive = disabled || loading;
  return (
    <Pressable
      {...props} accessibilityRole="button" accessibilityLabel={props.accessibilityLabel ?? label} accessibilityState={{ disabled: !!inactive }}
      disabled={inactive}
      onPress={(event) => {
        haptic.light();
        onPress?.(event);
      }}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: !inactive && pressed ? palette.pressedBackground : palette.background,
          opacity: inactive ? 0.5 : kind === 'primary' && pressed ? 0.9 : 1,
        },
        !inactive && pressed && !reduced && styles.pressScale,
        style,
      ]}>
      {loading ? <ActivityIndicator size="small" color={palette.foreground} />
        : leading ?? (icon ? <Icon name={icon} size={18} color={palette.icon} /> : null)}
      <Text style={[type.bodyStrong as TextStyle, { color: palette.foreground, textAlign: 'center' }]}>{label}</Text>
    </Pressable>
  );
}

/** Both actions grow to fill their line. A label wider than half puts each on its own line. */
export function ButtonPair({ secondary, primary }: {
  secondary: Pick<ComponentProps<typeof Button>, 'label' | 'disabled' | 'onPress'> & { kind: 'secondary' | 'ghost' };
  primary: Pick<ComponentProps<typeof Button>, 'label' | 'disabled' | 'onPress'>;
}) {
  const [width, setWidth] = useState(0);
  const button = { minWidth: Math.max(0, (width - space.sm) / 2), flexGrow: 1, paddingHorizontal: space.lg };
  return (
    <View onLayout={e => setWidth(e.nativeEvent.layout.width)} style={styles.buttonPair}>
      <Button {...secondary} style={button} />
      <Button {...primary} style={button} />
    </View>
  );
}

export function Chip({ label, icon, selected, radio, tone, color, onPress, style, accessibilityLabel, disabled }: {
  label: string; icon?: IconName; selected?: boolean;
  /** One choice of a radiogroup. */
  radio?: boolean;
  /** Not available right now: faint, with no press (a value another control already holds). */
  disabled?: boolean;
  /** Screen-reader label when the visible word alone is too short ("이번 주" → "이번 주 할 일만 보기"). */
  accessibilityLabel?: string;
  /** `set`: the chip shows a value (a date, a tag) in full-strength text; `danger`: that value is overdue. */
  tone?: 'set' | 'danger';
  color?: string; onPress?: () => void; style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  // A hairline outline on nothing unless selected; a selected chip is the accent outline and label on accentSoft. `color` tints only
  // the icon (a list's own mark in a list picker). The border stays neutral even when the label is red.
  const foreground = disabled ? colors.textFaint
    : selected ? colors.accentText : tone === 'danger' ? colors.danger : tone === 'set' ? colors.text : colors.textMuted;
  const iconColor = disabled ? colors.textFaint
    : color ?? (selected ? colors.accentText : tone === 'danger' ? colors.danger : tone === 'set' ? colors.textMuted : colors.textFaint);
  const content = (
    <>
      {icon ? <Icon name={icon} size={13} color={iconColor} /> : null}
      <Text style={[type.smallStrong as TextStyle, { color: foreground, flexShrink: 1 }]} numberOfLines={1}>{label}</Text>
    </>
  );
  const base = [styles.chip, { backgroundColor: selected ? colors.accentSoft : 'transparent', borderColor: selected ? colors.accent : colors.border }, style];
  if (!onPress) return <View style={base}>{content}</View>;
  if (disabled) {
    return (
      <View accessible accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled: true }}
        style={[...base, { borderStyle: 'dashed' }]}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole={radio ? 'radio' : 'button'} accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected: !!selected }} aria-checked={radio ? !!selected : undefined}
      hitSlop={CHIP_HIT_SLOP}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      style={({ pressed }) => [
        ...base,
        pressed && { backgroundColor: selected ? colors.accentSoft : colors.surfaceMuted, opacity: selected ? 0.88 : 1 },
        pressed && !reduced && styles.pressScaleSm,
      ]}>
      {content}
    </Pressable>
  );
}

/**
 * Section names are small spaced eyebrows in muted ink, never the accent (DESIGN.md rule 20); only an overdue section
 * may name itself in red. The accent eyebrow ("지금", weekdays) is drawn by its screen with `variant="eyebrow"`.
 */
const sectionTone = (tone?: Tone): Tone => (tone === 'danger' || tone === 'faint' ? tone : 'muted');

export function SectionTitle({ title, count, action, tone }: { title: string; count?: number; action?: ReactNode; tone?: Tone }) {
  return (
    <View style={styles.section}>
      <Txt variant="eyebrow" tone={sectionTone(tone)} accessibilityRole="header">{title}</Txt>
      {count ? <Txt variant="meta" tone="faint" tabular>{count}</Txt> : null}
      <View style={{ flex: 1 }} />
      {action}
    </View>
  );
}

/**
 * A section heading that folds its section: the whole line is the button, it shows the press, and the
 * arrow turns as the section opens.
 */
export function FoldHeader({ title, titleTone, count, detail, detailTone = 'muted', open, onToggle, label }: {
  title: string; titleTone?: Tone; count?: number; detail?: string; detailTone?: Tone; open: boolean; onToggle: () => void;
  /** What the section holds, for screen readers: "오늘 완료한 일". */
  label: string;
}) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const turn = useDerivedValue(() => withTiming(open ? 1 : 0, { duration: reduced ? 0 : 180 }));
  const arrow = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value * 180}deg` }] }));
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={`${label} ${open ? '접기' : '펼치기'}`} accessibilityState={{ expanded: open }}
      android_ripple={{ color: colors.border }}
      onPress={() => {
        haptic.tap();
        onToggle();
      }}
      style={({ pressed }) => [styles.fold, { backgroundColor: pressed ? colors.surfaceMuted : 'transparent' }]}>
      <Txt variant="eyebrow" tone={sectionTone(titleTone)} accessibilityRole="header">{title}</Txt>
      {count ? <Txt variant="meta" tone="faint" tabular>{count}</Txt> : null}
      <View style={{ flex: 1 }} />
      {detail ? <Txt variant="small" tone={detailTone}>{detail}</Txt> : null}
      <Animated.View style={arrow}><Icon name="chevron-down" size={16} color={colors.textFaint} /></Animated.View>
    </Pressable>
  );
}

/** Whether the content being drawn sits on a card (`colors.surface`) rather than on the page canvas. */
const OnCardContext = createContext(false);

/** True inside a `SectionCard` or `Card`: rows paint their resting background in `colors.surface` there. */
export function useOnCard(): boolean {
  return useContext(OnCardContext);
}

/** The resting background for a row: the card's surface on a card, the canvas elsewhere. */
export function useRowBackground(): string {
  const { colors } = useTheme();
  return useContext(OnCardContext) ? colors.surface : colors.background;
}

/**
 * A padded card for blocks of content (settings groups, a summary); rows that run edge to edge use `SectionCard`.
 */
export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  return (
    <OnCardContext.Provider value>
      <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }, style]}>
        {children}
      </View>
    </OnCardContext.Provider>
  );
}

/**
 * Content on the canvas (DESIGN.md → Cards): a `surface` card with rounded corners, 12 dp from the screen edges, holding
 * rows edge to edge. An optional compact header line inside the top (`title`, a count, an action on the right).
 * It never clips its children (`overflow` stays visible), so a row lifted for dragging keeps its shadow and a row's
 * swipe actions stay inside the row. Instead, 10 dp of padding above the first row and below the last keeps the square
 * rows (and their pressed, selected and swipe colours) clear of the rounded corners.
 */
export function SectionCard({ children, style, title, titleTone, count, action, header, flush, folded }: {
  children?: ReactNode; style?: StyleProp<ViewStyle>;
  title?: string; titleTone?: Tone; count?: number | string; action?: ReactNode;
  /** A custom first line instead of `title` (a fold button, the overdue bar). */
  header?: ReactNode;
  /** Edge to edge with the screen (a pane that is already inset). */
  flush?: boolean;
  /** Explicit folded hint when a non-visual sibling (e.g. a Modal) sits inside `children`. */
  folded?: boolean;
}) {
  const { colors } = useTheme();
  // Raised over the cards beside it while a row of its sortable list is lifted (SortableList), so the row is drawn
  // over the card above or below it rather than under. Ref-counted so concurrent or unmounting rows never drop it early.
  const liftCountRef = useRef(0);
  const [lifted, setLifted] = useState(false);
  const onLift = useCallback((next: boolean) => {
    if (next) {
      liftCountRef.current += 1;
      if (liftCountRef.current === 1) setLifted(true);
    } else {
      liftCountRef.current = Math.max(0, liftCountRef.current - 1);
      if (liftCountRef.current === 0) setLifted(false);
    }
  }, []);
  const hasHeader = Boolean(header || title);
  const hasBody = Children.toArray(children).length > 0;
  const isFolded = folded ?? (hasHeader && !hasBody);
  return (
    <OnCardContext.Provider value><SortLiftContext.Provider value={onLift}>
      <View
        style={[
          styles.sectionCard,
          { backgroundColor: colors.surface, borderColor: colors.border },
          hasHeader ? (isFolded ? styles.sectionCardFolded : styles.sectionCardHeaded) : null,
          flush && { marginHorizontal: 0 },
          style,
          lifted && styles.liftedCard,
        ]}>
        {header ?? (title ? (
          <View style={styles.cardHeader}>
            <Txt variant="section" tone={titleTone ?? 'default'} accessibilityRole="header" numberOfLines={1} style={{ flexShrink: 1 }}>{title}</Txt>
            {count ? <Txt variant="metaStrong" tone="muted" tabular style={[styles.cardCount, { backgroundColor: colors.surfaceMuted }]}>{count}</Txt> : null}
            <View style={{ flex: 1 }} />
            {action}
          </View>
        ) : null)}
        {children}
      </View>
    </SortLiftContext.Provider></OnCardContext.Provider>
  );
}

/** Hairline divider for stacked rows inside cards and sheets. */
export function Divider({ inset = 0, style }: { inset?: number; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  return <View style={[styles.divider, { backgroundColor: colors.border, marginLeft: inset }, style]} />;
}

/** Quiet monochrome placeholder rows matching TaskRow proportions during loading states. */
export function ListSkeleton({ rows = 5 }: { rows?: number }) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const pulse = useSharedValue(reduced ? 0.72 : 1);

  useEffect(() => {
    if (reduced) {
      pulse.set(0.72);
      return;
    }
    pulse.set(
      withRepeat(
        withSequence(withTiming(0.42, { duration: 750 }), withTiming(1, { duration: 750 })),
        -1,
        false,
      ),
    );
    return () => {
      cancelAnimation(pulse);
    };
  }, [reduced, pulse]);

  const pulseStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));

  return (
    <View accessibilityRole="progressbar" accessibilityLabel="불러오는 중" style={styles.skeletonList}>
      {Array.from({ length: rows }, (_, index) => {
        const titleWidth = SKELETON_TITLE_WIDTHS[index % SKELETON_TITLE_WIDTHS.length];
        const metaWidth = SKELETON_META_WIDTHS[index % SKELETON_META_WIDTHS.length];
        return (
          <Animated.View key={index} style={[styles.skeletonRow, pulseStyle]}>
            <View style={[styles.skeletonCheck, { backgroundColor: colors.surfaceMuted }]} />
            <View style={[styles.skeletonBody, { borderBottomColor: colors.border }]}>
              <View style={[styles.skeletonTitle, { width: titleWidth, backgroundColor: colors.surfaceMuted }]} />
              <View style={[styles.skeletonMeta, { width: metaWidth, backgroundColor: colors.surfaceMuted }]} />
            </View>
          </Animated.View>
        );
      })}
    </View>
  );
}

/** Width of an empty-state illustration: keeps the art, text and action above the fold on a 360×760 screen. */
export const EMPTY_ART = 120;

/**
 * A centred one-line message for an empty or failed screen, in the light display face, muted, with an optional action. `message`
 * (a second, faint line) is for errors that need one. Decoration is off by default: with `showArt`, `art` (an
 * illustration from `@/components/art`) or else the `icon` in a quiet circle is drawn above the line.
 */
export function EmptyState({ icon, art, showArt, compact, title, message, action }: {
  icon?: IconName; art?: ReactNode; showArt?: boolean; compact?: boolean; title: string; message?: string; action?: ReactNode;
}) {
  const { colors } = useTheme();
  const decoration = !showArt && !compact ? null : art ? (
    <View style={styles.emptyArt}>{art}</View>
  ) : icon ? (
    <View style={[styles.emptyIcon, { backgroundColor: colors.surfaceMuted }]}>
      <Icon name={icon} size={24} color={colors.textMuted} />
    </View>
  ) : null;
  return (
    <View style={[compact ? styles.emptyCompact : styles.empty, decoration && art ? styles.emptyWithArt : null]}>
      {decoration}
      <Txt variant="body" tone="muted" style={{ textAlign: 'center' }}>{title}</Txt>
      {message ? <Txt variant="small" tone="faint" style={{ textAlign: 'center' }}>{message}</Txt> : null}
      {action ? <View style={styles.emptyAction}>{action}</View> : null}
    </View>
  );
}

export function Loading() {
  const { colors } = useTheme();
  return <View style={styles.empty}><ActivityIndicator color={colors.accent} /></View>;
}

/** A single-choice strip. The selected label sits on a raised surface, so it stays distinct in monochrome. */
type SegmentProps<T extends string> = {
  value: T; options: readonly { value: T; label: string; icon?: IconName }[]; onChange: (value: T) => void;
  /** Equal rows and columns, with room for the tallest label at either weight. */
  grid?: { columns: number; minHeight: number };
};

export function Segmented<T extends string>({ fitLabels, ...props }: SegmentProps<T> & {
  /** Use natural label widths and scroll when they exceed the viewport. */
  fitLabels?: boolean;
  /** Use natural label widths and go on a second line when they exceed the width, for a page of settings. */
  wrap?: boolean;
  /** 48 dp options, for choices that are pressed often. */
  tall?: boolean;
}) {
  return fitLabels ? <FittedSegments {...props} /> : <SegmentStrip {...props} />;
}

function FittedSegments<T extends string>(props: SegmentProps<T>) {
  const { scrollProps, onItemLayout } = useChoiceRail(props.options.findIndex(option => option.value === props.value));
  return (
    <ScrollView {...scrollProps} horizontal showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled" contentContainerStyle={styles.fittedStrip}>
      <SegmentStrip {...props} onItemLayout={onItemLayout} />
    </ScrollView>
  );
}

function SegmentStrip<T extends string>({ value, options, onChange, grid, onItemLayout, wrap = false, tall = false }: SegmentProps<T> & {
  wrap?: boolean;
  tall?: boolean;
  onItemLayout?: ReturnType<typeof useChoiceRail>['onItemLayout'];
}) {
  const { colors } = useTheme();
  const cells = options.map((option, index) => (
    <SegmentOption
      key={option.value} label={option.label} icon={option.icon} active={option.value === value} natural={!!onItemLayout || wrap} tall={tall}
      gridHeight={grid?.minHeight} onLayout={onItemLayout && (event => onItemLayout(index, event))} onPress={() => onChange(option.value)} />
  ));
  return (
    <View style={[styles.segmented, onItemLayout && styles.fittedStrip, wrap && styles.wrappedStrip,
      grid && styles.segmentGrid, { backgroundColor: colors.surfaceMuted }]} accessibilityRole="tablist">
      {grid ? Array.from({ length: Math.ceil(cells.length / grid.columns) }, (_, row) => (
        <View key={row} style={styles.segmentRow}>{cells.slice(row * grid.columns, (row + 1) * grid.columns)}</View>
      )) : cells}
    </View>
  );
}

function SegmentOption({ label, icon, active, natural, tall, gridHeight, onLayout, onPress }: {
  label: string; icon?: IconName; active: boolean; natural: boolean; tall: boolean; gridHeight?: number; onLayout?: PressableProps['onLayout']; onPress: () => void;
}) {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const shown = useDerivedValue(() => (reduced ? (active ? 1 : 0) : withTiming(active ? 1 : 0, TIMING_FAST)));
  const highlight = useAnimatedStyle(() => ({ opacity: shown.value, transform: [{ scale: 0.94 + shown.value * 0.06 }] }));
  return (
    <Pressable
      accessibilityRole="tab" accessibilityLabel={label} aria-selected={active} onLayout={onLayout}
      onPress={() => {
        if (!active) haptic.tap();
        onPress();
      }}
      style={({ pressed }) => [styles.segment, natural ? styles.fittedSegment : styles.equalSegment, tall && styles.tallSegment,
        gridHeight !== undefined && { minHeight: gridHeight, paddingHorizontal: space.md / 2 },
        pressed && !active && { opacity: 0.6 }]}>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.segmentFill,
        { backgroundColor: colors.surface, borderColor: colors.border }, highlight]} />
      {icon ? <Icon name={icon} size={15} color={active ? colors.accentText : colors.textMuted} /> : null}
      <Txt variant="smallStrong" tone={active ? 'accent' : 'muted'} numberOfLines={gridHeight ? undefined : 1}
        adjustsFontSizeToFit={!natural && !gridHeight} style={{ flexShrink: natural ? 0 : 1, fontWeight: active ? '700' : '500',
          textAlign: gridHeight ? 'center' : undefined }}>{label}</Txt>
    </Pressable>
  );
}

export function ProgressBar({ value, color, height = 6 }: { value: number; color?: string; height?: number }) {
  const { colors } = useTheme();
  const ratio = Math.max(0, Math.min(1, value));
  return (
    <View
      accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(ratio * 100) }}
      style={{ height, borderRadius: height, backgroundColor: colors.surfaceMuted, overflow: 'hidden' }}>
      <View style={{ width: `${ratio * 100}%`, height, borderRadius: height, backgroundColor: color ?? colors.accent }} />
    </View>
  );
}

/**
 * Freezes a Sheet's title and body while `visible` is false during its slide-down exit animation, so sheets driven by
 * nullable selection state (e.g. `visible={!!picked} title={picked?.title}`) never collapse or flash empty titles.
 */
const FrozenSheetContent = memo(
  function FrozenSheetContent({
    drag, title, children, grabberColor,
  }: {
    visible: boolean;
    drag: ReturnType<typeof Gesture.Pan>;
    title?: string;
    children: ReactNode;
    grabberColor: string;
  }) {
    return (
      <>
        <GestureDetector gesture={drag}>
          <View style={[styles.handleArea, !title && styles.handleAreaUntitled]}>
            <View style={[styles.grabber, { backgroundColor: grabberColor }, !title && styles.grabberUntitled]} />
            {title ? <Txt variant="heading" style={{ marginBottom: space.md }}>{title}</Txt> : null}
          </View>
        </GestureDetector>
        {children}
      </>
    );
  },
  (_prev, next) => !next.visible,
);

const SHEET_OPEN = { open: true };
const SHEET_CLOSING = { open: false };

function SheetInner({ visible, onClose, onBack = onClose, onExited, title, children }: {
  visible: boolean; onClose: () => void; onBack?: () => void; onExited: () => void; title?: string; children: ReactNode;
}) {
  const { colors, isDark } = useTheme();
  const { reduced, sheetDuration } = useMotion();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const { sheet } = useLayout();
  const maxSheetHeight = Math.min(sheet.maxHeight, Math.max(240, windowHeight - insets.top - space.xl));
  const sheetHeightRef = useRef(DEFAULT_SHEET_HEIGHT);
  const sheetHeight = useSharedValue(DEFAULT_SHEET_HEIGHT);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismissedByDrag = useRef(false);
  const latestRef = useRef({ onClose, onExited, reduced });
  const backdropOpacity = useSharedValue(visible && reduced ? 1 : 0);
  const translateY = useSharedValue(visible && reduced ? 0 : DEFAULT_SHEET_HEIGHT);

  useEffect(() => {
    latestRef.current = { onClose, onExited, reduced };
  });

  useEffect(() => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    if (visible) {
      dismissedByDrag.current = false;
      backdropOpacity.set(reduced ? 1 : withTiming(1, TIMING_FAST));
      translateY.set(reduced ? 0 : withTiming(0, TIMING_SHEET));
      return;
    }
    const distance = Math.max(sheetHeightRef.current, DEFAULT_SHEET_HEIGHT);
    if (sheetDuration === 0 || reduced) {
      backdropOpacity.set(0);
      translateY.set(distance);
      latestRef.current.onExited();
      return;
    }
    backdropOpacity.set(withTiming(0, { duration: sheetDuration }));
    translateY.set(withTiming(distance, { duration: sheetDuration }));
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null;
      latestRef.current.onExited();
    }, sheetDuration);
    return () => {
      if (closeTimer.current) {
        clearTimeout(closeTimer.current);
        closeTimer.current = null;
      }
    };
  }, [visible, reduced, sheetDuration, backdropOpacity, translateY]);

  useKeyHandler(
    (event) => {
      if (matchesCombo(event, 'escape')) {
        if (!event.repeat) onBack();
        return true;
      }
      return false;
    },
    { priority: KEY_PRIORITY.sheet, enabled: visible },
  );

  // Gesture builder registers touch callbacks; refs are read only during touch events.
  /* eslint-disable react-hooks/refs */
  const drag = useMemo(() => Gesture.Pan()
    .activeOffsetY(4)
    .runOnJS(true)
    .onBegin(() => {
      dismissedByDrag.current = false;
    })
    .onUpdate((event) => {
      translateY.set(Math.max(0, event.translationY));
    })
    .onEnd((event, success) => {
      if (success && (event.translationY > 72 || event.velocityY > 650)) {
        dismissedByDrag.current = true;
        haptic.tap();
        latestRef.current.onClose();
      } else {
        translateY.set(latestRef.current.reduced ? 0 : withSpring(0, SPRING_GENTLE));
      }
    })
    .onFinalize(() => {
      if (!dismissedByDrag.current) {
        translateY.set(latestRef.current.reduced ? 0 : withSpring(0, SPRING_GENTLE));
      }
    }), [translateY]);
  /* eslint-enable react-hooks/refs */

  const backdropStyle = useAnimatedStyle(() => {
    const dragFactor = interpolate(
      translateY.value,
      [0, Math.max(sheetHeight.value, DEFAULT_SHEET_HEIGHT)],
      [1, 0],
      Extrapolation.CLAMP,
    );
    return { opacity: backdropOpacity.value * dragFactor };
  });

  const sheetMotion = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  return (
    // In a browser the key handler above already took this Escape; the Modal would answer its key-up as a second one.
    <Modal visible transparent animationType="none" onRequestClose={Platform.OS === 'web' ? undefined : onBack} statusBarTranslucent navigationBarTranslucent>
      <GestureHandlerRootView style={{ flex: 1 }} pointerEvents={visible ? 'auto' : 'none'}>
        {/* A Modal is its own window: it needs its own scope for Ctrl+Backspace (modules/hardware-keys). */}
        <HardwareKeyScope style={{ flex: 1 }}>
          <KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: 'flex-end' }}>
            <Animated.View style={[StyleSheet.absoluteFill, backdropStyle]}>
              <Pressable accessibilityLabel="닫기" style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }]} onPress={onClose} />
            </Animated.View>
            {/* A Modal covers the root host. An existing completion can sit above the sheet. */}
            {visible ? <ToastHost inSheet /> : null}
            <Animated.View
              onLayout={(event) => {
                const h = event.nativeEvent.layout.height;
                if (h > 0) {
                  sheetHeightRef.current = h;
                  sheetHeight.set(h);
                }
              }}
              style={[
                styles.sheet,
                { backgroundColor: colors.surfaceElevated, paddingBottom: insets.bottom + space.lg, maxHeight: maxSheetHeight },
                // Light sheets are nearly the colour of the cards under them: a soft lift sets them apart.
                isDark ? { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border } : elevation(colors, 2),
                sheet.maxWidth === undefined ? null : { maxWidth: sheet.maxWidth, width: '100%', alignSelf: 'center' },
                sheetMotion,
              ]}>
              <FrozenSheetContent visible={visible} drag={drag} title={title} grabberColor={colors.control}>
                <SheetLayerContext.Provider value={visible ? SHEET_OPEN : SHEET_CLOSING}>{children}</SheetLayerContext.Provider>
              </FrozenSheetContent>
            </Animated.View>
          </KeyboardAvoidingView>
        </HardwareKeyScope>
      </GestureHandlerRootView>
    </Modal>
  );
}

/**
 * A bottom sheet that slides up smoothly and dismisses by dragging its handle down or tapping the backdrop. It never
 * grows past the window (with the keyboard up, its scroll view shrinks instead) and, on a tablet, is at most
 * `SHEET_MAX` wide and centred. Closed sheets stay unmounted until opened so screens pay zero modal/gesture overhead.
 * `onBack` is for Back and Escape on a page inside the sheet; dragging and the backdrop still close it.
 */
export function Sheet({ visible, onClose, onBack, onExited, title, children }: {
  visible: boolean; onClose: () => void; onBack?: () => void; onExited?: () => void; title?: string; children: ReactNode;
}) {
  const [mounted, setMounted] = useState(visible);
  if (visible && !mounted) setMounted(true);
  const handleExited = useCallback(() => {
    setMounted(false);
    onExited?.();
  }, [onExited]);
  if (!mounted) return null;
  return (
    <SheetInner visible={visible} onClose={onClose} onBack={onBack} onExited={handleExited} title={title}>
      {children}
    </SheetInner>
  );
}

/**
 * Leaves a pushed screen: back when there is somewhere to go back to, otherwise (opened from a link, a widget or a
 * notification with nothing under it) to 오늘.
 */
export function safeBack(): void {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

/**
 * The multi-select mark: a circle, so it never reads as the rounded-square task `Checkbox` next to it. Selected is a
 * filled accent disc with an `onAccent` check; unselected is a thin `control` ring. With `onPress` it is its own checkbox
 * control; without, it only draws (the row is the control).
 */
export function SelectBox({ selected, size = 22, onPress, label }: {
  selected: boolean; size?: number; onPress?: () => void; label?: string;
}) {
  const { colors } = useTheme();
  const box = (
    <View
      style={[
        styles.selectBox,
        {
          width: size, height: size, borderRadius: size / 2,
          borderColor: selected ? colors.accent : colors.control, backgroundColor: selected ? colors.accent : 'transparent',
        },
      ]}>
      {selected ? <Feather name="check" size={Math.round(size * 0.64)} color={colors.onAccent} /> : null}
    </View>
  );
  if (!onPress) return box;
  return (
    <Pressable
      accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{ checked: selected }} hitSlop={10}
      onPress={() => {
        haptic.tap();
        onPress();
      }}>
      {box}
    </Pressable>
  );
}

/**
 * The app's on/off switch. The thumb is light on the `control` track when off in both themes (a dark thumb on the dark
 * track disappeared at night) and `onAccent` on the accent track when on.
 */
export function AppSwitch({ value, onValueChange, label, disabled }: {
  value: boolean; onValueChange: (value: boolean) => void; label?: string; disabled?: boolean;
}) {
  const { colors, isDark } = useTheme();
  return (
    <Switch
      accessibilityLabel={label} value={value} onValueChange={onValueChange} disabled={disabled}
      trackColor={{ false: colors.control, true: colors.accent }}
      thumbColor={value ? colors.onAccent : isDark ? colors.text : colors.surfaceElevated}
      ios_backgroundColor={colors.control}
      // react-native-web colours an "on" switch with its own props (a teal thumb otherwise); native ignores them.
      {...(Platform.OS === 'web' ? { activeThumbColor: colors.onAccent, activeTrackColor: colors.accent } as object : {})} />
  );
}

/** A full-width row for sheets and settings lists. */
export function Row({ icon, leading, label, labelPrefix, labelA11y = label, detail, detailBelow, onPress, tone = 'default', trailing, radioChecked }: {
  icon?: IconName; leading?: ReactNode; label: string; detail?: string; onPress?: () => void; tone?: 'default' | 'danger'; trailing?: ReactNode;
  radioChecked?: boolean;
  labelPrefix?: ReactNode;
  labelA11y?: string;
  detailBelow?: boolean;
}) {
  const { colors } = useTheme();
  const color = tone === 'danger' ? colors.danger : colors.text;
  return (
    <Pressable
      accessibilityRole={radioChecked !== undefined ? 'radio' : onPress ? 'button' : undefined}
      aria-checked={radioChecked}
      accessibilityLabel={detail ? `${labelA11y}, ${detail}` : labelA11y}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surfaceMuted }]}>
      {leading ?? (icon ? <Icon name={icon} size={20} color={tone === 'danger' ? colors.danger : colors.textMuted} /> : null)}
      {detailBelow && detail ? (
        <View style={[styles.rowLabel, { paddingVertical: space.sm }]}>
          <Text style={[type.body as TextStyle, { color }]}>{labelPrefix}{label}</Text>
          <Txt variant="small" tone="muted">{detail}</Txt>
        </View>
      ) : (
        <>
          <Text style={[type.body as TextStyle, styles.rowLabel, { color }]} numberOfLines={1}>{labelPrefix}{label}</Text>
          {detail ? <Txt variant="small" tone="muted" numberOfLines={1} style={styles.rowDetail}>{detail}</Txt> : null}
        </>
      )}
      {trailing}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  column: { flex: 1, width: '100%', alignSelf: 'center' },
  tabular: { fontVariant: ['tabular-nums'] },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.xs, height: APP_BAR_HEIGHT, paddingRight: space.sm },
  headerGrows: { height: 'auto', minHeight: APP_BAR_HEIGHT },
  headerWraps: { flexWrap: 'wrap' },
  headerTitle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, minWidth: 0 },
  headerTitleText: { flexShrink: 1, minWidth: 0 },
  headerTitleFixed: { flexShrink: 0 },
  headerTitleButton: {
    flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1, minWidth: 0,
    borderRadius: radius.sm, paddingHorizontal: 4, paddingVertical: 4, marginHorizontal: -4,
  },
  headerSub: { flexShrink: 1 },
  headerSubButton: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 2, borderRadius: radius.sm, paddingHorizontal: 4, paddingVertical: 2, marginHorizontal: -4 },
  iconButton: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  pressScale: { transform: [{ scale: 0.97 }] },
  pressScaleSm: { transform: [{ scale: 0.95 }] },
  button: {
    minHeight: 48, borderRadius: radius.pill, paddingHorizontal: space.xl, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'center', gap: space.sm,
  },
  buttonPair: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, minHeight: 34, borderRadius: radius.pill, borderWidth: 1,
  },
  section: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.lg, paddingTop: space.xl, paddingBottom: 6, minHeight: 50 },
  fold: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.lg, minHeight: 48, marginTop: space.md },
  card: { borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, padding: space.lg },
  sectionCard: {
    marginHorizontal: CARD_INSET, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, paddingVertical: CORNER_CLEARANCE,
  },
  // A header line (no background of its own) sits near the top corners with balanced breathing room;
  // when folded (no body rows), top and bottom match so the header sits vertically centered.
  sectionCardHeaded: { paddingTop: 6 },
  sectionCardFolded: { paddingTop: 6, paddingBottom: 6 },
  liftedCard: { zIndex: 10 },
  cardCount: { minWidth: 21, paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.sm, textAlign: 'center' },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.lg, minHeight: 38 },
  divider: { height: StyleSheet.hairlineWidth },
  skeletonList: { paddingTop: space.xs },
  skeletonRow: { flexDirection: 'row', alignItems: 'flex-start', paddingLeft: space.lg },
  skeletonCheck: { width: 20, height: 20, borderRadius: 5, marginTop: 12, marginRight: space.md },
  skeletonBody: { flex: 1, gap: 8, paddingVertical: 13, paddingRight: space.lg, borderBottomWidth: StyleSheet.hairlineWidth, minHeight: 46 },
  skeletonTitle: { height: 15, borderRadius: 6 },
  skeletonMeta: { height: 11, borderRadius: 5 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.sm, padding: space.xxl, minHeight: 240 },
  emptyCompact: { alignItems: 'center', gap: space.sm },
  emptyWithArt: { paddingVertical: space.xl },
  emptyArt: { marginBottom: space.xs },
  emptyIcon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', marginBottom: space.sm },
  emptyAction: { marginTop: space.sm },
  segmented: { flexDirection: 'row', borderRadius: radius.lg, padding: 3, gap: 2 },
  segmentGrid: { flexDirection: 'column' },
  segmentRow: { flexDirection: 'row', gap: 2 },
  segment: {
    minWidth: 0, minHeight: 38, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5,
  },
  tallSegment: { minHeight: 48 },
  equalSegment: { flex: 1, paddingHorizontal: 4 },
  fittedStrip: { flexGrow: 1, flexShrink: 0 },
  wrappedStrip: { flexWrap: 'wrap' },
  fittedSegment: { flexGrow: 1, flexShrink: 0, paddingHorizontal: space.md / 2 },
  segmentFill: { borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
  sheet: {
    borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, paddingHorizontal: space.lg, paddingTop: space.sm, flexShrink: 1,
  },
  handleArea: { paddingTop: 8, minHeight: 36 },
  handleAreaUntitled: { paddingTop: 8, paddingBottom: space.md, minHeight: 36, justifyContent: 'center' },
  grabber: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, marginBottom: space.md, opacity: 0.45 },
  grabberUntitled: { marginBottom: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52 },
  rowLabel: { flex: 1, minWidth: 0 },
  rowDetail: { flexShrink: 1, maxWidth: '45%', textAlign: 'right' },
  selectBox: { borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
});
