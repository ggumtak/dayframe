import { SHORTCUT_SECTIONS, ShortcutRow, useScreenContext } from '@/features/keyboard';
import { setPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { SettingsGroup, SettingsPage, ToggleRow } from '@/features/settings/SettingsKit';

/** 키보드 단축키: single-letter shortcuts on or off, and every shortcut the app knows. */
export default function KeyboardSettings() {
  const prefs = usePersonalPrefs();
  useScreenContext('settings');
  return (
    <SettingsPage title="키보드 단축키">
      <SettingsGroup title="단축키 동작" note="끄면 N, Q, / 같은 한 글자 단축키만 꺼져요.">
        <ToggleRow
          label="단일 키 단축키" value={prefs.singleKeyShortcuts}
          onValueChange={(singleKeyShortcuts) => setPersonalPrefs({ singleKeyShortcuts })} />
      </SettingsGroup>
      {SHORTCUT_SECTIONS.map((section) => (
        <SettingsGroup key={section.id} title={section.title} list>
          {section.items.map((entry, index) => (
            <ShortcutRow key={`${section.id}-${entry.label}-${index}`} entry={entry} showDivider={index > 0} />
          ))}
        </SettingsGroup>
      ))}
    </SettingsPage>
  );
}
