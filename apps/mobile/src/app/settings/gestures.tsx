import { useMemo, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { Button, Chip, Segmented, Txt } from '@/components/ui';
import { useNewTaskDate } from '@/data/session';
import { useProjects } from '@/data/tasks';
import { useScreenContext } from '@/features/keyboard';
import { SWIPE_BUTTON_1_OPTIONS, SWIPE_BUTTON_2_OPTIONS, SWIPE_RIGHT_OPTIONS } from '@/features/settings/labels';
import { DEFAULT_QUICK_ADD_PRESETS, groupDefaults, groupIsDefault, MAX_QUICK_ADD_PRESETS } from '@/features/settings/prefs';
import { setPersonalPrefs, usePersonalPrefs } from '@/features/settings/prefsStore';
import { ChoiceBlock, ResetDefaults, SettingsGroup, SettingsPage, ToggleRow } from '@/features/settings/SettingsKit';
import { haptic, setHapticsEnabled, useHapticsEnabled } from '@/lib/haptics';
import type { NewTaskDate } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { fontFamily, radius, space, useTheme } from '@/theme';

/** 빠른 추가 · 제스처: what a new task starts with, what swiping a task does, and touch feedback. */
export default function GestureSettings() {
  const { colors } = useTheme();
  const prefs = usePersonalPrefs();
  const hapticsOn = useHapticsEnabled();
  const [newTaskDate, setNewTaskDate] = useNewTaskDate();
  const { data: projects } = useProjects();
  const [presetInput, setPresetInput] = useState('');
  useScreenContext('settings');

  const sortedProjects = useMemo(() => (projects ?? []).slice().sort((a, b) => a.position - b.position), [projects]);
  // A default list that was deleted reads as 미분류.
  const activeProjectId = !prefs.quickAddDefaultProjectId ? null
    : !projects || sortedProjects.some((project) => project.id === prefs.quickAddDefaultProjectId) ? prefs.quickAddDefaultProjectId : null;
  const presetsAreDefault = prefs.quickAddPresets.length === DEFAULT_QUICK_ADD_PRESETS.length
    && prefs.quickAddPresets.every((item, index) => item === DEFAULT_QUICK_ADD_PRESETS[index]);

  const addPreset = () => {
    const token = presetInput.trim().slice(0, 40);
    if (!token) return;
    if (prefs.quickAddPresets.includes(token)) {
      showToast('이미 등록된 칩입니다.');
      return;
    }
    if (prefs.quickAddPresets.length >= MAX_QUICK_ADD_PRESETS) {
      showToast(`빠른 입력 칩은 최대 ${MAX_QUICK_ADD_PRESETS}개까지 등록할 수 있습니다.`);
      return;
    }
    haptic.tap();
    setPersonalPrefs({ quickAddPresets: [...prefs.quickAddPresets, token] });
    setPresetInput('');
  };

  return (
    <SettingsPage title="빠른 추가 · 제스처">
      <SettingsGroup title="빠른 추가">
        <View style={styles.block}>
          <Txt variant="body">기본 마감일</Txt>
          <Segmented<NewTaskDate>
            value={newTaskDate} onChange={setNewTaskDate}
            options={[
              { value: 'today', label: '오늘', icon: 'sun' },
              { value: 'none', label: '없음', icon: 'list' },
            ]} />
        </View>
        <View style={styles.block}>
          <Txt variant="body">기본 목록</Txt>
          <View style={styles.chips}>
            <Chip label="미분류" selected={activeProjectId === null} onPress={() => setPersonalPrefs({ quickAddDefaultProjectId: null })} />
            {sortedProjects.map((project) => (
              <Chip
                key={project.id} label={project.name} icon="hash" selected={activeProjectId === project.id}
                onPress={() => setPersonalPrefs({ quickAddDefaultProjectId: project.id })} />
            ))}
          </View>
        </View>
        <ToggleRow
          label="연속 추가" description="켜 두면 할 일을 추가한 뒤에도 입력창이 열려 있어요."
          value={prefs.quickAddKeepOpen} onValueChange={(quickAddKeepOpen) => setPersonalPrefs({ quickAddKeepOpen })} />
        <View style={styles.block}>
          <View style={styles.labelRow}>
            <Txt variant="body">빠른 입력 칩</Txt>
            <Txt variant="caption" tone="faint" tabular>{prefs.quickAddPresets.length}/{MAX_QUICK_ADD_PRESETS}</Txt>
          </View>
          {prefs.quickAddPresets.length > 0 ? (
            <View style={styles.chips}>
              {prefs.quickAddPresets.map((token) => (
                <Chip
                  key={token} icon="x" label={token} tone="set" accessibilityLabel={`${token} 칩 빼기`}
                  onPress={() => setPersonalPrefs({ quickAddPresets: prefs.quickAddPresets.filter((item) => item !== token) })} />
              ))}
            </View>
          ) : (
            <Txt variant="small" tone="faint">등록된 칩 없음</Txt>
          )}
          <View style={styles.presetInputRow}>
            <TextInput
              value={presetInput} onChangeText={setPresetInput} onSubmitEditing={addPreset} returnKeyType="done" maxLength={40}
              accessibilityLabel="빠른 입력 칩 추가" placeholder="#업무, 오후 2시, 15분간" placeholderTextColor={colors.textFaint}
              style={[styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text, fontFamily }]} />
            <Button
              label="추가" kind="secondary" style={styles.addBtn} onPress={addPreset}
              disabled={!presetInput.trim() || prefs.quickAddPresets.length >= MAX_QUICK_ADD_PRESETS} />
          </View>
          {!presetsAreDefault ? (
            <Button
              label="기본 칩 복원" kind="ghost" icon="rotate-ccw" style={styles.resetPresets}
              onPress={() => setPersonalPrefs({ quickAddPresets: [...DEFAULT_QUICK_ADD_PRESETS] })} />
          ) : null}
        </View>
      </SettingsGroup>

      <SettingsGroup title="할 일 스와이프">
        <ChoiceBlock
          label="오른쪽 스와이프" options={SWIPE_RIGHT_OPTIONS} value={prefs.swipeLeft}
          description="바로 실행되고, 실행 취소할 수 있어요."
          onChange={(swipeLeft) => setPersonalPrefs({ swipeLeft })} />
        <ChoiceBlock
          label="왼쪽 스와이프 · 첫 번째 버튼" options={SWIPE_BUTTON_1_OPTIONS} value={prefs.swipeRightPrimary}
          disabled={prefs.swipeRightSecondary === 'none' ? [] : [prefs.swipeRightSecondary as typeof prefs.swipeRightPrimary]}
          onChange={(swipeRightPrimary) => setPersonalPrefs({ swipeRightPrimary })} />
        <ChoiceBlock
          label="왼쪽 스와이프 · 두 번째 버튼" options={SWIPE_BUTTON_2_OPTIONS} value={prefs.swipeRightSecondary}
          disabled={prefs.swipeRightPrimary === 'none' ? [] : [prefs.swipeRightPrimary as typeof prefs.swipeRightSecondary]}
          description="첫 번째 버튼과 같은 동작은 고를 수 없어요."
          onChange={(swipeRightSecondary) => setPersonalPrefs({ swipeRightSecondary })} />
      </SettingsGroup>

      <SettingsGroup title="촉감">
        <ToggleRow
          label="진동 피드백" value={hapticsOn}
          onValueChange={(next) => {
            setHapticsEnabled(next);
            if (next) haptic.tap();
          }} />
      </SettingsGroup>

      <ResetDefaults
        screen="빠른 추가 · 제스처"
        items={['기본 마감일', '기본 목록', '연속 추가', '빠른 입력 칩', '스와이프', '진동 피드백']}
        isDefault={groupIsDefault({ ...prefs, quickAddDefaultProjectId: activeProjectId }, 'gestures') && newTaskDate === 'today' && hapticsOn}
        onReset={() => {
          setPersonalPrefs(groupDefaults('gestures'));
          if (newTaskDate !== 'today') setNewTaskDate('today');
          setHapticsEnabled(true);
          showToast('빠른 추가 · 제스처를 기본값으로 되돌렸습니다.');
        }} />
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  block: { gap: space.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  presetInputRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  input: { flex: 1, borderRadius: radius.md, paddingHorizontal: space.md, minHeight: 42, fontSize: 14 },
  addBtn: { minHeight: 42, paddingHorizontal: space.md },
  resetPresets: { alignSelf: 'flex-start', minHeight: 36, paddingHorizontal: space.sm },
});
