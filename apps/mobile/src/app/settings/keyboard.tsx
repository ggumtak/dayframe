import { View } from 'react-native';

import { SHORTCUT_SECTIONS, ShortcutSectionBlock, useScreenContext } from '@/features/keyboard';
import { setPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { SettingsGroup, SettingsPage, ToggleRow } from '@/features/settings/SettingsKit';
import { space } from '@/theme';

/** 키보드 단축키: single-letter shortcuts on or off, and every shortcut the app knows. */
export default function KeyboardSettings() {
  const prefs = usePersonalPrefs();
  useScreenContext('settings');
  return (
    <SettingsPage title="키보드 단축키">
      <SettingsGroup note="끄면 N, Q, / 같은 한 글자 단축키만 꺼져요.">
        <ToggleRow
          label="단일 키 단축키" value={prefs.singleKeyShortcuts}
          onValueChange={(singleKeyShortcuts) => setPersonalPrefs({ singleKeyShortcuts })} />
      </SettingsGroup>
      <View style={{ gap: space.lg }}>
        {SHORTCUT_SECTIONS.map((section) => <ShortcutSectionBlock key={section.id} section={section} isCurrent={false} />)}
      </View>
    </SettingsPage>
  );
}
