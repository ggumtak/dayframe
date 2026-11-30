// Retro-modern 2D side-view animated Pixel RPG Battle Arena for Quest HQ.
// Auto-plays earned task/habit boss attacks on entry, animates live class skill cinematics, and lets players replay combat!
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, type TextStyle, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';

import { Icon, Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { radius, space, type, useTheme } from '@/theme';

import { bossForIndex, CLASS_BY_ID } from './catalog';
import type { BattleLogEntry, BattleVfxStyle } from './engine';
import { BossSpriteView, HeroAvatarView } from './PixelArt';
import { rpgConsumeBattleHits, useRpgState, useRpgStats } from './store';

interface ActivePlayback {
  key: number;
  entry: BattleLogEntry;
  practice?: boolean;
}

export const BattleScene = memo(function BattleScene({
  liveTrigger,
}: {
  /** Fresh skill cast or external battle event triggered directly from BattleView. */
  liveTrigger?: { key: number; entry: BattleLogEntry } | null;
}) {
  const { colors } = useTheme();
  const rpg = useRpgState();
  const stats = useRpgStats();
  const cls = CLASS_BY_ID.get(rpg.classId);
  const boss = bossForIndex(rpg.bossIndex);
  const activePet = rpg.activePetKey ? rpg.pets[rpg.activePetKey] : null;
  const activeMount = rpg.activeMountKey ? rpg.pets[rpg.activeMountKey] : null;

  const bossPct = Math.max(0, Math.min(100, (rpg.bossHp / boss.maxHp) * 100));
  const heroHpPct = Math.max(0, Math.min(100, stats.maxHp > 0 ? (rpg.hp / stats.maxHp) * 100 : 100));

  const [playback, setPlayback] = useState<ActivePlayback | null>(null);
  const [hitPulse, setHitPulse] = useState(0);
  const [replaying, setReplaying] = useState(false);

  const playKeyRef = useRef(0);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  // Animated values for 60fps RPG combat choreography
  const heroX = useSharedValue(0);
  const heroScale = useSharedValue(1);
  const bossX = useSharedValue(0);
  const stageShake = useSharedValue(0);
  const vfxOpacity = useSharedValue(0);
  const vfxScale = useSharedValue(0.6);
  const projX = useSharedValue(-72);
  const projOpacity = useSharedValue(0);
  const popupY = useSharedValue(0);
  const popupOpacity = useSharedValue(0);
  const popupScale = useSharedValue(0.7);
  const auraOpacity = useSharedValue(0);
  const auraScale = useSharedValue(0.7);

  const clearTimers = useCallback(() => {
    for (const t of timersRef.current) clearTimeout(t);
    timersRef.current = [];
  }, []);

  useEffect(() => () => clearTimers(), [clearTimers]);

  const animateEntry = useCallback((entry: BattleLogEntry, practice = false) => {
    playKeyRef.current += 1;
    const key = playKeyRef.current;
    setPlayback({ key, entry, practice });

    const isBuffOnly = entry.kind === 'skill_buff' || (entry.damage <= 0 && entry.kind !== 'boss_defeated');
    const isRanged = entry.style === 'magic' || entry.style === 'holy';

    if (isBuffOnly) {
      // Hero radiant buff/heal cast animation
      heroScale.value = withSequence(
        withTiming(1.12, { duration: 150 }),
        withTiming(1, { duration: 240 }),
      );
      auraOpacity.value = withSequence(
        withTiming(1, { duration: 120 }),
        withDelay(320, withTiming(0, { duration: 260 })),
      );
      auraScale.value = withSequence(
        withTiming(0.75, { duration: 1 }),
        withTiming(1.35, { duration: 540, easing: Easing.out(Easing.cubic) }),
      );
      popupOpacity.value = withSequence(
        withTiming(1, { duration: 90 }),
        withDelay(450, withTiming(0, { duration: 240 })),
      );
      popupY.value = withSequence(
        withTiming(0, { duration: 1 }),
        withTiming(-20, { duration: 680, easing: Easing.out(Easing.cubic) }),
      );
      popupScale.value = withSequence(
        withTiming(1.15, { duration: 140 }),
        withTiming(1, { duration: 180 }),
      );
      return;
    }

    if (isRanged) {
      // Cast pose -> projectile rockets across arena -> explosion on Boss!
      heroScale.value = withSequence(
        withTiming(1.1, { duration: 110 }),
        withTiming(1, { duration: 200 }),
      );
      projOpacity.value = withSequence(
        withTiming(1, { duration: 40 }),
        withDelay(200, withTiming(0, { duration: 80 })),
      );
      projX.value = withSequence(
        withTiming(-74, { duration: 1 }),
        withTiming(66, { duration: 240, easing: Easing.in(Easing.quad) }),
      );
    } else {
      // Melee / Shadow dash-lunge across stage!
      heroX.value = withSequence(
        withTiming(-10, { duration: 70 }),
        withTiming(78, { duration: 150, easing: Easing.out(Easing.cubic) }),
        withDelay(70, withTiming(0, { duration: 240, easing: Easing.inOut(Easing.quad) })),
      );
      heroScale.value = withSequence(
        withDelay(90, withTiming(1.12, { duration: 100 })),
        withTiming(1, { duration: 200 }),
      );
    }

    const impactDelay = isRanged ? 210 : 150;
    const hitTimer = setTimeout(() => {
      setHitPulse((p) => p + 1);
      if (entry.isCrit || entry.kind === 'boss_defeated') haptic.medium();
      else haptic.light();
    }, impactDelay);
    timersRef.current.push(hitTimer);

    // Boss knockback + stage micro-shake
    bossX.value = withDelay(
      impactDelay,
      withSequence(
        withTiming(14, { duration: 60 }),
        withTiming(-10, { duration: 60 }),
        withTiming(7, { duration: 55 }),
        withTiming(0, { duration: 75 }),
      ),
    );
    if (entry.isCrit || entry.kind === 'boss_defeated') {
      stageShake.value = withDelay(
        impactDelay,
        withSequence(
          withTiming(-5, { duration: 45 }),
          withTiming(5, { duration: 45 }),
          withTiming(-3, { duration: 45 }),
          withTiming(0, { duration: 55 }),
        ),
      );
    }

    // Impact slash / explosion VFX
    vfxOpacity.value = withDelay(
      impactDelay,
      withSequence(
        withTiming(1, { duration: 55 }),
        withDelay(210, withTiming(0, { duration: 170 })),
      ),
    );
    vfxScale.value = withDelay(
      impactDelay,
      withSequence(
        withTiming(0.55, { duration: 1 }),
        withTiming(1.22, { duration: 180, easing: Easing.out(Easing.back(1.6)) }),
        withTiming(1.0, { duration: 160 }),
      ),
    );

    // Floating damage popup
    popupOpacity.value = withDelay(
      impactDelay,
      withSequence(
        withTiming(1, { duration: 70 }),
        withDelay(460, withTiming(0, { duration: 240 })),
      ),
    );
    popupY.value = withDelay(
      impactDelay,
      withSequence(
        withTiming(0, { duration: 1 }),
        withTiming(-22, { duration: 720, easing: Easing.out(Easing.cubic) }),
      ),
    );
    popupScale.value = withDelay(
      impactDelay,
      withSequence(
        withTiming(entry.isCrit ? 1.32 : 1.12, { duration: 120 }),
        withTiming(1, { duration: 180 }),
      ),
    );
  }, [
    auraOpacity,
    auraScale,
    bossX,
    heroScale,
    heroX,
    popupOpacity,
    popupScale,
    popupY,
    projOpacity,
    projX,
    stageShake,
    vfxOpacity,
    vfxScale,
  ]);

  const playSequence = useCallback((entries: BattleLogEntry[], practice = false) => {
    if (entries.length === 0) return;
    clearTimers();
    setReplaying(true);
    entries.forEach((entry, idx) => {
      const t = setTimeout(() => {
        animateEntry(entry, practice);
      }, idx * 820);
      timersRef.current.push(t);
    });
    const endTimer = setTimeout(() => {
      setReplaying(false);
    }, entries.length * 820 + 200);
    timersRef.current.push(endTimer);
  }, [animateEntry, clearTimers]);

  // Auto-play queued boss attacks earned on Today/Habits/Focus/Diary when opening Quest HQ!
  useEffect(() => {
    if (rpg.unseenBattleHits.length === 0) return;
    const queued = [...rpg.unseenBattleHits];
    rpgConsumeBattleHits();
    const startTimer = setTimeout(() => {
      playSequence(queued, false);
    }, 260);
    timersRef.current.push(startTimer);
  }, [rpg.unseenBattleHits, playSequence]);

  // Live skill cast cinematic triggered immediately from BattleView!
  const lastLiveKeyRef = useRef<number>(0);
  useEffect(() => {
    if (!liveTrigger || liveTrigger.key === lastLiveKeyRef.current) return;
    lastLiveKeyRef.current = liveTrigger.key;
    clearTimers();
    animateEntry(liveTrigger.entry, false);
  }, [liveTrigger, animateEntry, clearTimers]);

  const handleReplayOrPractice = () => {
    haptic.tap();
    const recentAttacks = rpg.battleLog.slice(-3);
    if (recentAttacks.length > 0) {
      playSequence(recentAttacks, false);
      return;
    }
    const style: BattleVfxStyle = rpg.classId === 'mage'
      ? 'magic'
      : rpg.classId === 'rogue'
        ? 'shadow'
        : rpg.classId === 'healer'
          ? 'holy'
          : 'slash';
    playSequence([{
      id: `practice_${Date.now()}`,
      kind: 'attack',
      label: '연습 일격 (할 일을 완료하면 실전 타격!)',
      emoji: cls?.emoji ?? '⚔️',
      damage: stats.bossDamageBase,
      isCrit: false,
      bossName: boss.name,
      style,
      atMs: Date.now(),
    }], true);
  };

  const stageStyle = useAnimatedStyle(() => ({ transform: [{ translateX: stageShake.value }] }));
  const heroAnimStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: heroX.value }, { scale: heroScale.value }],
  }));
  const bossAnimStyle = useAnimatedStyle(() => ({ transform: [{ translateX: bossX.value }] }));
  const vfxAnimStyle = useAnimatedStyle(() => ({
    opacity: vfxOpacity.value,
    transform: [{ scale: vfxScale.value }],
  }));
  const projAnimStyle = useAnimatedStyle(() => ({
    opacity: projOpacity.value,
    transform: [{ translateX: projX.value }],
  }));
  const popupAnimStyle = useAnimatedStyle(() => ({
    opacity: popupOpacity.value,
    transform: [{ translateY: popupY.value }, { scale: popupScale.value }],
  }));
  const auraAnimStyle = useAnimatedStyle(() => ({
    opacity: auraOpacity.value,
    transform: [{ scale: auraScale.value }],
  }));

  const currentStyle = playback?.entry.style ?? 'slash';
  const vfxColor = currentStyle === 'magic'
    ? colors.rpgHeaderMp
    : currentStyle === 'shadow'
      ? colors.boss
      : currentStyle === 'holy'
        ? colors.rpgHeaderXp
        : colors.rpgHeaderGold;

  const isBuffPopup = playback && (playback.entry.kind === 'skill_buff' || (playback.entry.damage <= 0 && playback.entry.kind !== 'boss_defeated'));
  const popupText = !playback
    ? ''
    : playback.entry.kind === 'boss_defeated'
      ? '🏆 BOSS KO!'
      : playback.practice
        ? `연습 -${playback.entry.damage}`
        : isBuffPopup
          ? (playback.entry.heal ? `+${playback.entry.heal} HP!` : `✨ ${playback.entry.label}!`)
          : playback.entry.isCrit
            ? `💥 -${playback.entry.damage} CRIT!`
            : `-${playback.entry.damage}`;

  const recentLogs = [...rpg.battleLog].reverse().slice(0, 3);

  return (
    <View style={styles.container}>
      {/* Animated 2D Side-View Retro RPG Battle Stage */}
      <Animated.View
        style={[
          styles.stage,
          { backgroundColor: colors.rpgHeader, borderColor: colors.rpgHeaderBorder },
          stageStyle,
        ]}>
        {/* Layered SVG Arena Backdrop (sky stars, moon/crystal halo, stone floor tiles) */}
        <Svg
          width="100%"
          height="100%"
          viewBox="0 0 360 184"
          preserveAspectRatio="none"
          style={StyleSheet.absoluteFill}
          pointerEvents="none">
          {/* Arcane ceiling glow */}
          <Circle cx="180" cy="48" r="70" fill={colors.rpgHeaderAlt} opacity={0.55} />
          <Circle cx="180" cy="44" r="34" fill={colors.rpgHeaderBorder} opacity={0.35} />
          {/* Pixel stars */}
          <Rect x="28" y="34" width="3" height="3" fill={colors.rpgHeaderGold} opacity={0.8} />
          <Rect x="78" y="24" width="2.5" height="2.5" fill={colors.rpgHeaderText} opacity={0.65} />
          <Rect x="136" y="36" width="2.5" height="2.5" fill={colors.rpgHeaderGem} opacity={0.75} />
          <Rect x="228" y="28" width="3" height="3" fill={colors.rpgHeaderGold} opacity={0.7} />
          <Rect x="296" y="40" width="2.5" height="2.5" fill={colors.rpgHeaderText} opacity={0.6} />
          <Rect x="330" y="24" width="3" height="3" fill={colors.rpgHeaderMp} opacity={0.7} />
          {/* Twin dungeon pillars */}
          <Rect x="16" y="42" width="14" height="92" fill={colors.rpgHeaderAlt} opacity={0.7} />
          <Rect x="330" y="42" width="14" height="92" fill={colors.rpgHeaderAlt} opacity={0.7} />
          {/* Arena floor */}
          <Rect x="0" y="132" width="360" height="52" fill={colors.rpgHeaderAlt} />
          <Line x1="0" y1="132" x2="360" y2="132" stroke={colors.rpgHeaderBorder} strokeWidth="2" />
          {/* Pixel floor grid accents */}
          <Rect x="24" y="142" width="44" height="6" rx="2" fill={colors.rpgHeaderBorder} opacity={0.45} />
          <Rect x="116" y="150" width="52" height="6" rx="2" fill={colors.rpgHeaderBorder} opacity={0.35} />
          <Rect x="218" y="144" width="48" height="6" rx="2" fill={colors.rpgHeaderBorder} opacity={0.4} />
          <Rect x="292" y="152" width="44" height="6" rx="2" fill={colors.rpgHeaderBorder} opacity={0.45} />
          {/* Fighter ground shadows */}
          <Rect x="44" y="140" width="66" height="10" rx="5" fill={colors.rpgHeader} opacity={0.65} />
          <Rect x="244" y="140" width="76" height="10" rx="5" fill={colors.rpgHeader} opacity={0.65} />
        </Svg>

        {/* Overhead Arena HUD: Hero vs Boss */}
        <View style={styles.topHud}>
          <View style={styles.hudSide}>
            <Text style={[type.caption as TextStyle, styles.hudName, { color: colors.rpgHeaderText }]} numberOfLines={1}>
              Lv.{rpg.level} {cls?.name ?? '전사'}
            </Text>
            <View style={[styles.hudTrack, { backgroundColor: colors.rpgHeaderAlt }]}>
              <View style={[styles.hudFill, { width: `${heroHpPct}%`, backgroundColor: colors.rpgHeaderHp }]} />
            </View>
          </View>

          <View
            style={[
              styles.vsBadge,
              { backgroundColor: rpg.combo >= 2 ? colors.combo : colors.rpgHeaderAlt, borderColor: colors.rpgHeaderBorder },
            ]}>
            <Text style={[type.caption as TextStyle, styles.vsText, { color: rpg.combo >= 2 ? colors.onAccent : colors.rpgHeaderGold }]}>
              {rpg.combo >= 2 ? `🔥${rpg.combo}콤보` : 'VS'}
            </Text>
          </View>

          <View style={[styles.hudSide, { alignItems: 'flex-end' }]}>
            <Text style={[type.caption as TextStyle, styles.hudName, { color: colors.rpgHeaderGold }]} numberOfLines={1}>
              #{boss.stage} {boss.name}
            </Text>
            <View style={[styles.hudTrack, { backgroundColor: colors.rpgHeaderAlt }]}>
              <View style={[styles.hudFill, { width: `${bossPct}%`, backgroundColor: colors.boss }]} />
            </View>
          </View>
        </View>

        {/* Fighters Row */}
        <View style={styles.fightersRow}>
          {/* Left: Hero + Aura Buff Ring */}
          <View style={styles.fighterSlot}>
            <Animated.View pointerEvents="none" style={[styles.auraOverlay, auraAnimStyle]}>
              <Svg width={94} height={94} viewBox="0 0 94 94">
                <Circle cx="47" cy="47" r="38" fill="none" stroke={vfxColor} strokeWidth="4" strokeDasharray="8 6" />
                <Circle cx="47" cy="47" r="28" fill={vfxColor} opacity={0.22} />
              </Svg>
            </Animated.View>
            <Animated.View style={heroAnimStyle}>
              <HeroAvatarView
                classId={rpg.classId}
                equipped={rpg.equipped}
                activePet={activePet}
                activeMount={activeMount}
                size={76}
                fainted={rpg.fainted}
              />
            </Animated.View>
            {isBuffPopup ? (
              <Animated.View pointerEvents="none" style={[styles.popupBox, popupAnimStyle]}>
                <Text style={[type.smallStrong as TextStyle, styles.popupText, { color: colors.rpgHeaderXp, textShadowColor: colors.rpgHeader }]}>
                  {popupText}
                </Text>
              </Animated.View>
            ) : null}
          </View>

          {/* Center: Flying Projectile Layer */}
          <Animated.View pointerEvents="none" style={[styles.projectile, projAnimStyle]}>
            <Svg width={36} height={36} viewBox="0 0 36 36">
              <Circle cx="18" cy="18" r="12" fill={vfxColor} opacity={0.35} />
              <Circle cx="18" cy="18" r="7" fill={vfxColor} />
              <Circle cx="20" cy="16" r="3" fill={colors.rpgHeaderText} />
            </Svg>
          </Animated.View>

          {/* Right: Boss + Impact Slash/Explosion VFX + Damage Number */}
          <View style={styles.fighterSlot}>
            <Animated.View style={bossAnimStyle}>
              <BossSpriteView bossIndex={rpg.bossIndex} size={80} hitPulse={hitPulse} />
            </Animated.View>

            {/* Impact VFX Overlay */}
            <Animated.View pointerEvents="none" style={[styles.vfxOverlay, vfxAnimStyle]}>
              <Svg width={92} height={92} viewBox="0 0 92 92">
                {currentStyle === 'shadow' ? (
                  <>
                    <Path d="M16 18 L76 74" stroke={vfxColor} strokeWidth="7" strokeLinecap="round" />
                    <Path d="M76 18 L16 74" stroke={colors.rpgHeaderText} strokeWidth="5" strokeLinecap="round" />
                  </>
                ) : currentStyle === 'magic' ? (
                  <>
                    <Circle cx="46" cy="46" r="28" fill={vfxColor} opacity={0.3} />
                    <Path d="M46 8 L52 38 L84 46 L52 54 L46 84 L40 54 L8 46 L40 38 Z" fill={vfxColor} />
                    <Circle cx="46" cy="46" r="10" fill={colors.rpgHeaderText} />
                  </>
                ) : currentStyle === 'holy' ? (
                  <>
                    <Rect x="34" y="4" width="24" height="84" rx="12" fill={vfxColor} opacity={0.38} />
                    <Rect x="41" y="4" width="10" height="84" rx="5" fill={colors.rpgHeaderText} opacity={0.85} />
                  </>
                ) : (
                  <>
                    <Path d="M14 70 Q44 38 78 14" stroke={vfxColor} strokeWidth="8" strokeLinecap="round" fill="none" />
                    <Path d="M22 76 Q50 46 82 24" stroke={colors.rpgHeaderText} strokeWidth="4" strokeLinecap="round" fill="none" />
                  </>
                )}
              </Svg>
            </Animated.View>

            {/* Arcade Floating Damage Number */}
            {!isBuffPopup && playback ? (
              <Animated.View pointerEvents="none" style={[styles.popupBox, popupAnimStyle]}>
                <Text
                  style={[
                    type.bodyStrong as TextStyle,
                    styles.popupText,
                    {
                      textShadowColor: colors.rpgHeader,
                      color: playback.entry.kind === 'boss_defeated'
                        ? colors.rpgHeaderGold
                        : playback.entry.isCrit
                          ? colors.rpgHeaderXp
                          : colors.rpgHeaderHp,
                    },
                  ]}>
                  {popupText}
                </Text>
              </Animated.View>
            ) : null}
          </View>
        </View>

        {/* Bottom Live Combat Caption Bar */}
        <View style={[styles.captionBar, { backgroundColor: colors.rpgHeader }]}>
          <Text style={[type.caption as TextStyle, { color: colors.rpgHeaderText, flex: 1 }]} numberOfLines={1}>
            {playback
              ? `${playback.entry.emoji} ${playback.entry.label}${playback.practice ? '' : playback.entry.damage > 0 ? ` → -${playback.entry.damage} 피해!` : ''}`
              : '⚔️ 오늘 할 일·습관 완료 또는 아래 스킬로 보스를 공격하세요!'}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={rpg.battleLog.length > 0 ? '최근 전투 장면 재생' : '연습 공격 보기'}
            disabled={replaying}
            onPress={handleReplayOrPractice}
            style={({ pressed }) => [
              styles.replayBtn,
              { backgroundColor: colors.rpgHeaderAlt, opacity: replaying ? 0.55 : pressed ? 0.78 : 1 },
            ]}>
            <Icon name="play" size={11} color={colors.rpgHeaderGold} />
            <Text style={[type.caption as TextStyle, { color: colors.rpgHeaderGold, fontWeight: '800' }]}>
              {rpg.battleLog.length > 0 ? '전투 재생' : '연습 공격'}
            </Text>
          </Pressable>
        </View>
      </Animated.View>

      {/* Compact Recent Battle Log Ticker */}
      {recentLogs.length > 0 ? (
        <View style={[styles.logBox, { backgroundColor: colors.surfaceMuted, borderColor: colors.border }]}>
          {recentLogs.map((item) => (
            <View key={item.id} style={styles.logRow}>
              <Txt variant="caption" style={{ flex: 1 }} numberOfLines={1}>
                {item.emoji} {item.label}
              </Txt>
              <Txt
                variant="caption"
                style={{
                  color: item.kind === 'boss_defeated'
                    ? colors.gold
                    : item.damage > 0
                      ? (item.isCrit ? colors.combo : colors.boss)
                      : colors.success,
                  fontWeight: '800',
                }}
                tabular>
                {item.kind === 'boss_defeated'
                  ? '토벌 성공!'
                  : item.damage > 0
                    ? `-${item.damage}${item.isCrit ? ' CRIT' : ''}`
                    : item.heal
                      ? `+${item.heal} HP`
                      : '버프 발동'}
              </Txt>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    gap: space.sm,
  },
  stage: {
    height: 184,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    overflow: 'hidden',
    justifyContent: 'space-between',
  },
  topHud: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingTop: space.sm,
  },
  hudSide: {
    flex: 1,
    gap: 3,
  },
  hudName: {
    fontWeight: '800',
  },
  hudTrack: {
    width: '100%',
    height: 6,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  hudFill: {
    height: '100%',
    borderRadius: radius.pill,
  },
  vsBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  vsText: {
    fontWeight: '900',
    fontSize: 10,
  },
  fightersRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    position: 'relative',
  },
  fighterSlot: {
    width: 92,
    height: 92,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  projectile: {
    position: 'absolute',
    left: '50%',
    marginLeft: -18,
    top: '50%',
    marginTop: -22,
    zIndex: 4,
  },
  vfxOverlay: {
    position: 'absolute',
    width: 92,
    height: 92,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 5,
  },
  auraOverlay: {
    position: 'absolute',
    width: 94,
    height: 94,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  popupBox: {
    position: 'absolute',
    top: 12,
    alignSelf: 'center',
    zIndex: 6,
  },
  popupText: {
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  captionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: 6,
    opacity: 0.96,
  },
  replayBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  logBox: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  logRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
});
