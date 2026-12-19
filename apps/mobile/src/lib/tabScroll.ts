import { type RefObject, useEffect } from 'react';

type Listener = (routeName: string) => void;
const listeners = new Set<Listener>();

/** Notifies the active tab screen that the user re-tapped its tab bar icon (scroll-to-top convention). */
export function emitTabReselect(routeName: string): void {
  listeners.forEach((listener) => listener(routeName));
}

/** Scrolls a ScrollView or FlatList ref smoothly back to the top when the user re-taps the currently active tab. */
export function useTabScrollTop(
  routeName: string,
  ref: RefObject<{
    scrollTo?: (opts: { y: number; animated?: boolean }) => void;
    scrollToOffset?: (opts: { offset: number; animated?: boolean }) => void;
  } | null>,
  onReselect?: () => void,
) {
  useEffect(() => {
    const handler: Listener = (name) => {
      if (name !== routeName) return;
      if (onReselect) return onReselect();
      if (ref.current?.scrollToOffset) ref.current.scrollToOffset({ offset: 0, animated: true });
      else ref.current?.scrollTo?.({ y: 0, animated: true });
    };
    listeners.add(handler);
    return () => {
      listeners.delete(handler);
    };
  }, [routeName, ref, onReselect]);
}
