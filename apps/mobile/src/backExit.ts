// Runs before Expo Router loads (index.ts), so every other Back listener is asked first (lib/backExit.ts).
import { AccessibilityInfo, AppState, BackHandler, Platform } from 'react-native';

import { installBackExit } from '@/lib/backExit';

if (Platform.OS === 'android') installBackExit(BackHandler, AppState, AccessibilityInfo);
