import { useCallback, useEffect, useState } from 'react';
import { AppState, Image, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Button, Segmented, Txt } from '@/components/ui';
import { dailyResolution } from '@/features/insights/daily';
import { insights, resolutionSelection } from '@/features/insights/store';
import { LinkRow, SettingsGroup, SettingsPage } from '@/features/settings/SettingsKit';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { EVENING_HOUR } from '@/features/widget/resolution';
import { useLogicalTodayKey } from '@/lib/clock';
import { deviceTimeZone } from '@/lib/dates';
import { showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

import resolutionWall, { type LockScreenState } from '../../../modules/resolution-wall';

const WIDTH = 540;

/** The 다짐 as the lock screen's picture: a look at it, whose background, and one button to put it up or stop. */
export default function LockScreenScreen() {
  insights.useValue();
  resolutionSelection.useValue();
  const { dayStartHour } = usePersonalPrefs();
  const text = dailyResolution(useLogicalTodayKey(dayStartHour, deviceTimeZone()))?.text ?? null;
  const [state, setState] = useState<LockScreenState | null>(() => resolutionWall?.lockScreen() ?? null);
  const [photo, setPhoto] = useState(!!state?.photo);
  const [busy, setBusy] = useState(false);
  // Counts the photos picked here, so the preview is drawn again for another one.
  const [picked, setPicked] = useState(0);
  const refresh = useCallback(() => setState(resolutionWall?.lockScreen() ?? null), []);
  // Whatever the lock screen was still to get is drawn before the first preview, one after the other.
  const [settled, setSettled] = useState(false);
  const drawn = useCallback(() => { refresh(); setSettled(true); }, [refresh]);
  const known = [insights.useHydrated(), resolutionSelection.useHydrated()].every(Boolean);
  useEffect(() => {
    const app = AppState.addEventListener('change', (next) => { if (next === 'active') refresh(); });
    return () => app.remove();
  }, [refresh]);

  if (!resolutionWall || !state || (!state.supported && !state.on)) {
    return (
      <SettingsPage title="잠금화면 다짐">
        <Txt tone="muted">이 휴대폰에서는 앱이 잠금화면 배경을 바꿀 수 없어요.</Txt>
      </SettingsPage>
    );
  }
  const wall = resolutionWall;

  const run = async (work: () => Promise<unknown>, failure: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
    } catch {
      showToast(failure, { tone: 'error' });
    } finally {
      setBusy(false);
      refresh();
    }
  };
  const putUp = () => run(async () => {
    await wall.show(text, dayStartHour, EVENING_HOUR);
    await wall.usePhoto(photo);
    if (!await wall.turnOn()) throw new Error('refused');
  }, '잠금화면에 적용하지 못했어요. 다시 시도해 주세요.');
  const choose = (own: boolean, another = false) => run(async () => {
    if (own && (another || !state.hasPhoto)) {
      if (!await wall.pickPhoto()) return;
      setPicked((count) => count + 1);
    }
    setPhoto(own);
    await wall.usePhoto(own);
  }, '사진을 열지 못했어요. 다른 사진을 골라 주세요.');

  const showing = state.on && !state.replaced && !state.refused;
  // Without a 다짐 none belongs there any more.
  const leftOver = known && settled && text === null ? state.shown : null;
  // There whenever it is on, whatever else is missing: without a 다짐 the next one chosen would change the lock screen again.
  const stop = state.on ? <Button label="그만 쓰기" kind="secondary" disabled={busy}
    onPress={() => run(() => wall.turnOff(), '변경 내용이 저장되지 않아 잠금화면이 계속 바뀌어요. 다시 시도해 주세요.')} /> : null;
  if (!state.supported) {
    return (
      <SettingsPage title="잠금화면 다짐">
        <Txt tone="muted">이 휴대폰에서는 앱이 잠금화면 배경을 바꿀 수 없어요.</Txt>
        {stop}
      </SettingsPage>
    );
  }
  return (
    <SettingsPage title="잠금화면 다짐">
      <Preview text={text ?? leftOver} photo={photo} version={picked} onDrawn={drawn} />
      {text === null ? (
        <>
          <SettingsGroup list>
            <LinkRow icon="sun" label="다짐 고르러 가기" detail="아직 고른 다짐이 없어요." href="/diary?section=insight" navigate />
          </SettingsGroup>
          {stop}
        </>
      ) : (
        <View style={styles.choices}>
          <Segmented value={photo ? 'photo' : 'wall'} onChange={(value) => { if ((value === 'photo') !== photo) void choose(value === 'photo'); }}
            options={[{ value: 'wall', label: '창문 빛' }, { value: 'photo', label: '내 사진' }]} />
          {photo ? <Button label="사진 바꾸기" kind="ghost" disabled={busy} onPress={() => choose(true, true)} /> : null}
          {showing ? null : <Button label={state.on ? '다시 적용하기' : '잠금화면에 적용하기'} kind="primary" disabled={busy} onPress={putUp} />}
          {stop}
          <Txt variant="small" tone="muted">{
            showing ? (photo ? '다짐을 바꾸면 사진 위 글도 함께 바뀌어요.' : '다짐을 바꾸면 배경도 함께 바뀌어요. 빛은 하루에 한 번 조금씩 옮겨 가요.')
              : state.refused ? '잠금화면에 적용하지 못했어요. 다시 시도해 주세요.'
              : (state.on ? '잠금화면을 다른 배경으로 바꾸셔서 그대로 두었어요. ' : '')
                + '적용하면 지금 잠금화면 배경이 바뀌고, 홈 화면은 그대로예요. 안드로이드에서는 앱이 원래 배경을 저장해 둘 수 없어, 되돌리려면 직접 다시 골라야 해요.'
          }</Txt>
        </View>
      )}
      {state.ours && (!state.on || leftOver !== null) ? (
        <SettingsGroup list note={state.on ? '잠금화면 다짐 배경을 지우지 못했어요. 휴대폰 설정에서 다른 배경을 골라 주세요.'
          : '이제 자동으로 바뀌지 않아요. 마지막 배경은 잠금화면에 그대로 남아 있어요.'}>
          <LinkRow icon="home" label="홈 화면 배경으로 맞추기" disabled={busy}
            onPress={() => run(async () => { if (!await wall.clearPicture()) throw new Error('still there'); }, '잠금화면 다짐 배경을 지우지 못했어요. 휴대폰 설정에서 다른 배경을 골라 주세요.')} />
          <LinkRow icon="image" label="휴대폰에서 배경 고르기" external onPress={() => { try { wall.openWallpapers(); } catch { /* No such screen on this phone. */ } }} />
        </SettingsGroup>
      ) : null}
    </SettingsPage>
  );
}

function Preview({ text, photo, version, onDrawn }: { text: string | null; photo: boolean; version: number; onDrawn: () => void }) {
  const { colors } = useTheme();
  const { width, height } = useWindowDimensions();
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    let left = false;
    void resolutionWall?.preview(text, photo, WIDTH).then((next) => {
      if (left) return;
      setUri(next);
      onDrawn();
    }).catch(() => {});
    return () => { left = true; };
  }, [text, photo, version, onDrawn]);
  const ratio = Math.min(width, height) / Math.max(width, height);
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={'다짐이 적힌 잠금화면 미리보기' + (text ? `: ${text}` : '')}
      style={[styles.preview, { aspectRatio: ratio, backgroundColor: colors.surfaceMuted, borderColor: colors.border }]}>
      {uri ? <Image source={{ uri }} resizeMode="cover" fadeDuration={0} style={StyleSheet.absoluteFill} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  preview: { height: 380, maxWidth: '100%', alignSelf: 'center', borderRadius: radius.sheet, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  choices: { gap: space.md, paddingHorizontal: space.xs },
});
