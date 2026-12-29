import { type ReactNode, useRef, useState } from 'react';
import { ScrollView, type ScrollViewInstance, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ScreenKeyboardAvoid } from '@/components/ScreenKeyboardAvoid';
import { Button, Header, IconButton, safeBack, Screen, Txt } from '@/components/ui';
import { space } from '@/theme';

import * as copy from './copy';
import type { ResolutionTarget } from './resolutionDraft';
import { saying } from './saying';
import { Suggestion } from './Suggestion';
import { ResolutionPicker } from './TodayResolution';

/** One quiet page over the app: a close button, the words, and what to do with them at the bottom. */
export function SayingScreen({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) {
  const insets = useSafeAreaInsets();
  const scroll = useRef<ScrollViewInstance>(null);
  return (
    <Screen>
      <Header title={title} left={<IconButton name="x" label="닫기" onPress={safeBack} />} />
      <ScreenKeyboardAvoid scroll={scroll}>
        <ScrollView ref={scroll} style={styles.fill} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">{children}</ScrollView>
        {footer ? <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, space.md) }]}>{footer}</View> : null}
      </ScreenKeyboardAvoid>
    </Screen>
  );
}

/** Where a screen about the 다짐 has none to show. */
export function NoResolution({ target }: { target: ResolutionTarget }) {
  const [picking, setPicking] = useState(false);
  return (
    <>
      <Txt tone="muted">{copy.none}</Txt>
      <Suggestion target={target} />
      <Button label={copy.choose} kind="secondary" onPress={() => setPicking(true)} />
      {picking ? <ResolutionPicker onExited={() => setPicking(false)} /> : null}
    </>
  );
}

/** The 다짐 as the page's own voice, or muted above a question about it. */
export function Saying({ text, muted }: { text: string; muted?: boolean }) {
  return <Txt tone={muted ? 'muted' : 'default'} style={[saying, muted ? styles.quiet : styles.loud]}>{text}</Txt>;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { flexGrow: 1, padding: space.lg, gap: space.lg },
  footer: { paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.sm },
  quiet: { lineHeight: 26 },
  loud: { fontSize: 24, lineHeight: 36 },
});
