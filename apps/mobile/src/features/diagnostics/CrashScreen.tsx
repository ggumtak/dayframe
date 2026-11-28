import * as Clipboard from 'expo-clipboard';
import type { ErrorBoundaryProps } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Button, Icon, Screen, Txt } from '@/components/ui';
import { space, ThemeProvider, useTheme } from '@/theme';

import { versionLines } from './appInfo';
import { recordError } from './errorLog';
import { describeError } from './log';

/** Everything the owner needs to report the crash: versions, time, message and the whole stack. */
function crashReport(error: Error): string {
  const { message } = describeError(error);
  const stack = typeof error.stack === 'string' ? error.stack.split('\n').slice(0, 40).join('\n') : '';
  return ['Dayframe 오류', ...versionLines(), new Date().toISOString(), '', message, stack].join('\n').trim();
}

function CrashBody({ error, retry }: ErrorBoundaryProps) {
  const { colors } = useTheme();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    recordError(error, 'crash', '화면 오류');
  }, [error]);
  // A crash during start-up would otherwise stay behind the splash screen.
  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  const copy = async () => {
    try {
      await Clipboard.setStringAsync(crashReport(error));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Screen>
      <View style={styles.body}>
        <View style={[styles.icon, { backgroundColor: colors.surfaceMuted }]}>
          <Icon name="alert-circle" size={26} color={colors.textMuted} />
        </View>
        <Txt variant="heading" style={styles.center} accessibilityRole="header">문제가 생겼습니다</Txt>
        <View style={styles.actions}>
          <Button label="다시 시도" icon="rotate-cw" onPress={() => void retry()} />
          <Button label={copied ? '복사했습니다' : '오류 복사'} kind="secondary" icon={copied ? 'check' : 'copy'} onPress={() => void copy()} />
        </View>
      </View>
    </Screen>
  );
}

/**
 * The root `ErrorBoundary` (expo-router): shown instead of the app when rendering throws. It sits outside the root
 * layout's providers, so it brings its own theme and safe-area context.
 */
export function CrashScreen(props: ErrorBoundaryProps) {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <CrashBody {...props} />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xxl },
  icon: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', marginBottom: space.xs },
  center: { textAlign: 'center' },
  actions: { alignSelf: 'stretch', gap: space.sm, marginTop: space.lg },
});
