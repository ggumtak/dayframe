import { type ReactNode, type Ref, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View, type ViewInstance } from 'react-native';

import { Divider, Icon, type IconName, Txt } from '@/components/ui';
import { KEY_PRIORITY, matchesCombo, useKeyHandler } from '@/features/keyboard';
import { elevation, radius, useTheme } from '@/theme';

import { AlternativesPicker, type Picker } from './AlternativesPicker';
import { styles } from './Controls';
import { menuPlacement } from './placement';

export type MenuItem = {
  icon: IconName; label: string; detail?: string; danger?: boolean; divider?: boolean;
} & ({ run(): void; items?: undefined } | { run?: undefined; /** Its own page of the menu. */ items: MenuItem[] });
type Menu = { viewport: string; items: MenuItem[]; page?: MenuItem; anchor: ViewInstance; position: ReturnType<typeof menuPlacement> };
export type OverlayHandle = {
  menu(anchor: ViewInstance, items: MenuItem[]): void;
  pick(picker: Picker): void;
  dismissMenu(): boolean;
  dismissPicker(): boolean;
};

function focus(node: ViewInstance | null) {
  if (!node) return;
  if (Platform.OS === 'web') node.focus();
  else AccessibilityInfo.sendAccessibilityEvent(node, 'focus');
}

// Local state keeps both overlays independent of the virtualized list. The
// children element stays identical when the menu opens or focus moves.
export function ExerciseOverlay({ ref, children, scale, focused, live, apply, swap }: {
  ref: Ref<OverlayHandle>; children: ReactNode; scale: number; focused: boolean; live: boolean;
  apply: (picker: Picker, name: string, save: boolean, reuse: boolean) => void; swap: (picker: Picker) => void;
}) {
  const frame = useRef<ViewInstance>(null);
  const [menu, setMenu] = useState<Menu>();
  const [picker, pick] = useState<Picker>();
  const { width, height } = useWindowDimensions();
  const viewport = [width, height, scale].join('/');
  const request = useRef(0);
  if (menu && (!focused || menu.viewport !== viewport)) setMenu(undefined);
  if (picker && !focused) pick(undefined);
  const invalidate = useCallback(() => { request.current++; }, []);
  useLayoutEffect(() => invalidate, [invalidate, viewport, focused]);
  const restore = useRef<ViewInstance>(null);
  useLayoutEffect(() => {
    if (!menu && restore.current) {
      focus(restore.current);
      restore.current = null;
    }
  }, [menu]);
  function turn(page?: MenuItem) { setMenu(now => now && { ...now, page }); }
  /** Back leaves a page of the menu first. */
  function back() {
    if (!menu?.page) return dismissMenu();
    turn();
    return true;
  }
  function dismissMenu() {
    invalidate();
    if (!menu) return false;
    restore.current = menu.anchor;
    setMenu(undefined);
    return true;
  }
  useImperativeHandle(ref, () => ({
    menu(anchor, items) {
      const id = ++request.current;
      anchor.measureInWindow((x, y, width, height) => {
        if (id !== request.current || !width || !height) return;
        frame.current?.measureInWindow((left, top, w, h) => {
          if (id !== request.current || !w || !h) return;
          const position = menuPlacement({ x: left, y: top, width: w, height: h }, { x, y, width, height },
            Math.max(items.length, ...items.map(item => 1 + (item.items?.length ?? 0))), scale);
          setMenu({ viewport, items, anchor, position });
        });
      });
    },
    pick: value => { invalidate(); setMenu(undefined); pick(value); }, dismissMenu: back,
    dismissPicker() {
      if (!picker) return false;
      pick(undefined);
      return true;
    },
  }));
  return <View ref={frame} collapsable={false} style={styles.fill}>
    <View style={styles.fill} accessibilityElementsHidden={!!menu} aria-hidden={!!menu}
      importantForAccessibility={menu ? 'no-hide-descendants' : 'auto'}>{children}</View>
    {menu && <Popover menu={menu} close={dismissMenu} {...{ back, turn }} choose={run => { setMenu(undefined); run(); }} />}
    <AlternativesPicker picker={picker} live={live} close={() => pick(undefined)}
      swap={() => { pick(undefined); if (picker) swap(picker); }}
      apply={(name, save, reuse) => { pick(undefined); if (picker) apply(picker, name, save, reuse); }} />
  </View>;
}

