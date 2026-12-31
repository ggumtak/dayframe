import { memo, useEffect } from 'react';
import { AppState } from 'react-native';

import { useSession } from '@/data/session';
import { takeDiaryNotes } from '@/features/diary/widgetNotes';
import { usePersonalPrefs } from '@/features/settings/prefsStore';

import widget from '../../../modules/widget-quick-add';

/** Takes what the 관찰일기 widget wrote into the diary: when the app opens, comes back, or is running behind. Renders nothing. */
export const DiaryBridge = memo(function DiaryBridge() {
  const { dayStartHour } = usePersonalPrefs();
  const account = useSession().account?.id;
  useEffect(() => {
    if (!widget || !account) return;
    const take = () => { void takeDiaryNotes(account, dayStartHour); };
    take();
    const written = widget.addListener('onDiaryNote', take);
    const app = AppState.addEventListener('change', (state) => { if (state === 'active') take(); });
    return () => { written.remove(); app.remove(); };
  }, [account, dayStartHour]);
  return null;
});
