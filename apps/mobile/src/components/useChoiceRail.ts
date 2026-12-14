import { useCallback, useLayoutEffect, useRef } from 'react';
import type { LayoutChangeEvent, ScrollViewInstance } from 'react-native';

import { space } from '@/theme';

/** Reveal a selection after a deep link, keyboard change or resize, even if layout arrives later. */
export function useChoiceRail(activeIndex: number) {
  const scroll = useRef<ScrollViewInstance>(null);
  const width = useRef(0);
  const positions = useRef(new Map<number, { x: number; width: number }>());
  const selectedIndex = useRef(activeIndex);
  const reveal = useCallback(() => {
    const item = positions.current.get(selectedIndex.current);
    if (!width.current || !item) return;
    const inset = Math.max(0, (width.current - item.width) / 2);
    const fits = item.x + item.width + space.sm <= width.current;
    scroll.current?.scrollTo({ x: fits ? 0 : Math.max(0, item.x - inset), animated: false });
  }, []);
  useLayoutEffect(() => {
    selectedIndex.current = activeIndex;
    reveal();
  }, [activeIndex, reveal]);

  const onLayout = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    width.current = nativeEvent.layout.width;
    reveal();
  }, [reveal]);
  const onItemLayout = useCallback((index: number, { nativeEvent }: LayoutChangeEvent) => {
    positions.current.set(index, nativeEvent.layout);
    if (index === selectedIndex.current) reveal();
  }, [reveal]);

  return { scrollProps: { ref: scroll, onLayout, onContentSizeChange: reveal }, onItemLayout };
}
