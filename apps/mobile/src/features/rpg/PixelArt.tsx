// Animated crisp pixel-art SVG components for Hero Avatar (with equipment, mount & pet), Pets, Bosses, Eggs, and Chests.
import { memo, useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Rect } from 'react-native-svg';

import { useMotion } from '@/theme';

import type { EquipmentSlot, PetSpeciesId, PotionId, Rarity, RpgClassId } from './catalog';
import { petStageForGrowth } from './catalog';
import type { OwnedPet } from './engine';
import {
  BACKDROP_THEMES,
  bossSpriteRects,
  chestSpriteRects,
  eggSpriteRects,
  heroSpriteRects,
  petSpriteRects,
  type PixelRect,
} from './sprites';

function PixelSvg({
  rects,
  gridW,
  gridH,
  size,
}: {
  rects: readonly PixelRect[];
  gridW: number;
  gridH: number;
  size: number;
}) {
  const height = Math.round((size * gridH) / gridW);
  return (
    <Svg width={size} height={height} viewBox={`0 0 ${gridW} ${gridH}`}>
      {rects.map((r, i) => (
        <Rect key={i} x={r.x} y={r.y} width={r.w ?? 1} height={r.h ?? 1} fill={r.fill} />
      ))}
    </Svg>
  );
}

/** Habitica-style framed Hero stage: scenic pixel backdrop + legendary mount + hero + hopping companion pet! */
export const HeroAvatarView = memo(function HeroAvatarView({
  classId,
  equipped,
  activePet,
  activeMount,
  size = 64,
  animated = true,
  fainted = false,
}: {
  classId: RpgClassId;
  equipped: Record<EquipmentSlot, string>;
  activePet?: OwnedPet | null;
  activeMount?: OwnedPet | null;
  size?: number;
  animated?: boolean;
  fainted?: boolean;
}) {
  const { reduced } = useMotion();
  const bob = useSharedValue(0);
  const petBob = useSharedValue(0);

  useEffect(() => {
    if (!animated || reduced) {
      cancelAnimation(bob);
      cancelAnimation(petBob);
      bob.set(0);
      petBob.set(0);
      return;
    }
    bob.set(withRepeat(withSequence(withTiming(-2, { duration: 900 }), withTiming(0, { duration: 900 })), -1, false));
    petBob.set(withRepeat(withSequence(withTiming(-3.5, { duration: 680 }), withTiming(0, { duration: 680 })), -1, false));
    return () => {
      cancelAnimation(bob);
      cancelAnimation(petBob);
    };
  }, [animated, reduced, bob, petBob]);

  const heroMotion = useAnimatedStyle(() => ({
    transform: [{ translateY: bob.value }, ...(fainted ? [{ rotate: '-18deg' }] : [])],
    opacity: fainted ? 0.65 : 1,
  }));
  const petMotion = useAnimatedStyle(() => ({
    transform: [{ translateY: petBob.value }],
  }));

  const bg = BACKDROP_THEMES[equipped.backdrop] ?? BACKDROP_THEMES.b_tavern;
  const heroRects = useMemo(() => heroSpriteRects(classId, equipped), [classId, equipped]);
  const petRects = useMemo(
    () => (activePet ? petSpriteRects(activePet.species, activePet.potion, petStageForGrowth(activePet.growth)) : null),
    [activePet],
  );
  const mountRects = useMemo(
    () => (activeMount ? petSpriteRects(activeMount.species, activeMount.potion, 3) : null),
    [activeMount],
  );

  const heroPx = Math.round(size * 0.72);
  const petPx = Math.round(size * 0.44);
  const mountPx = Math.round(size * 0.68);

  return (
    <View style={[styles.stage, { width: size, height: size, borderRadius: Math.round(size * 0.18) }]}>
      <Svg width={size} height={size} viewBox="0 0 16 16" style={StyleSheet.absoluteFill}>
        <Rect x={0} y={0} width={16} height={7} fill={bg.skyTop} />
        <Rect x={0} y={7} width={16} height={5} fill={bg.skyBot} />
        <Rect x={0} y={12} width={16} height={4} fill={bg.ground} />
        <Rect x={2} y={2} width={1} height={1} fill={bg.stars} />
        <Rect x={13} y={1} width={1} height={1} fill={bg.stars} />
        <Rect x={10} y={4} width={1} height={1} fill={bg.stars} />
        <Rect x={4} y={5} width={1} height={1} fill={bg.stars} />
      </Svg>

      {mountRects ? (
        <View style={[styles.mountLayer, { bottom: Math.round(size * 0.04) }]}>
          <PixelSvg rects={mountRects} gridW={12} gridH={12} size={mountPx} />
        </View>
      ) : null}

      <Animated.View style={[styles.heroLayer, { bottom: mountRects ? Math.round(size * 0.14) : Math.round(size * 0.06) }, heroMotion]}>
        <PixelSvg rects={heroRects} gridW={16} gridH={16} size={heroPx} />
      </Animated.View>

      {petRects ? (
        <Animated.View style={[styles.petLayer, { right: Math.round(size * 0.04), bottom: Math.round(size * 0.05) }, petMotion]}>
          <PixelSvg rects={petRects} gridW={12} gridH={12} size={petPx} />
        </Animated.View>
      ) : null}
    </View>
  );
});

