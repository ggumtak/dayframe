// Quest HQ — Pets & Mounts: Finch-style Adventure, Habitica Egg+Potion Hatchery, 4-Stage Evolution Feeding, 48-Pet Codex!
import { memo, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Button, Card, Chip, Txt } from '@/components/ui';
import { showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

import {
  ADVENTURE_DESTINATIONS,
  DESTINATION_BY_ID,
  HATCHING_POTIONS,
  PET_FOODS,
  PET_SPECIES,
  PET_STAGE_NAMES,
  PET_STAGE_THRESHOLDS,
  petKey,
  type PetSpeciesId,
  petStageForGrowth,
  POTION_BY_ID,
  type PotionId,
  SPECIES_BY_ID,
} from './catalog';
import { petDisplayName } from './engine';
import { EggSpriteView, PetSpriteView } from './PixelArt';
import {
  rpgCompleteAdventure,
  rpgEquipMount,
  rpgEquipPet,
  rpgFeedPet,
  rpgHatchPet,
  rpgStartAdventure,
  useRpgState,
} from './store';

export const PetsView = memo(function PetsView() {
  const { colors } = useTheme();
  const rpg = useRpgState();
  const [selectedDest, setSelectedDest] = useState(ADVENTURE_DESTINATIONS[0].id);
  const [selectedEgg, setSelectedEgg] = useState<PetSpeciesId | null>(null);
  const [selectedPotion, setSelectedPotion] = useState<PotionId | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!rpg.activeAdventure) return;
    const timer = setInterval(() => setNowMs(Date.now()), 20_000);
    return () => clearInterval(timer);
  }, [rpg.activeAdventure]);

  const activePet = rpg.activePetKey ? rpg.pets[rpg.activePetKey] : null;
  const activeSpec = activePet ? SPECIES_BY_ID.get(activePet.species) : null;
  const activeStage = activePet ? petStageForGrowth(activePet.growth) : 0;
  const nextThreshold = activeStage < 3 ? PET_STAGE_THRESHOLDS[activeStage + 1] : PET_STAGE_THRESHOLDS[3];
  const prevThreshold = PET_STAGE_THRESHOLDS[activeStage];
  const stageProgress = activeStage === 3
    ? 100
    : Math.min(100, Math.round(((activePet ? activePet.growth - prevThreshold : 0) / Math.max(1, nextThreshold - prevThreshold)) * 100));

  const ownedEggs = PET_SPECIES.filter((s) => (rpg.eggs[s.id] ?? 0) > 0);
  const ownedPotions = HATCHING_POTIONS.filter((p) => (rpg.potions[p.id] ?? 0) > 0);
  const chosenEgg = selectedEgg && (rpg.eggs[selectedEgg] ?? 0) > 0 ? selectedEgg : ownedEggs[0]?.id ?? null;
  const chosenPotion = selectedPotion && (rpg.potions[selectedPotion] ?? 0) > 0 ? selectedPotion : ownedPotions[0]?.id ?? null;
  const alreadyHatchedPair = !!(chosenEgg && chosenPotion && rpg.pets[petKey(chosenEgg, chosenPotion)]);

  const adv = rpg.activeAdventure;
  const advDest = adv ? DESTINATION_BY_ID.get(adv.destinationId) : null;
  const advDone = !!adv && nowMs >= adv.endsAtMs;
  const advRemMins = adv ? Math.max(0, Math.ceil((adv.endsAtMs - nowMs) / 60_000)) : 0;

  const ownedPetsList = Object.entries(rpg.pets);
  const totalCodex = PET_SPECIES.length * HATCHING_POTIONS.length;

  return (
    <View style={styles.wrap}>
      {/* Finch-Style Daily Pet Adventure */}
      <Card style={[styles.card, { borderColor: advDone || rpg.adventureEnergy >= 100 ? colors.success : colors.border }]}>
        <View style={styles.rowBetween}>
          <Txt variant="eyebrow" style={{ color: colors.success }} accessibilityRole="header">
            🐾 펫 일일 탐험 (할 일 완료 시 35분 단축!)
          </Txt>
          <Txt variant="caption" style={{ color: colors.success, fontWeight: '800' }} tabular>
            {adv ? (advDone ? '귀환 완료!' : `${advRemMins}분 남음`) : `⚡ ${rpg.adventureEnergy}/100`}
          </Txt>
        </View>

        {adv ? (
          <View style={{ gap: space.sm }}>
            <View style={[styles.advBox, { backgroundColor: colors.successSoft }]}>
              <Text style={{ fontSize: 30 }}>{advDest?.emoji ?? '🧭'}</Text>
              <View style={{ flex: 1 }}>
                <Txt variant="bodyStrong">{advDest?.name ?? '모험'} 탐험 {advDone ? '완료!' : '진행 중'}</Txt>
                <Txt variant="caption" tone="muted">
                  {advDone ? '보물과 신비한 모험 이야기를 가져왔어요!' : '일정이나 습관을 완료할 때마다 귀환이 35분 빨라져요.'}
                </Txt>
              </View>
            </View>
            {advDone ? (
              <Button label="🎁 모험 보상 & 일지 열기" icon="gift" onPress={() => rpgCompleteAdventure()} />
            ) : null}
          </View>
        ) : (
          <View style={{ gap: space.sm }}>
            <View style={[styles.track, { backgroundColor: colors.surfaceMuted }]}>
              <View style={[styles.fill, { width: `${rpg.adventureEnergy}%`, backgroundColor: colors.success }]} />
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
              {ADVENTURE_DESTINATIONS.map((dest) => (
                <Chip
                  key={dest.id}
                  label={`${dest.emoji} ${dest.name} (+${dest.rewardGold}G)`}
                  selected={selectedDest === dest.id}
                  onPress={() => setSelectedDest(dest.id)}
                />
              ))}
            </ScrollView>
            <Button
              label={rpg.adventureEnergy >= 100 ? '🧭 지금 탐험 출발시키기!' : `에너지 ${100 - rpg.adventureEnergy} 더 필요 (일정 완료 시 충전)`}
              disabled={rpg.adventureEnergy < 100}
              onPress={() => {
                if (rpgStartAdventure(selectedDest)) {
                  const d = DESTINATION_BY_ID.get(selectedDest);
                  showToast(`${d?.emoji ?? '🐾'} 펫이 ${d?.name ?? '모험'}으로 출발했어요!`);
                }
              }}
            />
          </View>
        )}

        {rpg.adventureLogs.length > 0 ? (
          <View style={[styles.logBox, { backgroundColor: colors.surfaceMuted }]}>
            <Txt variant="caption" tone="muted" style={{ fontWeight: '700' }}>최근 모험 발견 일지</Txt>
            <Txt variant="small">
              {rpg.adventureLogs[0].emoji} [{rpg.adventureLogs[0].destinationName}] {rpg.adventureLogs[0].discovery}
            </Txt>
          </View>
        ) : null}
      </Card>

      {/* Active Companion Feeding & 4-Stage Evolution */}
      {activePet && rpg.activePetKey ? (
        <Card style={styles.card}>
          <View style={styles.rowBetween}>
            <Txt variant="eyebrow" tone="muted" accessibilityRole="header">동행 펫 키우기 & 진화</Txt>
            <Txt variant="caption" style={{ color: colors.xp, fontWeight: '700' }}>
              {PET_STAGE_NAMES[activeStage]} ({activeStage + 1}/4단계)
            </Txt>
          </View>

          <View style={styles.petShowcase}>
            <View style={[styles.petPedestal, { backgroundColor: colors.accentSoft, borderColor: colors.accent }]}>
              <PetSpriteView species={activePet.species} potion={activePet.potion} stage={activeStage} size={68} animated />
            </View>
            <View style={{ flex: 1, gap: 6 }}>
              <Txt variant="heading">{petDisplayName(activePet)}</Txt>
              <Txt variant="caption" tone="accent">{activeSpec?.trait ?? ''}</Txt>
              <View style={[styles.track, { backgroundColor: colors.surfaceMuted }]}>
                <View style={[styles.fill, { width: `${stageProgress}%`, backgroundColor: colors.xp }]} />
              </View>
              <Txt variant="caption" tone="muted" tabular>
                {activeStage === 3
                  ? '🦄 전설 탈것 최종 진화 완료! 아바타가 탑승할 수 있어요.'
                  : `성장도 ${activePet.growth} / ${nextThreshold} (다음: ${PET_STAGE_NAMES[activeStage + 1]})`}
              </Txt>
            </View>
          </View>

          {activeStage < 3 ? (
            <View style={{ gap: space.xs }}>
              <Txt variant="caption" tone="muted">
                먹이 주기 (선호 먹이: {PET_FOODS.find((f) => f.id === activeSpec?.preferredFood)?.emoji ?? ''} 2배 성장!)
              </Txt>
              <View style={styles.foodGrid}>
                {PET_FOODS.map((food) => {
                  const count = rpg.foods[food.id] ?? 0;
                  const isFav = !!food.universalFavorite || activeSpec?.preferredFood === food.id;
                  return (
                    <Pressable
                      key={food.id}
                      accessibilityRole="button"
                      accessibilityLabel={`${food.name} 먹이기, 보유 ${count}개`}
                      disabled={count <= 0}
                      onPress={() => {
                        const res = rpgFeedPet(rpg.activePetKey!, food.id);
                        if (res) {
                          showToast(
                            res.favorite
                              ? `${food.emoji} 대만족! 선호 먹이 보너스 +${res.growthAdded} 성장!`
                              : `${food.emoji} 맛있게 먹었어요! +${res.growthAdded} 성장`,
                          );
                        }
                      }}
                      style={({ pressed }) => [
                        styles.foodBtn,
                        {
                          backgroundColor: count > 0 ? (isFav ? colors.goldSoft : colors.surfaceMuted) : colors.background,
                          borderColor: isFav && count > 0 ? colors.gold : colors.border,
                          opacity: count <= 0 ? 0.45 : pressed ? 0.78 : 1,
                        },
                      ]}>
                      <Text style={{ fontSize: 18 }}>{food.emoji}</Text>
                      <Txt variant="caption" style={{ fontWeight: '700' }} numberOfLines={1}>{food.name}</Txt>
                      <Txt variant="caption" style={{ color: isFav ? colors.gold : colors.textMuted }} tabular>
                        ×{count}{isFav ? ' ♥' : ''}
                      </Txt>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}
        </Card>
      ) : null}

      {/* Habitica Egg + Potion Hatchery */}
      <Card style={styles.card}>
        <Txt variant="eyebrow" tone="muted" accessibilityRole="header">🥚 펫 부화소 (알 + 부화 포션 조합)</Txt>
        {ownedEggs.length === 0 || ownedPotions.length === 0 ? (
          <Txt variant="small" tone="muted">
            보유 알 {ownedEggs.reduce((s, e) => s + (rpg.eggs[e.id] ?? 0), 0)}개 · 보유 포션 {ownedPotions.reduce((s, p) => s + (rpg.potions[p.id] ?? 0), 0)}개.
            할 일/습관을 완료하거나 보물상자·상점에서 알과 포션을 모아 부화하세요!
          </Txt>
        ) : (
          <View style={{ gap: space.sm }}>
            <Txt variant="caption" tone="muted">1. 알 선택</Txt>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
              {ownedEggs.map((spec) => {
                const selected = chosenEgg === spec.id;
                return (
                  <Pressable
                    key={spec.id}
                    onPress={() => setSelectedEgg(spec.id)}
                    style={[
                      styles.hatchItem,
                      {
                        backgroundColor: selected ? colors.accentSoft : colors.surfaceMuted,
                        borderColor: selected ? colors.accent : colors.border,
                      },
                    ]}>
                    <EggSpriteView species={spec.id} size={30} />
                    <Txt variant="caption" style={{ fontWeight: '700' }}>{spec.name} ×{rpg.eggs[spec.id]}</Txt>
                  </Pressable>
                );
              })}
            </ScrollView>

            <Txt variant="caption" tone="muted">2. 부화 포션 선택</Txt>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
              {ownedPotions.map((pot) => {
                const selected = chosenPotion === pot.id;
                return (
                  <Chip
                    key={pot.id}
                    label={`⚗️ ${pot.name} ×${rpg.potions[pot.id]}`}
                    selected={selected}
                    onPress={() => setSelectedPotion(pot.id)}
                  />
                );
              })}
            </ScrollView>

            <Button
              label={
                alreadyHatchedPair
                  ? '이미 도감에 있는 조합입니다'
                  : `✨ ${POTION_BY_ID.get(chosenPotion!)?.name ?? ''} ${SPECIES_BY_ID.get(chosenEgg!)?.name ?? ''} 부화하기!`
              }
              disabled={!chosenEgg || !chosenPotion || alreadyHatchedPair}
              onPress={() => {
                if (chosenEgg && chosenPotion) rpgHatchPet(chosenEgg, chosenPotion);
              }}
            />
          </View>
        )}
      </Card>

      {/* Pet & Mount Codex */}
      <View style={{ gap: space.sm }}>
        <View style={styles.rowBetween}>
          <Txt variant="eyebrow" tone="muted" accessibilityRole="header">내 펫 · 탈것 도감</Txt>
          <Txt variant="caption" tone="accent" tabular style={{ fontWeight: '700' }}>
            {ownedPetsList.length} / {totalCodex} 수집
          </Txt>
        </View>
        <View style={styles.codexGrid}>
          {ownedPetsList.map(([id, pet]) => {
            const stage = petStageForGrowth(pet.growth);
            const isPetEquipped = rpg.activePetKey === id;
            const isMountEquipped = rpg.activeMountKey === id;
            const isMountReady = stage === 3;
            return (
              <View
                key={id}
                style={[
                  styles.codexCard,
                  {
                    backgroundColor: isPetEquipped || isMountEquipped ? colors.accentSoft : colors.surface,
                    borderColor: isPetEquipped || isMountEquipped ? colors.accent : colors.border,
                  },
                ]}>
                <PetSpriteView species={pet.species} potion={pet.potion} stage={stage} size={46} />
                <Txt variant="caption" style={{ fontWeight: '700', textAlign: 'center' }} numberOfLines={1}>
                  {petDisplayName(pet)}
                </Txt>
                <View style={styles.codexBtns}>
                  <Pressable
                    onPress={() => rpgEquipPet(isPetEquipped ? null : id)}
                    style={[styles.miniPill, { backgroundColor: isPetEquipped ? colors.accent : colors.surfaceMuted }]}>
                    <Txt variant="caption" style={{ color: isPetEquipped ? colors.onAccent : colors.text, fontWeight: '700' }}>
                      {isPetEquipped ? '동행 중' : '동행'}
                    </Txt>
                  </Pressable>
                  {isMountReady ? (
                    <Pressable
                      onPress={() => rpgEquipMount(isMountEquipped ? null : id)}
                      style={[styles.miniPill, { backgroundColor: isMountEquipped ? colors.gold : colors.goldSoft }]}>
                      <Txt variant="caption" style={{ color: isMountEquipped ? colors.onAccent : colors.gold, fontWeight: '700' }}>
                        {isMountEquipped ? '탑승 중' : '탑승'}
                      </Txt>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: space.lg },
  card: { gap: space.md, borderWidth: 1.25 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  advBox: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md },
  track: { height: 9, borderRadius: radius.pill, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: radius.pill },
  logBox: { padding: space.sm, borderRadius: radius.md, gap: 3 },
  petShowcase: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  petPedestal: { width: 88, height: 88, borderRadius: radius.lg, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  foodGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  foodBtn: { width: '31.5%', alignItems: 'center', paddingVertical: space.sm, paddingHorizontal: 4, borderRadius: radius.md, borderWidth: 1, gap: 2 },
  hatchItem: { alignItems: 'center', padding: space.sm, borderRadius: radius.md, borderWidth: 1.25, gap: 4, minWidth: 74 },
  codexGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  codexCard: { width: '48%', alignItems: 'center', padding: space.md, borderRadius: radius.lg, borderWidth: 1, gap: 6 },
  codexBtns: { flexDirection: 'row', gap: 6 },
  miniPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill },
});
