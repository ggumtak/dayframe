import { router } from 'expo-router';
import { useLayoutEffect } from 'react';
import { Platform } from 'react-native';

import { AiIconButton } from '@/components/AiIcon';

import { DEFAULT_TAB_BAR } from '../settings/tabBar';
import { appGuide, type ScreenOrigin } from './appGuide';
import { AI_ROUTES } from './routes';

// Keep just the last focused screen, never the contents of an editor or an arbitrary route query.
// Capture before blur clears the selection. No account data is persisted or placed in a deep link.
let origin: ScreenOrigin = { screen: 'app' };
export function assistantSource(): ScreenOrigin { return origin; }

export function useAssistantSource(focused: boolean, source: ScreenOrigin) {
  useLayoutEffect(() => {
    if (focused) origin = source;
  }, [focused, source]);
}

export function useAssistantRoute(segments: readonly string[]) {
  const path = '/' + segments.join('/').replace(/\/index$/, '');
  useLayoutEffect(() => {
    if (/^\/(\(tabs\)|assistant|task)(\/|$)/.test(path) || path === '/habit/[id]') return;
    origin = { screen: appGuide(DEFAULT_TAB_BAR, Platform.OS === 'android').find(item => item.route === path)?.id ?? 'app' };
  }, [path]);
  useLayoutEffect(() => () => { origin = { screen: 'app' }; }, []);
}

export function AssistantButton({ onOpen }: { onOpen?: () => void }) {
  return <AiIconButton onPress={() => { onOpen?.(); router.push(AI_ROUTES.hub); }} />;
}
