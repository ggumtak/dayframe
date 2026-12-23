import { Platform } from 'react-native';

import { showToast } from './toast';

/** Android 13+ shows its own clipboard banner, so only show a copy toast on older Android and web. */
export function showCopied(message: string): void {
  if (Platform.OS === 'android' && Number(Platform.Version) >= 33) return;
  showToast(message, { why: 'unseen' });
}