export const PetSpriteView = memo(function PetSpriteView({
  species,
  potion,
  stage = 0,
  size = 48,
  animated = false,
}: {
  species: PetSpeciesId;
  potion: PotionId;
  stage?: 0 | 1 | 2 | 3;
  size?: number;
  animated?: boolean;
}) {
  const { reduced } = useMotion();
  const bob = useSharedValue(0);

  useEffect(() => {
    if (!animated || reduced) {
      cancelAnimation(bob);
      bob.set(0);
      return;
    }
    bob.set(withRepeat(withSequence(withTiming(-3, { duration: 640 }), withTiming(0, { duration: 640 })), -1, false));
    return () => cancelAnimation(bob);
  }, [animated, reduced, bob]);

  const style = useAnimatedStyle(() => ({ transform: [{ translateY: bob.value }] }));
  const rects = useMemo(() => petSpriteRects(species, potion, stage), [species, potion, stage]);

  return (
    <Animated.View style={style}>
      <PixelSvg rects={rects} gridW={12} gridH={12} size={size} />
    </Animated.View>
  );
});

export const BossSpriteView = memo(function BossSpriteView({
  bossIndex,
  size = 76,
  hitPulse = 0,
}: {
  bossIndex: number;
  size?: number;
  hitPulse?: number;
}) {
  const { reduced } = useMotion();
  const bob = useSharedValue(0);
  const shake = useSharedValue(0);

  useEffect(() => {
    if (reduced) {
      cancelAnimation(bob);
      bob.set(0);
      return;
    }
    bob.set(withRepeat(withSequence(withTiming(-3, { duration: 850 }), withTiming(0, { duration: 850 })), -1, false));
    return () => cancelAnimation(bob);
  }, [reduced, bob]);

  useEffect(() => {
    if (!hitPulse || reduced) return;
    shake.set(
      withSequence(
        withTiming(-6, { duration: 55 }),
        withTiming(6, { duration: 55 }),
        withTiming(-4, { duration: 55 }),
        withTiming(0, { duration: 55 }),
      ),
    );
  }, [hitPulse, reduced, shake]);

  const anim = useAnimatedStyle(() => ({
    transform: [{ translateY: bob.value }, { translateX: shake.value }],
  }));

  const rects = useMemo(() => bossSpriteRects(bossIndex), [bossIndex]);

  return (
    <Animated.View style={anim}>
      <PixelSvg rects={rects} gridW={16} gridH={12} size={size} />
    </Animated.View>
  );
});

export const EggSpriteView = memo(function EggSpriteView({ species, size = 36 }: { species: PetSpeciesId; size?: number }) {
  const rects = useMemo(() => eggSpriteRects(species), [species]);
  return <PixelSvg rects={rects} gridW={12} gridH={10} size={size} />;
});

export const ChestSpriteView = memo(function ChestSpriteView({
  open = false,
  rarity = 'common',
  size = 34,
}: {
  open?: boolean;
  rarity?: Rarity;
  size?: number;
}) {
  const rects = useMemo(() => chestSpriteRects(open, rarity), [open, rarity]);
  return <PixelSvg rects={rects} gridW={12} gridH={9} size={size} />;
});

const styles = StyleSheet.create({
  stage: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mountLayer: {
    position: 'absolute',
    left: 2,
  },
  heroLayer: {
    position: 'absolute',
    left: 3,
  },
  petLayer: {
    position: 'absolute',
  },
});
