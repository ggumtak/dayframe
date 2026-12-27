import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { Button, Icon, IconButton, Row, Sheet, Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { fontFamily, radius, space, useTheme } from '@/theme';

import guard, { type InstalledApp } from '../../../modules/focus-app-guard';

/** The apps on this phone, by name, with a field to narrow them down. */
export function AppPickerSheet({ visible, title, selected, multi = false, onPick, onClose }: {
  visible: boolean; title: string;
  /** Packages shown as chosen. */
  selected?: readonly string[];
  /** Multi-select mode: keeps the sheet open on pick and shows a 완료 button. */
  multi?: boolean;
  onPick: (app: InstalledApp) => void; onClose: () => void;
}) {
  const { colors } = useTheme();
  const [query, setQuery] = useState('');
  const [wasVisible, setWasVisible] = useState(visible);

  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (!visible && query) setQuery('');
  }

  const handleClose = () => {
    setQuery('');
    onClose();
  };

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
    <Sheet visible={visible} onClose={handleClose} title={title}>
      <View style={[styles.searchBox, { backgroundColor: colors.surfaceMuted }]}>
        <Icon name="search" size={16} color={colors.textFaint} />
        <TextInput
          value={query} onChangeText={setQuery} placeholder="앱 이름" placeholderTextColor={colors.textFaint}
          accessibilityLabel="앱 이름으로 찾기" autoCorrect={false}
          style={[styles.searchInput, { color: colors.text }]} />
        {query ? (
          <IconButton
            name="x" label="검색어 지우기" size={16} color={colors.textMuted}
            onPress={() => {
              haptic.tap();
              setQuery('');
            }}
            style={styles.clearBtn} />
        ) : null}
      </View>
      <ScrollView style={{ maxHeight: 360 }} keyboardShouldPersistTaps="handled">
        {shown.map((app) => (
          <Row
            key={app.package} label={app.label}
            trailing={selected?.includes(app.package) ? <Txt variant="small" tone="accent">선택됨</Txt> : undefined}
            onPress={() => onPick(app)} />
        ))}
        {!apps.length ? (
          <Txt tone="muted" style={styles.empty}>Android 앱의 새 버전에서 고를 수 있어요.</Txt>
        ) : !shown.length ? (
          <Txt tone="muted" style={styles.empty}>검색 결과가 없어요.</Txt>
        ) : null}
      </ScrollView>
      {multi ? <Button label="완료" kind="secondary" onPress={handleClose} style={{ marginTop: space.sm }} /> : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  searchBox: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44,
    borderRadius: radius.md, paddingLeft: space.md, paddingRight: space.xs, marginBottom: space.sm,
  },
  searchInput: { flex: 1, minHeight: 44, fontFamily, fontSize: 16 },
  clearBtn: { width: 32, height: 32 },
  empty: { paddingVertical: space.md },
});
