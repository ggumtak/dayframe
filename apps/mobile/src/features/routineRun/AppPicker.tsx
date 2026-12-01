import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, TextInput } from 'react-native';

import { Row, Sheet, Txt } from '@/components/ui';
import { fontFamily, radius, space, useTheme } from '@/theme';

import guard, { type InstalledApp } from '../../../modules/focus-app-guard';

/** The apps on this phone, by name, with a field to narrow them down. */
export function AppPickerSheet({ visible, title, selected, onPick, onClose }: {
  visible: boolean; title: string;
  /** Packages shown as chosen. */
  selected?: readonly string[];
  onPick: (app: InstalledApp) => void; onClose: () => void;
}) {
  const { colors } = useTheme();
  const [query, setQuery] = useState('');
  // Read when the sheet opens: an app installed a minute ago is there.
  const apps = useMemo<InstalledApp[]>(() => {
    if (!visible) return [];
    try {
      return guard?.listApps?.() ?? [];
    } catch {
      return [];
    }
  }, [visible]);
  const needle = query.trim().toLowerCase();
  const shown = needle ? apps.filter((app) => app.label.toLowerCase().includes(needle)) : apps;
  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      <TextInput
        value={query} onChangeText={setQuery} placeholder="앱 이름" placeholderTextColor={colors.textFaint}
        accessibilityLabel="앱 이름으로 찾기" autoCorrect={false}
        style={[styles.search, { backgroundColor: colors.surfaceMuted, color: colors.text }]} />
      <ScrollView style={{ maxHeight: 360 }} keyboardShouldPersistTaps="handled">
        {shown.map((app) => (
          <Row
            key={app.package} label={app.label}
            trailing={selected?.includes(app.package) ? <Txt variant="small" tone="accent">선택됨</Txt> : undefined}
            onPress={() => onPick(app)} />
        ))}
        {apps.length ? null : <Txt tone="muted">Android 앱의 새 버전에서 고를 수 있어요.</Txt>}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  search: { minHeight: 44, borderRadius: radius.md, paddingHorizontal: space.md, marginBottom: space.sm, fontFamily, fontSize: 16 },
});