function Popover({ menu, close, back, turn, choose }: {
  menu: Menu; close: () => void; back: () => void; turn: (page: MenuItem) => void; choose: (run: () => void) => void;
}) {
  const { page } = menu;
  const { colors } = useTheme();
  const first = useRef<ViewInstance>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => focus(first.current));
    return () => cancelAnimationFrame(frame);
  }, [page]);
  // The rows of the other page come to stand under the finger. The second press of a double tap must not take one.
  const [ready, settle] = useState<MenuItem>();
  useEffect(() => {
    const timer = setTimeout(() => settle(page), 300);
    return () => clearTimeout(timer);
  }, [page]);
  // Drawn in the screen, not in a Modal, so it has to say it is on top. Otherwise Tab or Ctrl+N would act behind it.
  useKeyHandler(event => {
    if (!matchesCombo(event, 'escape')) return false;
    if (!event.repeat) back();
    return true;
  }, { priority: KEY_PRIORITY.sheet });
  return <View style={StyleSheet.absoluteFill} pointerEvents={ready === page ? 'auto' : 'box-only'} accessibilityViewIsModal onAccessibilityEscape={back}>
    <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="메뉴 닫기" onPress={close} />
    <View style={[{ position: 'absolute', backgroundColor: colors.surfaceElevated, borderColor: colors.border,
      borderWidth: 1, borderRadius: radius.card }, elevation(colors, 2), menu.position]}>
      <ScrollView accessibilityRole="menu" accessibilityLabel="운동 메뉴" keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 5 }} style={{ borderRadius: radius.card }}>
        {page && <Pressable ref={first} accessibilityRole="menuitem" accessibilityLabel={page.label + ', 뒤로'} onPress={back}
          style={({ pressed }) => [styles.line, { gap: 10, paddingHorizontal: 10, paddingVertical: 6,
            backgroundColor: pressed ? colors.surfaceMuted : undefined, borderRadius: radius.md }]}>
          <Icon name="chevron-left" size={17} color={colors.textMuted} />
          <Txt variant="smallStrong" tone="muted" style={styles.fill}>{page.label}</Txt>
        </Pressable>}
        {(page?.items ?? menu.items).map(({ label, detail, icon, run, items, danger, divider }, index, list) => <View key={label}>
          {divider && <Divider style={{ marginVertical: 4 }} />}
          <Pressable ref={index === 0 && !page ? first : undefined} accessibilityRole="menuitem"
            accessibilityLabel={detail ? label + ', ' + detail : label} onPress={() => items ? turn(list[index]) : choose(run)}
            style={({ pressed }) => [styles.line, { gap: 10, paddingHorizontal: 10, paddingVertical: 6,
              backgroundColor: pressed ? colors.surfaceMuted : undefined, borderRadius: radius.md }]}>
            <Icon name={icon} size={17} color={danger ? colors.danger : colors.textMuted} />
            <View style={[styles.wrap, styles.fill, { justifyContent: 'space-between' }]}>
              <Txt tone={danger ? 'danger' : 'default'} style={{ flexShrink: 1, fontSize: 15 }}>{label}</Txt>
              {!!detail && <Txt tabular tone="muted" variant="smallStrong">{detail}</Txt>}
            </View>
            {items && <Icon name="chevron-right" size={17} color={colors.textMuted} />}
          </Pressable>
        </View>)}
      </ScrollView>
    </View>
  </View>;
}
