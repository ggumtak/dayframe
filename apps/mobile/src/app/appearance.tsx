import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AileyCheer } from '@/components/AileyCheer';
import { Checkbox } from '@/components/Checkbox';
import { Chip, Divider, Icon, Segmented, Txt } from '@/components/ui';
import { useScreenContext } from '@/features/keyboard';
import { accentPalette, DEFAULT_ACCENT, MODE_LABELS } from '@/features/settings/palettes';
import { COMPLETION_EFFECTS, COMPLETION_LABELS, type CompletionEffect, type Density, groupDefaults, groupIsDefault, type TimeFormat } from '@/features/settings/prefs';
import { setPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { ResetDefaults, SettingsGroup, SettingsPage } from '@/features/settings/SettingsKit';
import { PriorityMark } from '@/features/tasks/PriorityMark';
import { redrawWidgets } from '@/features/widget/render';
import { formatTime } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { sayDone } from '@/lib/say';
import { ACCENTS, type AccentId, DEFAULT_MODE, radius, space, type ThemeMode, useTheme } from '@/theme';

import widgetQuickAdd from '../../modules/widget-quick-add';

// Mirrors TaskRow's DENSITY_METRICS so the live preview matches actual list rows.
const DENSITY_METRICS: Record<Density, { paddingVertical: number; gap: number; minHeight: number }> = {
  compact: { paddingVertical: 7, gap: 1, minHeight: 40 },
  default: { paddingVertical: 11, gap: 2, minHeight: 46 },
  comfortable: { paddingVertical: 14, gap: 4, minHeight: 52 },
};

/** 테마 및 화면: light or dark, accent colour and list density, with a live preview drawn by the real components. */
export default function Appearance() {
  const { colors, isDark, mode, setMode, accent, setAccent } = useTheme();
  const prefs = usePersonalPrefs();
  useScreenContext('settings');

  const applyAccent = (id: AccentId) => {
    setAccent(id);
    const chosen = accentPalette(id);
    try {
      widgetQuickAdd?.setAccentColor(chosen.light.accent, chosen.dark.accent);
    } catch {
      // Safe no-op on web or builds without the native overlay module.
    }
    setTimeout(() => {
      void redrawWidgets();
    }, 80);
  };

  return (
    <SettingsPage title="화면 테마 · 표시">
      <SettingsGroup title="화면 테마">
        <Segmented<ThemeMode> wrap
          value={mode} onChange={setMode}
          options={[
            { value: 'system', label: MODE_LABELS.system, icon: 'smartphone' },
            { value: 'light', label: MODE_LABELS.light, icon: 'sun' },
            { value: 'dark', label: MODE_LABELS.dark, icon: 'moon' },
          ]} />
      </SettingsGroup>

      <SettingsGroup title="강조색">
        <View style={styles.swatchRow} accessibilityRole="radiogroup">
          {ACCENTS.map((palette) => {
            const selected = palette.id === accent;
            const fill = accentPalette(palette.id)[isDark ? 'dark' : 'light'].accent;
            return (
              <Pressable
                key={palette.id} accessibilityRole="radio" accessibilityLabel={palette.label} accessibilityState={{ selected, checked: selected }}
                onPress={() => {
                  if (!selected) haptic.tap();
                  applyAccent(palette.id);
                }}
                style={({ pressed }) => [styles.swatch, pressed && { opacity: 0.7 }]}>
                <View style={[styles.ring, { borderColor: selected ? colors.text : 'transparent' }]}>
                  <View style={[styles.dot, { backgroundColor: fill }]}>
                    {selected ? <Icon name="check" size={16} color={colors.onAccent} /> : null}
                  </View>
                </View>
                <Txt variant="caption" tone={selected ? 'default' : 'muted'} style={[{ textAlign: 'center' }, selected ? { fontWeight: '700' } : undefined]}>
                  {palette.label}
                </Txt>
              </Pressable>
            );
          })}
        </View>
      </SettingsGroup>

      <SettingsGroup title="화면 간격">
        <Segmented<Density> wrap
          value={prefs.density}
          onChange={(density) => setPersonalPrefs({ density })}
          options={[
            { value: 'compact', label: '좁게' },
            { value: 'default', label: '기본' },
            { value: 'comfortable', label: '여유롭게' },
          ]} />
      </SettingsGroup>

      <SettingsGroup title="완료 효과">
        <Segmented<CompletionEffect> wrap value={prefs.completionEffect}
          onChange={completionEffect => setPersonalPrefs({ completionEffect })}
          options={COMPLETION_EFFECTS.map(value => ({ value, label: COMPLETION_LABELS[value] }))} />
      </SettingsGroup>

      <SettingsGroup title="미리보기">
        <Preview density={prefs.density} timeFormat={prefs.timeFormat} />
      </SettingsGroup>

      <ResetDefaults
        screen="화면 테마 · 표시"
        items={['화면 테마', '강조색', '화면 간격', '완료 효과']}
        isDefault={mode === DEFAULT_MODE && accent === DEFAULT_ACCENT && groupIsDefault(prefs, 'appearance')}
        onReset={() => {
          setMode(DEFAULT_MODE);
          applyAccent(DEFAULT_ACCENT);
          setPersonalPrefs(groupDefaults('appearance'));
          sayDone('화면 테마 · 표시 설정을 기본값으로 되돌렸어요.');
        }}
      />
    </SettingsPage>
  );
}

/** A live sample of theme, accent and density using the app's own components. */
function Preview({ density, timeFormat }: { density: Density; timeFormat: TimeFormat }) {
  const [done, setDone] = useState(false);
  const [cheers, setCheers] = useState(0);
  const [doneSecond, setDoneSecond] = useState(false);
  const metrics = DENSITY_METRICS[density];
  const { completionEffect } = usePersonalPrefs();

  return (
    <>
      <View>
        <View style={[styles.previewRow, { paddingVertical: metrics.paddingVertical, minHeight: metrics.minHeight }]}>
          <Checkbox checked={done} priority={1} label="미리보기 할 일 완료" onPress={() => { if (!done) setCheers(c => c + 1); setDone(!done); }} />
          <View style={{ flex: 1, gap: metrics.gap }}>
            <Txt variant="taskTitle" tone={done ? 'faint' : 'default'} style={done ? { textDecorationLine: 'line-through' } : undefined}>
              <PriorityMark priority={1} muted={done} />장보기 목록 정리하기
            </Txt>
            <Txt variant="small" tone="muted">{formatTime(18 * 60, timeFormat)}</Txt>
          </View>
        </View>
        <Divider inset={34} />
        <View style={[styles.previewRow, { paddingVertical: metrics.paddingVertical, minHeight: metrics.minHeight }]}>
          <Checkbox checked={doneSecond} priority={3} label="두 번째 미리보기 할 일 완료" onPress={() => { if (!doneSecond) setCheers(c => c + 1); setDoneSecond(!doneSecond); }} />
          <View style={{ flex: 1, gap: metrics.gap }}>
            <Txt variant="taskTitle" tone={doneSecond ? 'faint' : 'default'} style={doneSecond ? { textDecorationLine: 'line-through' } : undefined}>
              <PriorityMark priority={3} muted={doneSecond} />주간 돌아보기 쓰기
            </Txt>
            <Txt variant="small" tone="muted">{formatTime(21 * 60, timeFormat)}</Txt>
          </View>
        </View>
      </View>
      <View style={styles.previewMeta}>
        <Chip label="집안일" icon="hash" selected />
        <Chip label="예정" icon="calendar" />
        {completionEffect === 'ailey' ? (
          <View style={{ marginLeft: 'auto' }}>
            <AileyCheer key={cheers} size={60} />
          </View>
        ) : null}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  swatchRow: { flexDirection: 'row', justifyContent: 'space-between' },
  swatch: { flex: 1, alignItems: 'center', gap: 6, minHeight: 64 },
  ring: { width: 44, height: 44, borderRadius: radius.pill, borderWidth: 1.25, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 34, height: 34, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  previewRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  previewMeta: { flexDirection: 'row', alignItems: 'center', gap: space.xs, flexWrap: 'wrap' },
});
